#include "hudread.h"

#include <algorithm>
#include <cmath>
#include <cstdint>
#include <cstring>
#include <vector>

#include "hudread_ps.h"
#include "log.h"
#include "overlay.h"
#include "overlay_vs.h"
#include "passstate.h"

volatile bool g_readLive = false;

namespace {

constexpr UINT kHelloMagic = 0x52445845, kAskMagic = 0x51445845, kPictureMagic = 0x50445845;
constexpr UINT kVersion = 1;
enum Kind { kHudAlone, kAsItIs, kKinds };

// What EDEXO asks for, per kind: a picture every so many milliseconds (0: none), and of which part of the screen. In
// ten-thousandths of the screen's height, from its middle across and from its top down, so that one box fits every shape.
struct Want {
  UINT everyMs = 0;
  INT x0 = 0, y0 = 0, x1 = 0, y1 = 0;
};
struct Ask {
  UINT magic, version;
  Want want[kKinds];
};
struct Header {
  UINT magic, version, kind, bytes;
  UINT x, y, w, h, screenW, screenH;
  UINT ageUs, number;
};

SRWLOCK g_askLock = SRWLOCK_INIT;
Want g_want[kKinds];
volatile bool g_never = false;

// A picture on its way from the card to EDEXO's thread: each side moves it on, one at a time.
enum Use : LONG { kFree, kFilling, kOnTheCard, kReadable, kSent };
struct Take {
  volatile LONG use = kFree;
  int kind = 0;
  ID3D11Texture2D* tex = nullptr;
  UINT x = 0, y = 0, w = 0, h = 0, screenW = 0, screenH = 0;
  double at = 0;
  D3D11_MAPPED_SUBRESOURCE m{};
};
Take g_take[4];
SRWLOCK g_takeLock = SRWLOCK_INIT;  // held while one is read: the device may go meanwhile
HANDLE g_news = nullptr;
volatile LONG g_sent = 0, g_sentKb = 0;

double NowUs() {
  static LARGE_INTEGER f{};
  if (!f.QuadPart) QueryPerformanceFrequency(&f);
  LARGE_INTEGER t;
  QueryPerformanceCounter(&t);
  return static_cast<double>(t.QuadPart) * 1e6 / static_cast<double>(f.QuadPart);
}

// ---- EDEXO's thread -----------------------------------------------------------------------------------------------------
/*
  Most of both pictures is dark: runs of it are only counted. [dark pixels, lit pixels (16 bits each), the lit ones], over
  and over, until the picture is full. Dark: nothing a reader takes for a stroke.
*/
constexpr uint8_t kDark[kKinds] = {2, 40};
constexpr UINT kShortestDark = 4;  // shorter ones go as they are: a run's own two numbers take as much room
constexpr UINT kLongestRun = 65535;
void Pack(const Take& t, std::vector<uint8_t>& out) {
  const int each = t.kind == kHudAlone ? 1 : 3;
  const uint8_t dark = kDark[t.kind];
  size_t at = 0;                       // where the two counts of the run being written stand
  UINT darks = 0, lits = 0, tail = 0;  // `tail`: dark ones at the end of the lit ones
  auto begin = [&] {
    at = out.size();
    out.resize(at + 4);
    darks = lits = tail = 0;
  };
  auto end = [&] {
    const uint16_t n[2] = {static_cast<uint16_t>(darks), static_cast<uint16_t>(lits)};
    memcpy(out.data() + at, n, sizeof(n));
  };
  begin();
  for (UINT y = 0; y < t.h; ++y) {
    const auto* p = static_cast<const uint8_t*>(t.m.pData) + static_cast<size_t>(t.m.RowPitch) * y;
    for (UINT x = 0; x < t.w; ++x, p += 4) {
      const bool on = (each == 1 ? p[3] : (std::max)({p[0], p[1], p[2]})) > dark;
      if (lits == kLongestRun || (!on && !lits && darks == kLongestRun)) {
        end();
        begin();
      }
      if (!on && !lits) {
        ++darks;
        continue;
      }
      ++lits;
      if (each == 1) out.push_back(p[3]);
      else out.insert(out.end(), p, p + 3);
      tail = on ? 0 : tail + 1;
      if (tail < kShortestDark) continue;
      lits -= tail;
      out.resize(out.size() - static_cast<size_t>(tail) * each);
      end();
      begin();
      darks = kShortestDark;
    }
  }
  end();
}

bool Write(HANDLE h, const void* data, size_t n) {
  const auto* p = static_cast<const uint8_t*>(data);
  while (n) {
    DWORD put = 0;
    if (!WriteFile(h, p, static_cast<DWORD>((std::min)(n, size_t{1} << 20)), &put, nullptr) || !put) return false;
    p += put;
    n -= put;
  }
  return true;
}

void Asked(const Want* want) {
  AcquireSRWLockExclusive(&g_askLock);
  const bool other = memcmp(g_want, want, sizeof(g_want)) != 0;
  memcpy(g_want, want, sizeof(g_want));
  ReleaseSRWLockExclusive(&g_askLock);
  const bool any = want[0].everyMs || want[1].everyMs;
  static bool was = false;
  if (other && any != was) Log("HUD reading: %s", any ? "EDEXO reads the game's HUD" : "stopped");
  was = any;
}

// What EDEXO said since. False: it is gone, or says what is not understood.
bool Listen(HANDLE h) {
  for (;;) {
    DWORD there = 0;
    if (!PeekNamedPipe(h, nullptr, 0, nullptr, &there, nullptr)) return false;
    if (there < sizeof(Ask)) return true;
    Ask a{};
    DWORD got = 0;
    if (!ReadFile(h, &a, sizeof(a), &got, nullptr) || got != sizeof(a)) return false;
    if (a.magic != kAskMagic || a.version != kVersion) {
      Log("HUD reading: EDEXO asked for something not understood; disconnecting");
      return false;
    }
    for (Want& w : a.want) {
      if (w.everyMs) w.everyMs = std::clamp(w.everyMs, 20u, 10000u);
      if (w.x1 <= w.x0 || w.y1 <= w.y0) w.everyMs = 0;
    }
    Asked(a.want);
  }
}

bool SendOne(HANDLE h, Take& t, std::vector<uint8_t>& out) {
  static UINT number = 0;
  Header d{kPictureMagic, kVersion, static_cast<UINT>(t.kind), 0, t.x, t.y, t.w, t.h, t.screenW, t.screenH, 0, ++number};
  out.clear();
  AcquireSRWLockShared(&g_takeLock);
  const bool still = t.use == kReadable;
  if (still) {
    d.ageUs = static_cast<UINT>(std::clamp(NowUs() - t.at, 0.0, 4e9));
    Pack(t, out);
    InterlockedExchange(&t.use, kSent);
  }
  ReleaseSRWLockShared(&g_takeLock);
  if (!still) return true;
  d.bytes = static_cast<UINT>(out.size());
  InterlockedIncrement(&g_sent);
  InterlockedExchangeAdd(&g_sentKb, static_cast<LONG>(out.size() >> 10));
  return Write(h, &d, sizeof(d)) && Write(h, out.data(), out.size());
}

DWORD WINAPI Talk(void*) {
  wchar_t name[128] = L"\\\\.\\pipe\\edexo-hud-read";
  GetEnvironmentVariableW(L"EDEXO_HUD_READ_PIPE", name, 128);  // the build's test harness uses its own pipe
  constexpr DWORD kLookAgainMs = 2000, kListenMs = 40;
  std::vector<uint8_t> out;
  // With nobody there a picture that can be read is nobody's; the card may still be at one when EDEXO goes.
  auto letGo = [] {
    for (Take& t : g_take) InterlockedCompareExchange(&t.use, kSent, kReadable);
  };
  while (!g_never) {
    // Identification only: whoever made the pipe may not act as the game.
    HANDLE h = CreateFileW(name, GENERIC_READ | GENERIC_WRITE, 0, nullptr, OPEN_EXISTING,
                           SECURITY_SQOS_PRESENT | SECURITY_IDENTIFICATION, nullptr);
    letGo();
    if (h == INVALID_HANDLE_VALUE) {
      Sleep(kLookAgainMs);
      continue;
    }
    const UINT hello[2] = {kHelloMagic, kVersion};
    bool on = Write(h, hello, sizeof(hello));
    while (on && !g_never && Listen(h)) {
      // The render thread ends it itself, once everything is let go; asked again meanwhile, it goes on.
      if (g_want[0].everyMs || g_want[1].everyMs) g_readLive = true;
      WaitForSingleObject(g_news, kListenMs);
      for (Take& t : g_take)
        if (on && t.use == kReadable) on = SendOne(h, t, out);
    }
    CloseHandle(h);
    const Want none[kKinds] = {};
    Asked(none);
    letGo();
  }
  return 0;
}

// ---- the game's render thread -------------------------------------------------------------------------------------------
template <typename T>
void Rel(T*& p) {
  if (p) p->Release();
  p = nullptr;
}

// The hooks pass everything of ours straight on meanwhile.
struct Own {
  const bool was = g_overlayBusy;
  Own() { g_overlayBusy = true; }
  ~Own() { g_overlayBusy = was; }
  Own(const Own&) = delete;
  Own& operator=(const Own&) = delete;
};

// What one kind is made with: the part of the game's picture after its HUD and before it, and what goes to EDEXO.
struct Made {
  ID3D11Texture2D *after = nullptr, *before = nullptr, *out = nullptr;
  ID3D11ShaderResourceView *afterV = nullptr, *beforeV = nullptr;
  ID3D11RenderTargetView* outV = nullptr;
  UINT w = 0, h = 0;
  DXGI_FORMAT format = DXGI_FORMAT_UNKNOWN;
  double nextAt = 0;
  Take* take = nullptr;  // this frame's
};
Made r_made[kKinds];
ID3D11VertexShader* r_vs = nullptr;
ID3D11PixelShader* r_ps = nullptr;
ID3D11RasterizerState* r_rs = nullptr;
ID3D11DepthStencilState* r_depth = nullptr;

// From the frame's first HUD draw until the game goes on to another target.
constexpr double kLongestRunUs = 200000;
bool r_run = false;
double r_runAt = 0;
ID3D11Texture2D* r_target = nullptr;  // held
const ID3D11RenderTargetView* r_view = nullptr;  // only compared
DXGI_FORMAT r_format = DXGI_FORMAT_UNKNOWN;
UINT r_screenW = 0, r_screenH = 0;
bool r_unfitLogged = false, r_failed = false;
double r_waited = 0;
UINT r_waits = 0;

void LetGo(Made& m) {
  Rel(m.afterV);
  Rel(m.beforeV);
  Rel(m.outV);
  Rel(m.after);
  Rel(m.before);
  Rel(m.out);
  m.w = m.h = 0;
}

void EndRun() {
  r_run = false;
  r_view = nullptr;
  Rel(r_target);
  for (Made& m : r_made) {
    if (m.take) m.take->use = kFree;
    m.take = nullptr;
  }
}

// Everything let go: all of it is free, or nobody can be reading it.
void LetAllGo() {
  for (Take& t : g_take) {
    Rel(t.tex);
    t.w = t.h = 0;
    t.use = kFree;
  }
  for (Made& m : r_made) LetGo(m);
  Rel(r_vs);
  Rel(r_ps);
  Rel(r_rs);
  Rel(r_depth);
  r_failed = false;
}

// Copies the card has done are EDEXO's thread's; those sent are free again. Whether all of them are.
bool Poll(ID3D11DeviceContext* c, double now) {
  bool all = true, news = false;
  for (Take& t : g_take) {
    if (t.use == kSent) {
      c->Unmap(t.tex, 0);
      t.use = kFree;
    } else if (t.use == kOnTheCard) {
      const HRESULT hr = c->Map(t.tex, 0, D3D11_MAP_READ, D3D11_MAP_FLAG_DO_NOT_WAIT, &t.m);
      if (SUCCEEDED(hr) && t.m.pData) {
        r_waited += now - t.at;
        ++r_waits;
        InterlockedExchange(&t.use, kReadable);
        news = true;
      } else if (hr != DXGI_ERROR_WAS_STILL_DRAWING) {
        t.use = kFree;
      }
    }
    all = all && t.use == kFree;
  }
  if (news) SetEvent(g_news);
  return all;
}

bool Readable(DXGI_FORMAT f) {
  switch (f) {
    case DXGI_FORMAT_R11G11B10_FLOAT:
    case DXGI_FORMAT_R16G16B16A16_FLOAT:
    case DXGI_FORMAT_R8G8B8A8_UNORM:
    case DXGI_FORMAT_R8G8B8A8_UNORM_SRGB:
    case DXGI_FORMAT_B8G8R8A8_UNORM:
    case DXGI_FORMAT_B8G8R8A8_UNORM_SRGB:
    case DXGI_FORMAT_R10G10B10A2_UNORM:
      return true;
    default:
      return false;
  }
}

bool Texture(ID3D11Device* dev, UINT w, UINT h, DXGI_FORMAT f, D3D11_USAGE use, UINT bind, ID3D11Texture2D** out) {
  D3D11_TEXTURE2D_DESC d{};
  d.Width = w;
  d.Height = h;
  d.MipLevels = d.ArraySize = 1;
  d.Format = f;
  d.SampleDesc.Count = 1;
  d.Usage = use;
  d.BindFlags = bind;
  d.CPUAccessFlags = use == D3D11_USAGE_STAGING ? D3D11_CPU_ACCESS_READ : 0u;
  return SUCCEEDED(dev->CreateTexture2D(&d, nullptr, out));
}

constexpr DXGI_FORMAT kOut = DXGI_FORMAT_R8G8B8A8_UNORM;

bool Ready(ID3D11Device* dev, Made& m, int kind, UINT w, UINT h) {
  if (!r_depth) {
    D3D11_DEPTH_STENCIL_DESC dd{};
    dd.DepthFunc = D3D11_COMPARISON_ALWAYS;
    D3D11_RASTERIZER_DESC rd{};
    rd.FillMode = D3D11_FILL_SOLID;
    rd.CullMode = D3D11_CULL_NONE;
    rd.DepthClipEnable = TRUE;
    if (FAILED(dev->CreateVertexShader(kOverlayVs, sizeof(kOverlayVs), nullptr, &r_vs)) ||
        FAILED(dev->CreatePixelShader(kReadPs, sizeof(kReadPs), nullptr, &r_ps)) ||
        FAILED(dev->CreateRasterizerState(&rd, &r_rs)) || FAILED(dev->CreateDepthStencilState(&dd, &r_depth)))
      return false;
  }
  if (m.after && m.w == w && m.h == h && m.format == r_format) return true;
  LetGo(m);
  const bool two = kind == kHudAlone;
  if (!Texture(dev, w, h, r_format, D3D11_USAGE_DEFAULT, D3D11_BIND_SHADER_RESOURCE, &m.after) ||
      FAILED(dev->CreateShaderResourceView(m.after, nullptr, &m.afterV)) ||
      !Texture(dev, w, h, kOut, D3D11_USAGE_DEFAULT, D3D11_BIND_RENDER_TARGET, &m.out) ||
      FAILED(dev->CreateRenderTargetView(m.out, nullptr, &m.outV)) ||
      (two && (!Texture(dev, w, h, r_format, D3D11_USAGE_DEFAULT, D3D11_BIND_SHADER_RESOURCE, &m.before) ||
               FAILED(dev->CreateShaderResourceView(m.before, nullptr, &m.beforeV)))))
    return false;
  m.w = w;
  m.h = h;
  m.format = r_format;
  return true;
}

D3D11_BOX BoxOf(const Want& w) {
  // Its size for itself: a box that only moves keeps its textures.
  const double one = r_screenH / 1e4;
  auto whole = [](double v) { return std::floor(v + 0.5); };
  auto on = [](double v, UINT most) { return static_cast<UINT>(std::clamp(v, 0.0, static_cast<double>(most))); };
  const double x = whole(r_screenW / 2.0 + w.x0 * one), y = whole(w.y0 * one);
  return {on(x, r_screenW), on(y, r_screenH), 0, on(x + whole((w.x1 - w.x0) * one), r_screenW), on(y + whole((w.y1 - w.y0) * one), r_screenH), 1};
}

// This frame's pictures: a place for each one due, and for the HUD alone the part as it is before the HUD.
void Begin(ID3D11DeviceContext* c, ID3D11Device* dev, double now) {
  Want want[kKinds];
  AcquireSRWLockShared(&g_askLock);
  memcpy(want, g_want, sizeof(want));
  ReleaseSRWLockShared(&g_askLock);
  for (int k = 0; k < kKinds; ++k) {
    Made& m = r_made[k];
    if (!want[k].everyMs || now < m.nextAt || r_failed) continue;
    Take* free = nullptr;
    for (Take& t : g_take)
      if (t.use == kFree && (!free || (t.tex && t.kind == k && free->kind != k))) free = &t;
    if (!free) continue;
    const D3D11_BOX box = BoxOf(want[k]);
    const UINT w = box.right - box.left, h = box.bottom - box.top;
    if (box.right <= box.left || box.bottom <= box.top) continue;
    bool ok = Ready(dev, m, k, w, h);
    if (ok && (!free->tex || free->w != w || free->h != h)) {
      Rel(free->tex);
      ok = Texture(dev, w, h, kOut, D3D11_USAGE_STAGING, 0, &free->tex);
    }
    if (!ok) {
      if (!r_failed) Log("HUD reading: no memory of the card's for a part of %ux%u", w, h);
      r_failed = true;
      free->w = free->h = 0;
      return;
    }
    free->use = kFilling;
    free->kind = k;
    free->x = box.left, free->y = box.top, free->w = w, free->h = h;
    free->screenW = r_screenW, free->screenH = r_screenH;
    m.take = free;
    m.nextAt = (std::max)(m.nextAt + want[k].everyMs * 1000.0, now);
    if (k == kHudAlone) c->CopySubresourceRegion(m.before, 0, 0, 0, 0, r_target, 0, &box);
  }
}

// The HUD is whole: both pictures on their way. The game sets other targets right after this, so they are not put back.
void Finish(ID3D11DeviceContext* c) {
  if (!r_made[0].take && !r_made[1].take) return;
  PassState kept;
  kept.Keep(c);
  ID3D11BlendState* blend = nullptr;
  float factor[4];
  UINT mask = 0;
  c->OMGetBlendState(&blend, factor, &mask);
  c->OMSetBlendState(nullptr, nullptr, 0xFFFFFFFF);
  const double now = NowUs();
  for (Made& m : r_made) {
    if (!m.take) continue;
    Take& t = *m.take;
    const D3D11_BOX box{t.x, t.y, 0, t.x + t.w, t.y + t.h, 1};
    c->CopySubresourceRegion(m.after, 0, 0, 0, 0, r_target, 0, &box);
    c->OMSetRenderTargets(1, &m.outV, nullptr);
    PassState::Corners(c, r_vs, r_ps, r_rs, r_depth, t.w, t.h);
    ID3D11ShaderResourceView* const from[2] = {m.afterV, m.beforeV};
    c->PSSetShaderResources(0, 2, from);
    c->Draw(4, 0);
    c->CopyResource(t.tex, m.out);
    t.at = now;
    t.use = kOnTheCard;
    m.take = nullptr;
  }
  ID3D11RenderTargetView* const none = nullptr;
  c->OMSetRenderTargets(1, &none, nullptr);
  kept.PutBack(c);
  c->OMSetBlendState(blend, factor, mask);
  Rel(blend);
}

}  // namespace

void ReadStart() {
  static volatile LONG started = 0;
  if (InterlockedExchange(&started, 1)) return;
  g_news = CreateEventW(nullptr, FALSE, FALSE, nullptr);
  if (!g_news) return;
  HANDLE t = CreateThread(nullptr, 0, &Talk, nullptr, 0, nullptr);
  if (t) CloseHandle(t);
}

void ReadHudDraw(ID3D11DeviceContext* ctx) {
  if (g_never) return;
  const double now = NowUs();
  if (r_run && now - r_runAt < kLongestRunUs) return;
  const Own own;
  EndRun();
  const bool free = Poll(ctx, now);
  AcquireSRWLockShared(&g_askLock);
  const bool any = g_want[0].everyMs || g_want[1].everyMs;
  ReleaseSRWLockShared(&g_askLock);
  if (!any) {
    if (!free) return;
    LetAllGo();
    g_readLive = false;
    return;
  }
  ID3D11RenderTargetView* v = nullptr;
  ctx->OMGetRenderTargets(1, &v, nullptr);
  if (!v) return;
  r_run = true;
  r_runAt = now;
  r_view = v;
  ID3D11Resource* res = nullptr;
  v->GetResource(&res);
  D3D11_RENDER_TARGET_VIEW_DESC vd{};
  v->GetDesc(&vd);
  D3D11_TEXTURE2D_DESC d{};
  if (res && SUCCEEDED(res->QueryInterface(IID_PPV_ARGS(&r_target)))) r_target->GetDesc(&d);
  Rel(res);
  v->Release();
  if (!r_target) return;
  r_format = vd.Format != DXGI_FORMAT_UNKNOWN ? vd.Format : d.Format;
  r_screenW = d.Width;
  r_screenH = d.Height;
  if (!Readable(r_format) || d.SampleDesc.Count != 1 || d.ArraySize != 1 || vd.ViewDimension != D3D11_RTV_DIMENSION_TEXTURE2D ||
      vd.Texture2D.MipSlice) {
    if (!r_unfitLogged)
      Log("HUD reading: not possible from this target (%ux%u, format %u, %u samples)", d.Width, d.Height, static_cast<UINT>(r_format),
          d.SampleDesc.Count);
    r_unfitLogged = true;
    return;
  }
  ID3D11Device* dev = nullptr;
  ctx->GetDevice(&dev);
  if (!dev) return;
  Begin(ctx, dev, now);
  dev->Release();
}

void ReadTargets(ID3D11DeviceContext* ctx, UINT n, ID3D11RenderTargetView* const* rtv) {
  if (!r_run || n == D3D11_KEEP_RENDER_TARGETS_AND_DEPTH_STENCIL) return;
  ID3D11RenderTargetView* const first = n && rtv ? rtv[0] : nullptr;
  if (first && first == r_view) return;
  const Own own;
  if (first) {
    ID3D11Resource *now = nullptr, *was = nullptr;
    first->GetResource(&now);
    if (r_target) r_target->QueryInterface(IID_PPV_ARGS(&was));
    const bool same = now && now == was;
    Rel(now);
    Rel(was);
    if (same) return;
  }
  if (r_target) Finish(ctx);
  EndRun();
}

void ReadForgetDevice() {
  AcquireSRWLockExclusive(&g_takeLock);
  EndRun();
  LetAllGo();
  ReleaseSRWLockExclusive(&g_takeLock);
}

void ReadLost() {
  g_never = true;
  g_readLive = false;
}

void ReadLogStats(bool log) {
  const LONG sent = InterlockedExchange(&g_sent, 0), kb = InterlockedExchange(&g_sentKb, 0);
  if (log && sent)
    Log("  HUD reading: %ld pictures for EDEXO, %ld kB, each readable after %.1f ms", sent, kb, r_waits ? r_waited / r_waits / 1000 : 0.0);
  r_waited = 0;
  r_waits = 0;
}

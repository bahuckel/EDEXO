// giants.h: the gas giant scanner.
#include "giants.h"

#include <windows.h>
#include <d3d11_1.h>

#include <cmath>
#include <cstdio>
#include <cstring>
#include <deque>
#include <unordered_map>

#include "fileout.h"
#include "log.h"
#include "overlay.h"

volatile bool g_giantsOn = false;
volatile long g_giantsPending = 0;

namespace {

constexpr UINT kEntries = 256;
constexpr UINT kPaletteBytes = kEntries * 4;
constexpr UINT kConstantSlot = 2;
// The constants' first three rows: the body's number is the first value; the third row is its shape, (size / 4,
// 1 + flattening, 1 - flattening, 1 + flattening).
constexpr UINT kRowsBytes = 48;
constexpr UINT kShapeAt = 32;
constexpr int kSlots = 64;                // copies on their way at once: a large system map in one frame
constexpr ULONGLONG kGiveUpMs = 5000;     // a copy not back by then is let go
constexpr int kMissesToForget = 16;       // one-triangle draws of a shader that never was a planet's: looked at no more
constexpr ULONGLONG kSameViewMs = 30000;  // a picture still being drawn is written once; seen again after this, again
constexpr float kMostFlat = 0.06f;        // the game flattens none more than 1/19
constexpr long kMostLines = 20000;        // 32 MB of pictures in one session is enough

// ---- the game's render thread ------------------------------------------------------------------------------------------
struct Slot {
  bool busy = false;
  ID3D11Texture2D* palette = nullptr;
  DXGI_FORMAT format = DXGI_FORMAT_UNKNOWN;
  ID3D11Buffer* rows = nullptr;
  FILETIME utc{};
  ULONGLONG at = 0;
};
Slot r_slots[kSlots];
struct ShaderSeen {
  int misses = 0;
  bool planet = false;
};
std::unordered_map<uint64_t, ShaderSeen> r_shaders;
std::unordered_map<uint64_t, ULONGLONG> r_seen;  // a picture's fingerprint -> when it was last drawn
ID3D11Device* r_dev = nullptr;                   // whose copies the slots are
ID3D11DeviceContext1* r_ctx1 = nullptr;
long r_dropped = 0;

struct Picture {
  uint8_t rgba[kPaletteBytes];
  uint32_t number;
  FILETIME utc;
};
SRWLOCK g_lock = SRWLOCK_INIT;
std::deque<Picture> g_pictures;

bool Rgba8(DXGI_FORMAT f) {
  return f == DXGI_FORMAT_R8G8B8A8_TYPELESS || f == DXGI_FORMAT_R8G8B8A8_UNORM || f == DXGI_FORMAT_R8G8B8A8_UNORM_SRGB;
}

void Use(ID3D11Device* dev, ID3D11DeviceContext* c) {
  if (dev == r_dev) return;
  GiantsForgetDevice();
  c->QueryInterface(__uuidof(ID3D11DeviceContext1), reinterpret_cast<void**>(&r_ctx1));
  r_dev = dev;
}

// Whether the draw makes a planet's picture (giants.h), and its palette (AddRef'd).
bool PlanetPicture(ID3D11DeviceContext* c, const D3D11_VIEWPORT& vp, ID3D11Texture2D** palette, D3D11_TEXTURE2D_DESC* desc) {
  if (vp.TopLeftX != 0 || vp.TopLeftY != 0 || vp.Width != vp.Height || vp.Width > 4096) return false;
  ID3D11RenderTargetView* rtv[3] = {};
  ID3D11DepthStencilView* dsv = nullptr;
  c->OMGetRenderTargets(3, rtv, &dsv);
  bool ok = !dsv && rtv[0] && rtv[1] && rtv[2];
  for (int i = 0; i < 3; ++i) {
    if (!rtv[i]) continue;
    D3D11_RENDER_TARGET_VIEW_DESC d{};
    rtv[i]->GetDesc(&d);
    ok = ok && (i == 0 ? d.Format == DXGI_FORMAT_R32_FLOAT : Rgba8(d.Format));
    rtv[i]->Release();
  }
  if (dsv) dsv->Release();
  if (!ok) return false;
  ID3D11ShaderResourceView* srv = nullptr;
  c->PSGetShaderResources(0, 1, &srv);
  if (!srv) return false;
  ID3D11Resource* res = nullptr;
  srv->GetResource(&res);
  srv->Release();
  ID3D11Texture2D* tex = nullptr;
  if (res) {
    res->QueryInterface(__uuidof(ID3D11Texture2D), reinterpret_cast<void**>(&tex));
    res->Release();
  }
  if (!tex) return false;
  tex->GetDesc(desc);
  if (desc->Width != kEntries || desc->Height < 1 || desc->Height > 64 || !Rgba8(desc->Format) || desc->MipLevels != 1 ||
      desc->ArraySize != 1 || desc->SampleDesc.Count != 1) {
    tex->Release();
    return false;
  }
  *palette = tex;
  return true;
}

Slot* FreeSlot(ID3D11Device* dev, const D3D11_TEXTURE2D_DESC& palette) {
  for (Slot& s : r_slots) {
    if (s.busy) continue;
    if (s.palette && s.format != palette.Format) {
      s.palette->Release();
      s.palette = nullptr;
    }
    if (!s.palette) {
      D3D11_TEXTURE2D_DESC d = palette;
      d.Usage = D3D11_USAGE_STAGING;
      d.BindFlags = d.MiscFlags = 0;
      d.CPUAccessFlags = D3D11_CPU_ACCESS_READ;
      if (FAILED(dev->CreateTexture2D(&d, nullptr, &s.palette))) return nullptr;
      s.format = palette.Format;
    }
    if (!s.rows) {
      D3D11_BUFFER_DESC d{};
      d.ByteWidth = kRowsBytes;
      d.Usage = D3D11_USAGE_STAGING;
      d.CPUAccessFlags = D3D11_CPU_ACCESS_READ;
      if (FAILED(dev->CreateBuffer(&d, nullptr, &s.rows))) return nullptr;
    }
    return &s;
  }
  return nullptr;
}

// The constants' first rows into the slot; false when they are too short.
bool CopyRows(ID3D11DeviceContext* c, Slot* s) {
  ID3D11Buffer* b = nullptr;
  UINT first = 0, count = 0;  // in 16-byte rows, where the game binds a part of a larger buffer
  if (r_ctx1)
    r_ctx1->PSGetConstantBuffers1(kConstantSlot, 1, &b, &first, &count);
  else
    c->PSGetConstantBuffers(kConstantSlot, 1, &b);
  if (!b) return false;
  D3D11_BUFFER_DESC d{};
  b->GetDesc(&d);
  const UINT from = first * 16;
  const bool ok = from + kRowsBytes <= d.ByteWidth;
  if (ok) {
    const D3D11_BOX box{from, 0, 0, from + kRowsBytes, 1, 1};
    c->CopySubresourceRegion(s->rows, 0, 0, 0, 0, b, 0, &box);
  }
  b->Release();
  return ok;
}

void Look(ID3D11DeviceContext* c, uint64_t ps) {
  ShaderSeen& seen = r_shaders[ps];
  if (!seen.planet && seen.misses >= kMissesToForget) return;
  D3D11_VIEWPORT vp{};
  UINT viewports = 1;
  c->RSGetViewports(&viewports, &vp);
  if (vp.Width < 8 && vp.Width == vp.Height) return;  // a planet of a map far zoomed out can be this small: no miss
  ID3D11Texture2D* palette = nullptr;
  D3D11_TEXTURE2D_DESC desc{};
  if (!PlanetPicture(c, vp, &palette, &desc)) {
    ++seen.misses;
    return;
  }
  seen.planet = true;
  if (desc.Height != 1) {  // a planet with a surface
    palette->Release();
    return;
  }
  ID3D11Device* dev = nullptr;
  c->GetDevice(&dev);
  Use(dev, c);
  Slot* s = FreeSlot(dev, desc);
  dev->Release();
  if (!s) {
    ++r_dropped;
  } else {
    g_overlayBusy = true;  // our own copies: the hooks pass them on
    if (CopyRows(c, s)) {
      c->CopyResource(s->palette, palette);
      s->busy = true;
      s->at = GetTickCount64();
      GetSystemTimeAsFileTime(&s->utc);
      InterlockedIncrement(&g_giantsPending);
    }
    g_overlayBusy = false;
  }
  palette->Release();
}

// One picture read back: to the worker, unless it is the one still on the screen.
void Take(const uint8_t* rgba, const uint8_t* rows, const Slot& s) {
  float shape[4];
  memcpy(shape, rows + kShapeAt, sizeof(shape));
  const float flattening = 1.0f - shape[2];
  if (!(fabsf(flattening) <= kMostFlat) || !(fabsf(shape[1] - 1.0f - flattening) < 1e-5f)) return;  // not a body's shape
  Picture p;
  memcpy(p.rgba, rgba, kPaletteBytes);
  memcpy(&p.number, rows, sizeof(p.number));
  p.utc = s.utc;
  const uint64_t id = Fnv1a(p.rgba, kPaletteBytes) ^ (Fnv1a(&p.number, sizeof(p.number)) * 31);
  ULONGLONG& last = r_seen[id];
  // Copies come back in any order: an earlier draw of the same picture is no new view of it.
  const bool still = last && s.at < last + kSameViewMs;
  if (s.at > last) last = s.at;
  if (still) return;
  AcquireSRWLockExclusive(&g_lock);
  if (g_pictures.size() < 1024) g_pictures.push_back(p);
  ReleaseSRWLockExclusive(&g_lock);
}

void Poll(ID3D11DeviceContext* c) {
  const ULONGLONG now = GetTickCount64();
  for (Slot& s : r_slots) {
    if (!s.busy) continue;
    D3D11_MAPPED_SUBRESOURCE palette{}, rows{};
    if (FAILED(c->Map(s.palette, 0, D3D11_MAP_READ, D3D11_MAP_FLAG_DO_NOT_WAIT, &palette))) {
      if (now - s.at < kGiveUpMs) continue;
    } else {
      if (SUCCEEDED(c->Map(s.rows, 0, D3D11_MAP_READ, D3D11_MAP_FLAG_DO_NOT_WAIT, &rows))) {
        Take(static_cast<const uint8_t*>(palette.pData), static_cast<const uint8_t*>(rows.pData), s);
        c->Unmap(s.rows, 0);
      } else if (now - s.at < kGiveUpMs) {
        c->Unmap(s.palette, 0);
        continue;
      }
      c->Unmap(s.palette, 0);
    }
    s.busy = false;
    InterlockedDecrement(&g_giantsPending);
  }
}

void Failed(const char* where) {
  g_overlayBusy = false;
  g_giantsOn = false;
  Log("gas giants: FAULT %s; off for this session", where);
}

// ---- the worker ----------------------------------------------------------------------------------------------------------
volatile bool w_failed = false;  // off for the session, whatever the settings say
bool w_on = false;
long w_lines = 0;

std::string Utc(const FILETIME& t) {
  SYSTEMTIME s{};
  FileTimeToSystemTime(&t, &s);
  char out[40];
  sprintf_s(out, "%04u-%02u-%02uT%02u:%02u:%02u.%03uZ", s.wYear, s.wMonth, s.wDay, s.wHour, s.wMinute, s.wSecond,
            s.wMilliseconds);
  return out;
}

// Adds to the file, or begins it when this session has written nothing yet.
bool Append(const std::wstring& path, const std::string& text) {
  HANDLE f = CreateFileW(path.c_str(), w_lines ? FILE_APPEND_DATA : GENERIC_WRITE,
                         FILE_SHARE_READ | FILE_SHARE_WRITE | FILE_SHARE_DELETE, nullptr,
                         w_lines ? OPEN_ALWAYS : CREATE_ALWAYS, FILE_ATTRIBUTE_NORMAL, nullptr);
  if (f == INVALID_HANDLE_VALUE) return false;
  DWORD wrote = 0;
  const bool ok = WriteFile(f, text.data(), static_cast<DWORD>(text.size()), &wrote, nullptr) && wrote == text.size();
  CloseHandle(f);
  return ok;
}

}  // namespace

void GiantsForgetDevice() {
  for (Slot& s : r_slots) {
    if (s.palette) s.palette->Release();
    if (s.rows) s.rows->Release();
    s = Slot{};
  }
  InterlockedExchange(&g_giantsPending, 0);
  if (r_ctx1) r_ctx1->Release();
  r_ctx1 = nullptr;
  r_dev = nullptr;
}

void GiantsBeforeDraw(ID3D11DeviceContext* ctx, uint64_t ps) {
  __try {
    Look(ctx, ps);
  } __except (EXCEPTION_EXECUTE_HANDLER) {
    w_failed = true;
    Failed("at a draw");
  }
}

void GiantsPoll(ID3D11DeviceContext* ctx) {
  __try {
    Poll(ctx);
  } __except (EXCEPTION_EXECUTE_HANDLER) {
    w_failed = true;
    InterlockedExchange(&g_giantsPending, 0);
    Failed("reading back");
  }
}

void GiantsWorker(const std::wstring& dir, bool on) {
  if (on != w_on) {
    w_on = on;
    if (on)
      Log("gas giants: on (their colours go to giant_scans.tsv)");
    else
      Log("gas giants: off (%ld pictures written, %ld missed)", w_lines, r_dropped);
  }
  g_giantsOn = on && !w_failed && w_lines < kMostLines;
  std::deque<Picture> pictures;
  AcquireSRWLockExclusive(&g_lock);
  pictures.swap(g_pictures);
  ReleaseSRWLockExclusive(&g_lock);
  if (pictures.empty()) return;
  std::string text;
  if (!w_lines) text = "edexo_hud gas giants\t" + Utc(pictures.front().utc) + "\n";
  for (const Picture& p : pictures) {
    char number[16];
    sprintf_s(number, "\t%08X\t", p.number);
    text += Utc(p.utc) + number;
    for (UINT i = 0; i < kPaletteBytes; ++i) {
      if (i % 4 == 3) continue;  // alpha
      constexpr char kHex[] = "0123456789abcdef";
      text += kHex[p.rgba[i] >> 4];
      text += kHex[p.rgba[i] & 15];
    }
    text += '\n';
  }
  if (!Append(dir + L"\\giant_scans.tsv", text)) {
    if (!w_lines) Log("gas giants: giant_scans.tsv could not be written");
    return;
  }
  if (!w_lines) Log("gas giants: the first picture is written");
  w_lines += static_cast<long>(pictures.size());
  if (w_lines >= kMostLines) Log("gas giants: %ld pictures written; no more this session", w_lines);
}

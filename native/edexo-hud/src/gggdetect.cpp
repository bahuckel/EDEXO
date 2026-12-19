// The GGG detector (gggdetect.h): owner build only, everything below is compiled with EDEXO_GGG alone.
#include "gggdetect.h"

#ifdef EDEXO_GGG
#include <windows.h>
#include <d3d11_1.h>

#include <cstdio>
#include <deque>
#include <set>
#include <string>
#include <tuple>
#include <unordered_map>
#include <utility>
#include <vector>

#include "framelog.h"
#include "log.h"

volatile bool g_gggOn = false;
volatile long g_gggPending = 0;
bool g_gggAfter = false;

namespace {

constexpr int kSlots = 48;            // read-backs in flight
constexpr UINT kCbSlots = 4;          // pixel shader constant buffer slots 0-3
constexpr UINT kCbBytes = 4096;       // per slot
constexpr ULONGLONG kGiveUpMs = 5000;  // a read-back not done by then is dropped
constexpr int kMissesToForget = 16;   // full-screen draws of a shader that never matched: not a planet shader

// ---- the render thread -------------------------------------------------------------------------------------------------
struct Slot {
  bool busy = false;
  ID3D11Texture2D* pal = nullptr;  // staging, the palette's size and format
  D3D11_TEXTURE2D_DESC palDesc{};
  ID3D11Buffer* cb = nullptr;  // staging, kCbSlots x kCbBytes
  UINT cbLen[kCbSlots] = {};
  uint64_t ps = 0;
  UINT picture = 0;  // the picture's size (the viewport), px
  FILETIME utc{};
  ULONGLONG at = 0;
  ID3D11Texture2D* pic[3] = {};  // staging, the picture's three targets (picture x picture)
  D3D11_TEXTURE2D_DESC picDesc[3]{};
  bool picOk[3] = {};
};
Slot r_slots[kSlots];
Slot* r_after = nullptr;  // recorded, its picture not copied yet (the game's draw comes first)
struct ShaderSeen {
  int misses = 0;
  bool planet = false;
};
std::unordered_map<uint64_t, ShaderSeen> r_shaders;
ID3D11DeviceContext1* r_ctx1 = nullptr;
ID3D11DeviceContext* r_ctx1Of = nullptr;
long r_dropped = 0;

// ---- render thread -> worker ---------------------------------------------------------------------------------------------
struct Result {
  uint64_t ps = 0;
  UINT picture = 0;
  UINT w = 0, h = 0;
  std::vector<uint8_t> rgba;
  std::vector<uint8_t> cb[kCbSlots];
  FILETIME utc{};
  std::vector<uint8_t> pic[3];  // picture x picture x 4 bytes, or empty
};
SRWLOCK g_lock = SRWLOCK_INIT;
std::deque<Result> g_results;

bool Rgba8(DXGI_FORMAT f) {
  return f == DXGI_FORMAT_R8G8B8A8_TYPELESS || f == DXGI_FORMAT_R8G8B8A8_UNORM || f == DXGI_FORMAT_R8G8B8A8_UNORM_SRGB;
}

/** The draw as the game makes a planet's picture (gggdetect.h); `pal` gets the palette texture (AddRef'd). */
bool PlanetPicture(ID3D11DeviceContext* c, ID3D11Texture2D** pal, UINT* picture) {
  D3D11_VIEWPORT vp{};
  UINT nvp = 1;
  c->RSGetViewports(&nvp, &vp);
  if (nvp < 1 || vp.TopLeftX != 0 || vp.TopLeftY != 0 || vp.Width != vp.Height || vp.Width < 8 || vp.Width > 4096)
    return false;
  ID3D11RenderTargetView* rtv[3] = {};
  ID3D11DepthStencilView* dsv = nullptr;
  c->OMGetRenderTargets(3, rtv, &dsv);
  bool ok = !dsv && rtv[0] && rtv[1] && rtv[2];
  if (ok) {
    D3D11_RENDER_TARGET_VIEW_DESC d0{}, d1{}, d2{};
    rtv[0]->GetDesc(&d0);
    rtv[1]->GetDesc(&d1);
    rtv[2]->GetDesc(&d2);
    ok = d0.Format == DXGI_FORMAT_R32_FLOAT && Rgba8(d1.Format) && Rgba8(d2.Format);
  }
  for (auto* v : rtv)
    if (v) v->Release();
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
  D3D11_TEXTURE2D_DESC d{};
  tex->GetDesc(&d);
  if (d.Width != 256 || d.Height < 1 || d.Height > 64 || !Rgba8(d.Format) || d.MipLevels != 1 || d.ArraySize != 1 ||
      d.SampleDesc.Count != 1 || d.BindFlags != D3D11_BIND_SHADER_RESOURCE || d.Usage == D3D11_USAGE_STAGING) {
    tex->Release();
    return false;
  }
  *pal = tex;
  *picture = static_cast<UINT>(vp.Width);
  return true;
}

Slot* FreeSlot(ID3D11Device* dev, const D3D11_TEXTURE2D_DESC& pd) {
  for (auto& s : r_slots) {
    if (s.busy) continue;
    if (!s.pal || s.palDesc.Width != pd.Width || s.palDesc.Height != pd.Height || s.palDesc.Format != pd.Format) {
      if (s.pal) s.pal->Release();
      s.pal = nullptr;
      D3D11_TEXTURE2D_DESC sd = pd;
      sd.Usage = D3D11_USAGE_STAGING;
      sd.BindFlags = 0;
      sd.CPUAccessFlags = D3D11_CPU_ACCESS_READ;
      sd.MiscFlags = 0;
      if (FAILED(dev->CreateTexture2D(&sd, nullptr, &s.pal))) return nullptr;
      s.palDesc = pd;
    }
    if (!s.cb) {
      D3D11_BUFFER_DESC bd{};
      bd.ByteWidth = kCbSlots * kCbBytes;
      bd.Usage = D3D11_USAGE_STAGING;
      bd.CPUAccessFlags = D3D11_CPU_ACCESS_READ;
      if (FAILED(dev->CreateBuffer(&bd, nullptr, &s.cb))) return nullptr;
    }
    return &s;
  }
  return nullptr;
}

void Record(ID3D11DeviceContext* c) {
  ID3D11PixelShader* ps = nullptr;
  UINT nci = 0;
  c->PSGetShader(&ps, nullptr, &nci);
  const uint64_t hash = ps ? FrameLogShaderHash(ps) : 0;
  if (ps) ps->Release();
  if (!hash) return;
  ShaderSeen& seen = r_shaders[hash];
  if (!seen.planet && seen.misses >= kMissesToForget) return;
  ID3D11Texture2D* pal = nullptr;
  UINT picture = 0;
  if (!PlanetPicture(c, &pal, &picture)) {
    ++seen.misses;
    return;
  }
  D3D11_TEXTURE2D_DESC pd{};
  pal->GetDesc(&pd);
  if (!seen.planet) {
    seen.planet = true;
    Log("GGG detector: planet picture shader %016llX (palette 256x%u, picture %ux%u)",
        static_cast<unsigned long long>(hash), pd.Height, picture, picture);
  }
  ID3D11Device* dev = nullptr;
  c->GetDevice(&dev);
  Slot* s = dev ? FreeSlot(dev, pd) : nullptr;
  if (dev) dev->Release();
  if (!s) {
    pal->Release();
    if (++r_dropped == 1 || r_dropped % 100 == 0) Log("GGG detector: %ld palettes dropped (no free read-back)", r_dropped);
    return;
  }
  if (r_ctx1Of != c) {
    if (r_ctx1) r_ctx1->Release();
    r_ctx1 = nullptr;
    c->QueryInterface(__uuidof(ID3D11DeviceContext1), reinterpret_cast<void**>(&r_ctx1));
    r_ctx1Of = c;
  }
  ID3D11Buffer* cbs[kCbSlots] = {};
  UINT first[kCbSlots] = {}, num[kCbSlots] = {};
  if (r_ctx1)
    r_ctx1->PSGetConstantBuffers1(0, kCbSlots, cbs, first, num);
  else
    c->PSGetConstantBuffers(0, kCbSlots, cbs);
  g_flSelf = true;  // the frame log never sees our own copies
  c->CopyResource(s->pal, pal);
  for (UINT i = 0; i < kCbSlots; ++i) {
    s->cbLen[i] = 0;
    if (!cbs[i]) continue;
    D3D11_BUFFER_DESC bd{};
    cbs[i]->GetDesc(&bd);
    const UINT from = r_ctx1 ? first[i] * 16 : 0;
    UINT len = r_ctx1 && num[i] ? num[i] * 16 : bd.ByteWidth;
    if (from < bd.ByteWidth) {
      if (len > bd.ByteWidth - from) len = bd.ByteWidth - from;
      if (len > kCbBytes) len = kCbBytes;
      const D3D11_BOX box{from, 0, 0, from + len, 1, 1};
      c->CopySubresourceRegion(s->cb, 0, i * kCbBytes, 0, 0, cbs[i], 0, &box);
      s->cbLen[i] = len;
    }
    cbs[i]->Release();
  }
  g_flSelf = false;
  pal->Release();
  s->busy = true;
  s->ps = hash;
  s->picture = picture;
  for (bool& ok : s->picOk) ok = false;
  r_after = s;
  g_gggAfter = true;
  GetSystemTimeAsFileTime(&s->utc);
  s->at = GetTickCount64();
  InterlockedIncrement(&g_gggPending);
}

void AfterDraw(ID3D11DeviceContext* c) {
  Slot* s = r_after;
  r_after = nullptr;
  if (!s || !s->busy) return;
  ID3D11RenderTargetView* rtv[3] = {};
  c->OMGetRenderTargets(3, rtv, nullptr);
  ID3D11Device* dev = nullptr;
  c->GetDevice(&dev);
  g_flSelf = true;
  for (int i = 0; i < 3; ++i) {
    if (!rtv[i] || !dev) continue;
    D3D11_RENDER_TARGET_VIEW_DESC vd{};
    rtv[i]->GetDesc(&vd);
    UINT mip = 0, slice = 0;
    if (vd.ViewDimension == D3D11_RTV_DIMENSION_TEXTURE2D) {
      mip = vd.Texture2D.MipSlice;
    } else if (vd.ViewDimension == D3D11_RTV_DIMENSION_TEXTURE2DARRAY) {
      mip = vd.Texture2DArray.MipSlice;
      slice = vd.Texture2DArray.FirstArraySlice;
    } else {
      continue;
    }
    ID3D11Resource* res = nullptr;
    rtv[i]->GetResource(&res);
    ID3D11Texture2D* tex = nullptr;
    if (res) {
      res->QueryInterface(__uuidof(ID3D11Texture2D), reinterpret_cast<void**>(&tex));
      res->Release();
    }
    if (!tex) continue;
    D3D11_TEXTURE2D_DESC td{};
    tex->GetDesc(&td);
    const UINT mw = (td.Width >> mip) ? (td.Width >> mip) : 1, mh = (td.Height >> mip) ? (td.Height >> mip) : 1;
    if (td.SampleDesc.Count == 1 && mip < td.MipLevels && slice < td.ArraySize && s->picture <= mw && s->picture <= mh) {
      if (!s->pic[i] || s->picDesc[i].Width != s->picture || s->picDesc[i].Format != td.Format) {
        if (s->pic[i]) s->pic[i]->Release();
        s->pic[i] = nullptr;
        D3D11_TEXTURE2D_DESC sd{};
        sd.Width = sd.Height = s->picture;
        sd.MipLevels = sd.ArraySize = 1;
        sd.Format = td.Format;
        sd.SampleDesc.Count = 1;
        sd.Usage = D3D11_USAGE_STAGING;
        sd.CPUAccessFlags = D3D11_CPU_ACCESS_READ;
        if (SUCCEEDED(dev->CreateTexture2D(&sd, nullptr, &s->pic[i]))) s->picDesc[i] = sd;
      }
      if (s->pic[i]) {
        const D3D11_BOX box{0, 0, 0, s->picture, s->picture, 1};
        c->CopySubresourceRegion(s->pic[i], 0, 0, 0, 0, tex, D3D11CalcSubresource(mip, slice, td.MipLevels), &box);
        s->picOk[i] = true;
      }
    }
    tex->Release();
  }
  g_flSelf = false;
  for (auto* v : rtv)
    if (v) v->Release();
  if (dev) dev->Release();
}

void Poll(ID3D11DeviceContext* c) {
  const ULONGLONG now = GetTickCount64();
  for (auto& s : r_slots) {
    if (!s.busy) continue;
    D3D11_MAPPED_SUBRESOURCE mp{}, mc{};
    const UINT flag = now - s.at > kGiveUpMs ? 0 : D3D11_MAP_FLAG_DO_NOT_WAIT;  // late: wait once, then let it go
    if (FAILED(c->Map(s.pal, 0, D3D11_MAP_READ, flag, &mp))) continue;
    if (FAILED(c->Map(s.cb, 0, D3D11_MAP_READ, flag, &mc))) {
      c->Unmap(s.pal, 0);
      continue;
    }
    D3D11_MAPPED_SUBRESOURCE mq[3]{};
    bool mapped[3] = {}, all = true;
    for (int i = 0; i < 3 && all; ++i)
      if (s.picOk[i]) all = mapped[i] = SUCCEEDED(c->Map(s.pic[i], 0, D3D11_MAP_READ, flag, &mq[i]));
    if (!all) {
      for (int i = 0; i < 3; ++i)
        if (mapped[i]) c->Unmap(s.pic[i], 0);
      c->Unmap(s.cb, 0);
      c->Unmap(s.pal, 0);
      continue;
    }
    Result r;
    r.ps = s.ps;
    r.picture = s.picture;
    r.w = s.palDesc.Width;
    r.h = s.palDesc.Height;
    r.utc = s.utc;
    r.rgba.resize(static_cast<size_t>(r.w) * r.h * 4);
    for (UINT y = 0; y < r.h; ++y)
      memcpy(r.rgba.data() + static_cast<size_t>(y) * r.w * 4, static_cast<const uint8_t*>(mp.pData) + y * mp.RowPitch,
             static_cast<size_t>(r.w) * 4);
    for (UINT i = 0; i < kCbSlots; ++i) {
      const uint8_t* p = static_cast<const uint8_t*>(mc.pData) + i * kCbBytes;
      r.cb[i].assign(p, p + s.cbLen[i]);
    }
    for (int i = 0; i < 3; ++i) {
      if (!mapped[i]) continue;
      const size_t row = static_cast<size_t>(s.picture) * 4;
      r.pic[i].resize(row * s.picture);
      for (UINT y = 0; y < s.picture; ++y)
        memcpy(r.pic[i].data() + y * row, static_cast<const uint8_t*>(mq[i].pData) + y * mq[i].RowPitch, row);
      c->Unmap(s.pic[i], 0);
    }
    c->Unmap(s.cb, 0);
    c->Unmap(s.pal, 0);
    s.busy = false;
    InterlockedDecrement(&g_gggPending);
    AcquireSRWLockExclusive(&g_lock);
    if (g_results.size() >= 64)  // the worker behind: keep the palettes, let the pictures go
      for (auto& p : r.pic) std::vector<uint8_t>().swap(p);
    if (g_results.size() < 512) g_results.push_back(std::move(r));
    ReleaseSRWLockExclusive(&g_lock);
  }
}

// ---- the worker ------------------------------------------------------------------------------------------------------------
std::set<std::tuple<uint64_t, uint32_t, uint64_t>> w_seen;  // shader, slot 2's first word, palette hash
bool w_wasOn = false;
std::set<std::tuple<uint64_t, uint32_t, UINT>> w_picSeen;  // shader, slot 2's first word, picture size

uint64_t Fnv(const std::vector<uint8_t>& b) {
  uint64_t h = 1469598103934665603ull;
  for (uint8_t x : b) h = (h ^ x) * 1099511628211ull;
  return h;
}

bool WritePalettePng(IWICImagingFactory* wic, const std::wstring& path, UINT w, UINT h, std::vector<uint8_t> rgba) {
  IWICStream* stream = nullptr;
  IWICBitmapEncoder* enc = nullptr;
  IWICBitmapFrameEncode* frame = nullptr;
  IPropertyBag2* props = nullptr;
  bool ok = false;
  WICPixelFormatGUID pf = GUID_WICPixelFormat32bppRGBA;
  if (wic && SUCCEEDED(wic->CreateStream(&stream)) &&
      SUCCEEDED(stream->InitializeFromFilename(path.c_str(), GENERIC_WRITE)) &&
      SUCCEEDED(wic->CreateEncoder(GUID_ContainerFormatPng, nullptr, &enc)) &&
      SUCCEEDED(enc->Initialize(stream, WICBitmapEncoderNoCache)) && SUCCEEDED(enc->CreateNewFrame(&frame, &props)) &&
      SUCCEEDED(frame->Initialize(props)) && SUCCEEDED(frame->SetSize(w, h)) && SUCCEEDED(frame->SetPixelFormat(&pf))) {
    if (pf == GUID_WICPixelFormat32bppBGRA)
      for (size_t i = 0; i + 3 < rgba.size(); i += 4) std::swap(rgba[i], rgba[i + 2]);
    ok = (pf == GUID_WICPixelFormat32bppRGBA || pf == GUID_WICPixelFormat32bppBGRA) &&
         SUCCEEDED(frame->WritePixels(h, w * 4, static_cast<UINT>(rgba.size()), rgba.data())) &&
         SUCCEEDED(frame->Commit()) && SUCCEEDED(enc->Commit());
  }
  if (props) props->Release();
  if (frame) frame->Release();
  if (enc) enc->Release();
  if (stream) stream->Release();
  return ok;
}

void AppendText(const std::wstring& path, const std::string& header, const std::string& line) {
  const bool fresh = GetFileAttributesW(path.c_str()) == INVALID_FILE_ATTRIBUTES;
  HANDLE f = CreateFileW(path.c_str(), FILE_APPEND_DATA, FILE_SHARE_READ, nullptr, OPEN_ALWAYS, FILE_ATTRIBUTE_NORMAL,
                         nullptr);
  if (f == INVALID_HANDLE_VALUE) return;
  DWORD wrote = 0;
  if (fresh) WriteFile(f, header.data(), static_cast<DWORD>(header.size()), &wrote, nullptr);
  WriteFile(f, line.data(), static_cast<DWORD>(line.size()), &wrote, nullptr);
  CloseHandle(f);
}

void WriteBin(const std::wstring& path, const std::vector<uint8_t>& b) {
  HANDLE f = CreateFileW(path.c_str(), GENERIC_WRITE, FILE_SHARE_READ, nullptr, CREATE_ALWAYS, FILE_ATTRIBUTE_NORMAL,
                         nullptr);
  if (f == INVALID_HANDLE_VALUE) return;
  DWORD wrote = 0;
  WriteFile(f, b.data(), static_cast<DWORD>(b.size()), &wrote, nullptr);
  CloseHandle(f);
}

float F(const std::vector<uint8_t>& b, size_t i) {
  float v = 0;
  if (b.size() >= (i + 1) * 4) memcpy(&v, b.data() + i * 4, 4);
  return v;
}

void Write(const std::wstring& dir, IWICImagingFactory* wic, Result& r) {
  const std::vector<uint8_t>& k = r.cb[2];
  uint32_t c0 = 0;
  if (k.size() >= 4) memcpy(&c0, k.data(), 4);
  SYSTEMTIME st{};
  FileTimeToSystemTime(&r.utc, &st);
  char when[40], stamp[32];
  sprintf_s(when, "%04u-%02u-%02uT%02u:%02u:%02u.%03uZ", st.wYear, st.wMonth, st.wDay, st.wHour, st.wMinute,
            st.wSecond, st.wMilliseconds);
  sprintf_s(stamp, "%04u%02u%02u-%02u%02u%02u-%03u", st.wYear, st.wMonth, st.wDay, st.wHour, st.wMinute, st.wSecond,
            st.wMilliseconds);
  char base[96];
  sprintf_s(base, "%s-%016llX-%08X", stamp, static_cast<unsigned long long>(r.ps), c0);
  wchar_t wbase[96];
  MultiByteToWideChar(CP_ACP, 0, base, -1, wbase, 96);
  const std::wstring folder = dir + L"\\ggg-palettes";
  CreateDirectoryW(folder.c_str(), nullptr);
  // The finished picture, once per shader, c0 and size (the same palette drawn at 32 and at 256 px gives two).
  if ((!r.pic[0].empty() || !r.pic[1].empty() || !r.pic[2].empty()) && w_picSeen.insert({r.ps, c0, r.picture}).second) {
    const std::wstring pics = folder + L"\\pictures";
    CreateDirectoryW(pics.c_str(), nullptr);
    wchar_t px[24];
    swprintf_s(px, L"-%upx-", r.picture);
    const std::wstring stem = pics + L"\\" + wbase + px;
    if (!r.pic[0].empty()) WriteBin(stem + L"0.f32", r.pic[0]);
    for (int i = 1; i < 3; ++i)
      if (!r.pic[i].empty()) WritePalettePng(wic, stem + std::to_wstring(i) + L".png", r.picture, r.picture, r.pic[i]);
  }
  const uint64_t ph = Fnv(r.rgba);
  if (!w_seen.insert({r.ps, c0, ph}).second) return;
  // Strongly green entries (green 100 over red and blue), first / last / the greenest, in row 0's columns.
  int green = 0, firstG = -1, lastG = -1, peak = -1, best = 0;
  for (UINT y = 0; y < r.h; ++y)
    for (UINT x = 0; x < r.w; ++x) {
      const uint8_t* p = r.rgba.data() + (static_cast<size_t>(y) * r.w + x) * 4;
      const int g = p[1] - (p[0] > p[2] ? p[0] : p[2]);
      if (g <= 100) continue;
      ++green;
      if (firstG < 0 || static_cast<int>(x) < firstG) firstG = static_cast<int>(x);
      if (static_cast<int>(x) > lastG) lastG = static_cast<int>(x);
      if (g > best) {
        best = g;
        peak = static_cast<int>(x);
      }
    }
  const bool png = WritePalettePng(wic, folder + L"\\" + wbase + L".png", r.w, r.h, r.rgba);
  std::vector<uint8_t> all;
  for (UINT i = 0; i < kCbSlots; ++i) {
    const uint32_t n = static_cast<uint32_t>(r.cb[i].size());
    const uint8_t* np = reinterpret_cast<const uint8_t*>(&n);
    all.insert(all.end(), np, np + 4);
    all.insert(all.end(), r.cb[i].begin(), r.cb[i].end());
  }
  WriteBin(folder + L"\\" + wbase + L".bin", all);  // per slot 0-3: byte count (u32), then the bytes
  char line[640];
  sprintf_s(line,
            "%s\t%016llX\t256x%u\t%u\t%016llX\t%08X\t%g %g %g %g\t%g %g %g %g\t%g %g %g %g\t%g %g %g %g\t%g %g\t%d\t%d\t%d\t%d"
            "\t%s.png%s\r\n",
            when, static_cast<unsigned long long>(r.ps), r.h, r.picture, static_cast<unsigned long long>(ph), c0,
            F(k, 4), F(k, 5), F(k, 6), F(k, 7), F(k, 8), F(k, 9), F(k, 10), F(k, 11), F(k, 16), F(k, 17), F(k, 18),
            F(k, 19), F(k, 20), F(k, 21), F(k, 22), F(k, 23), F(k, 24), F(k, 25), green, firstG, lastG, peak, base,
            png ? "" : " (not written)");
  const std::string header =
      "utc\tshader\tpalette\tpicture_px\tpalette_fnv\tc0\tc1\tc2\tc4\tc5\tc6xy\tgreen\tgreen_first\tgreen_last\t"
      "green_peak\tfile\r\n";
  AppendText(folder + L"\\palettes.tsv", header, line);
  if (green > 0 && r.h <= 8) {
    AppendText(folder + L"\\ggg-found.tsv", header, line);
    Log("GGG detector: GREEN palette (%d entries, columns %d-%d, peak %d), shader %016llX, c0 %08X, picture %ux%u: %s",
        green, firstG, lastG, peak, static_cast<unsigned long long>(r.ps), c0, r.picture, r.picture, base);
  }
}

}  // namespace

void GggBeforeDraw(ID3D11DeviceContext* c) {
  __try {
    Record(c);
  } __except (EXCEPTION_EXECUTE_HANDLER) {
    g_flSelf = false;
    g_gggOn = false;
    Log("GGG detector: FAULT at a draw; off until the switch file is made again");
  }
}

void GggAfterDraw(ID3D11DeviceContext* c) {
  g_gggAfter = false;
  __try {
    AfterDraw(c);
  } __except (EXCEPTION_EXECUTE_HANDLER) {
    g_flSelf = false;
    g_gggOn = false;
    Log("GGG detector: FAULT copying a picture; off until the switch file is made again");
  }
}

void GggPoll(ID3D11DeviceContext* c) {
  __try {
    Poll(c);
  } __except (EXCEPTION_EXECUTE_HANDLER) {
    g_gggOn = false;
    Log("GGG detector: FAULT at a read-back; off until the switch file is made again");
  }
}

void GggWorkerTick(const std::wstring& dir, IWICImagingFactory* wic) {
  const bool on = GetFileAttributesW((dir + L"\\ggg-detector").c_str()) != INVALID_FILE_ATTRIBUTES;
  if (on != w_wasOn) {
    w_wasOn = on;
    g_gggOn = on;
    Log(on ? "GGG detector: on (the planet palettes go to ggg-palettes beside this log)" : "GGG detector: off");
  }
  for (;;) {
    Result r;
    AcquireSRWLockExclusive(&g_lock);
    const bool have = !g_results.empty();
    if (have) {
      r = std::move(g_results.front());
      g_results.pop_front();
    }
    ReleaseSRWLockExclusive(&g_lock);
    if (!have) break;
    Write(dir, wic, r);
  }
}
#endif

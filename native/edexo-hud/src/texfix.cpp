// edexo_hud.dll's texture fix: see texfix.h (owner 2026-12-17, docs/plan-1.4.8.md item 15).
#ifndef NOMINMAX
#define NOMINMAX
#endif
#include <windows.h>
#include <d3d11.h>

#include <algorithm>
#include <cstdint>
#include <cstdio>
#include <cstring>
#include <cwchar>
#include <string>
#include <unordered_map>
#include <vector>

#include "log.h"
#include "overlay.h"  // g_overlayBusy: our own draws pass the hooks untouched
#include "texfix.h"
#include "texfix_ps.h"  // kTexFixPs (fxc, build.mjs)
#include "texfix_vs.h"  // kTexFixVs

volatile bool g_tfActive = false;

namespace {

constexpr int kMaxPs = 32;
constexpr int kModeClamp = 1, kModeHide = 2, kModeClean = 3;
// Owner tests 2026-12-17: floor 3 everywhere left the glow whole (and the streaks); floor 8 removed the streaks but cut
// the glow, which is as faint as the junk. The junk lies apart from the shapes, so it goes by islands instead.
constexpr int kDefaultFloor = 3;   // everywhere
constexpr int kDefaultIsland = 8;  // islands whose strongest texel is below this
constexpr UINT kSlots = 4;            // the pixel shader's first texture and sampler slots looked at
constexpr size_t kMaxCleaned = 64;    // clean copies held; past this all are dropped and made again as needed
// The icon shaders of the 2026-12-17 frame log (EDHM installed: its d3d11.dll hands the device the bytecode).
constexpr uint64_t kDefaultPs[] = {0x855C469156AB997Full, 0xBD0FEB3276C8B2D7ull, 0x539A4858CE3A3477ull};

const char kDefaultFile[] =
    "; EDEXO system map fix (edexo_hud.dll). Read again within a second when it changes; nothing to restart.\r\n"
    "; The system map's streaks beside the bodies (since the game's 4.5.0.0 update): the bodies' small icons\r\n"
    "; (atmosphere, landable) are pictures whose empty parts still hold a tiny alpha; the map is so dark that the game\r\n"
    "; brightens it about a thousand times, and that faint colour shows as streaks.\r\n"
    "; fix: 1 on, 0 leaves the game as it is.\r\n"
    "; mode: clean (the fix: the icons read from a copy of their pictures with the junk's alpha made 0),\r\n"
    ";       clamp (an earlier test: the icons' sampler without wrap-around; did not help) or\r\n"
    ";       hide (a test: those draws skipped, the icons vanish).\r\n"
    "; floor: for clean, the alpha (0-255) below which a texel counts as empty anywhere in the picture (the atmosphere\r\n"
    ";        glow is as faint as the junk, so a floor high enough for the junk cuts the glow).\r\n"
    "; island: for clean, an island (texels with alpha that touch each other) whose strongest texel is below this alpha\r\n"
    ";        counts as empty: the junk lies in such islands apart from the shapes; the glow joins brighter texels.\r\n"
    ";        0: no islands made empty.\r\n"
    "; ps: the pixel shaders whose draws are fixed, by the fingerprints in a frame log (Ctrl+Shift+F11).\r\n"
    "fix = 1\r\n"
    "mode = clean\r\n"
    "floor = 3\r\n"
    "island = 8\r\n"
    "ps = 855C469156AB997F, BD0FEB3276C8B2D7, 539A4858CE3A3477\r\n";

struct Settings {
  bool on = true;
  int mode = kModeClean;
  int floor = kDefaultFloor;
  int island = kDefaultIsland;
  uint64_t ps[kMaxPs] = {};
  int n = 0;
};

SRWLOCK g_lock = SRWLOCK_INIT;
Settings g_set = [] {
  Settings s;
  for (uint64_t h : kDefaultPs) s.ps[s.n++] = h;
  return s;
}();
volatile LONG g_mode = kModeClean;  // the render thread's copies
volatile LONG g_floor = kDefaultFloor, g_island = kDefaultIsland;

// What a clean copy is made with (one number, so a change of either makes it again).
struct Params {
  int floor = 0, island = 0;
  int Key() const { return floor | (island << 8); }
  bool Islands() const { return island > floor; }  // below the floor nothing is left to make empty
};

std::string ParamText(const Params& p) {
  char b[128];
  if (p.Islands())
    snprintf(b, sizeof(b), "alpha below %d/255 made 0, and islands whose strongest texel is below %d/255", p.floor,
             p.island);
  else
    snprintf(b, sizeof(b), "alpha below %d/255 made 0", p.floor);
  return b;
}

const char* ModeText(int m) { return m == kModeHide ? "hide (test)" : m == kModeClamp ? "clamp" : "clean"; }

const char* FmtText(DXGI_FORMAT f) {
  switch (f) {
    case DXGI_FORMAT_BC1_UNORM: return "BC1_UNORM";
    case DXGI_FORMAT_BC1_UNORM_SRGB: return "BC1_UNORM_SRGB";
    case DXGI_FORMAT_BC2_UNORM: return "BC2_UNORM";
    case DXGI_FORMAT_BC2_UNORM_SRGB: return "BC2_UNORM_SRGB";
    case DXGI_FORMAT_BC3_UNORM: return "BC3_UNORM";
    case DXGI_FORMAT_BC3_UNORM_SRGB: return "BC3_UNORM_SRGB";
    case DXGI_FORMAT_BC7_UNORM: return "BC7_UNORM";
    case DXGI_FORMAT_BC7_UNORM_SRGB: return "BC7_UNORM_SRGB";
    case DXGI_FORMAT_R8G8B8A8_UNORM: return "R8G8B8A8_UNORM";
    case DXGI_FORMAT_R8G8B8A8_UNORM_SRGB: return "R8G8B8A8_UNORM_SRGB";
    case DXGI_FORMAT_B8G8R8A8_UNORM: return "B8G8R8A8_UNORM";
    case DXGI_FORMAT_B8G8R8A8_UNORM_SRGB: return "B8G8R8A8_UNORM_SRGB";
    default: return "another format";
  }
}

// The clean copy's view format for a picture read as `f` (UNKNOWN: not one with an alpha we clean).
DXGI_FORMAT CleanFormat(DXGI_FORMAT f) {
  switch (f) {
    case DXGI_FORMAT_BC1_UNORM:
    case DXGI_FORMAT_BC2_UNORM:
    case DXGI_FORMAT_BC3_UNORM:
    case DXGI_FORMAT_BC7_UNORM:
    case DXGI_FORMAT_R8G8B8A8_UNORM:
    case DXGI_FORMAT_B8G8R8A8_UNORM: return DXGI_FORMAT_R8G8B8A8_UNORM;
    case DXGI_FORMAT_BC1_UNORM_SRGB:
    case DXGI_FORMAT_BC2_UNORM_SRGB:
    case DXGI_FORMAT_BC3_UNORM_SRGB:
    case DXGI_FORMAT_BC7_UNORM_SRGB:
    case DXGI_FORMAT_R8G8B8A8_UNORM_SRGB:
    case DXGI_FORMAT_B8G8R8A8_UNORM_SRGB: return DXGI_FORMAT_R8G8B8A8_UNORM_SRGB;
    default: return DXGI_FORMAT_UNKNOWN;
  }
}

template <typename T>
void Rel(T*& p) {
  if (p) p->Release();
  p = nullptr;
}

// ---- render thread ------------------------------------------------------------------------------------------------------
std::unordered_map<ID3D11SamplerState*, ID3D11SamplerState*> r_clones;  // the game's sampler (held) -> ours (or itself)
ID3D11SamplerState* r_savedSmp[kSlots] = {};
ID3D11ShaderResourceView* r_savedSrv[kSlots] = {};
int r_swapped = 0;  // 1 samplers, 2 textures: what TexFixAfter puts back
volatile LONG g_fixed = 0, g_hidden = 0, g_cleanDraws = 0;  // draws since the last summary

// A game picture's clean copy, by the game's view of it (held, and so its picture).
struct Cleaned {
  int id = 0;
  int floor = -1;  // the Params key it was made with; -1 not made yet, -2 the game wrote the picture since
  bool skip = false, stats = false;
  ID3D11Resource* res = nullptr;          // the game's picture (not held apart from its view)
  ID3D11Texture2D* tex = nullptr;         // ours: R8G8B8A8, the picture's size and mips
  ID3D11ShaderResourceView* out = nullptr;  // ours, the same mips as the game's view
};
std::unordered_map<ID3D11ShaderResourceView*, Cleaned> r_cleaned;
int r_nextId = 0;
ID3D11VertexShader* r_vs = nullptr;
ID3D11PixelShader* r_ps = nullptr;
ID3D11Buffer* r_cb = nullptr;
ID3D11RasterizerState* r_rs = nullptr;
ID3D11BlendState* r_bs = nullptr;
ID3D11DepthStencilState* r_dss = nullptr;
bool r_pipeTried = false, r_pipeOk = false;

bool Wraps(D3D11_TEXTURE_ADDRESS_MODE a) {
  return a == D3D11_TEXTURE_ADDRESS_WRAP || a == D3D11_TEXTURE_ADDRESS_MIRROR ||
         a == D3D11_TEXTURE_ADDRESS_MIRROR_ONCE;
}

ID3D11SamplerState* Clamped(ID3D11DeviceContext* c, ID3D11SamplerState* s) {
  if (!s) return nullptr;
  auto it = r_clones.find(s);
  if (it != r_clones.end()) return it->second;
  D3D11_SAMPLER_DESC d{};
  s->GetDesc(&d);
  ID3D11SamplerState* out = s;
  if (Wraps(d.AddressU) || Wraps(d.AddressV) || Wraps(d.AddressW)) {
    const D3D11_TEXTURE_ADDRESS_MODE was[3] = {d.AddressU, d.AddressV, d.AddressW};
    d.AddressU = d.AddressV = d.AddressW = D3D11_TEXTURE_ADDRESS_CLAMP;
    ID3D11Device* dev = nullptr;
    c->GetDevice(&dev);
    ID3D11SamplerState* mine = nullptr;
    if (dev && SUCCEEDED(dev->CreateSamplerState(&d, &mine)) && mine) out = mine;
    if (dev) dev->Release();
    Log("texture fix: sampler filter 0x%X, address %d %d %d, aniso %u -> %s", static_cast<unsigned>(d.Filter),
        static_cast<int>(was[0]), static_cast<int>(was[1]), static_cast<int>(was[2]), d.MaxAnisotropy,
        out != s ? "a clamped copy" : "NOT copied (kept as it is)");
  }
  s->AddRef();  // held, so its address is never another sampler's
  r_clones.emplace(s, out);
  return out;
}

// Every piece of state the copy pass touches, as the game had it.
struct Saved {
  ID3D11InputLayout* il = nullptr;
  D3D11_PRIMITIVE_TOPOLOGY topo = D3D11_PRIMITIVE_TOPOLOGY_UNDEFINED;
  ID3D11VertexShader* vs = nullptr;
  ID3D11PixelShader* ps = nullptr;
  ID3D11GeometryShader* gs = nullptr;
  ID3D11HullShader* hs = nullptr;
  ID3D11DomainShader* ds = nullptr;
  ID3D11ShaderResourceView* srv = nullptr;
  ID3D11Buffer* pscb = nullptr;
  UINT nVp = D3D11_VIEWPORT_AND_SCISSORRECT_OBJECT_COUNT_PER_PIPELINE;
  D3D11_VIEWPORT vp[D3D11_VIEWPORT_AND_SCISSORRECT_OBJECT_COUNT_PER_PIPELINE] = {};
  ID3D11RasterizerState* rs = nullptr;
  ID3D11RenderTargetView* rtv[D3D11_SIMULTANEOUS_RENDER_TARGET_COUNT] = {};
  ID3D11DepthStencilView* dsv = nullptr;
  ID3D11BlendState* bs = nullptr;
  float factor[4] = {};
  UINT mask = 0;
  ID3D11DepthStencilState* dss = nullptr;
  UINT ref = 0;
};

void Save(ID3D11DeviceContext* c, Saved& s) {
  c->IAGetInputLayout(&s.il);
  c->IAGetPrimitiveTopology(&s.topo);
  UINT n = 0;
  c->VSGetShader(&s.vs, nullptr, &n);
  n = 0;
  c->PSGetShader(&s.ps, nullptr, &n);
  n = 0;
  c->GSGetShader(&s.gs, nullptr, &n);
  n = 0;
  c->HSGetShader(&s.hs, nullptr, &n);
  n = 0;
  c->DSGetShader(&s.ds, nullptr, &n);
  c->PSGetShaderResources(0, 1, &s.srv);
  c->PSGetConstantBuffers(0, 1, &s.pscb);
  c->RSGetViewports(&s.nVp, s.vp);
  c->RSGetState(&s.rs);
  c->OMGetRenderTargets(D3D11_SIMULTANEOUS_RENDER_TARGET_COUNT, s.rtv, &s.dsv);
  c->OMGetBlendState(&s.bs, s.factor, &s.mask);
  c->OMGetDepthStencilState(&s.dss, &s.ref);
}

void Restore(ID3D11DeviceContext* c, Saved& s) {
  c->OMSetRenderTargets(D3D11_SIMULTANEOUS_RENDER_TARGET_COUNT, s.rtv, s.dsv);
  c->OMSetBlendState(s.bs, s.factor, s.mask);
  c->OMSetDepthStencilState(s.dss, s.ref);
  c->RSSetState(s.rs);
  c->RSSetViewports(s.nVp, s.vp);
  c->PSSetShaderResources(0, 1, &s.srv);
  c->PSSetConstantBuffers(0, 1, &s.pscb);
  c->DSSetShader(s.ds, nullptr, 0);
  c->HSSetShader(s.hs, nullptr, 0);
  c->GSSetShader(s.gs, nullptr, 0);
  c->PSSetShader(s.ps, nullptr, 0);  // through the hook: the fix's own "is this shader listed" comes back with it
  c->VSSetShader(s.vs, nullptr, 0);
  c->IASetPrimitiveTopology(s.topo);
  c->IASetInputLayout(s.il);
  Rel(s.il);
  Rel(s.vs);
  Rel(s.ps);
  Rel(s.gs);
  Rel(s.hs);
  Rel(s.ds);
  Rel(s.srv);
  Rel(s.pscb);
  Rel(s.rs);
  for (auto*& v : s.rtv) Rel(v);
  Rel(s.dsv);
  Rel(s.bs);
  Rel(s.dss);
}

bool Pipeline(ID3D11Device* dev) {
  if (r_pipeTried) return r_pipeOk;
  r_pipeTried = true;
  D3D11_BUFFER_DESC bd{};
  bd.ByteWidth = 16;
  bd.Usage = D3D11_USAGE_DEFAULT;
  bd.BindFlags = D3D11_BIND_CONSTANT_BUFFER;
  D3D11_RASTERIZER_DESC rd{};
  rd.FillMode = D3D11_FILL_SOLID;
  rd.CullMode = D3D11_CULL_NONE;
  rd.DepthClipEnable = TRUE;
  D3D11_BLEND_DESC bld{};
  bld.RenderTarget[0].RenderTargetWriteMask = D3D11_COLOR_WRITE_ENABLE_ALL;
  D3D11_DEPTH_STENCIL_DESC dsd{};
  dsd.DepthEnable = FALSE;
  dsd.DepthWriteMask = D3D11_DEPTH_WRITE_MASK_ZERO;
  dsd.DepthFunc = D3D11_COMPARISON_ALWAYS;
  r_pipeOk = SUCCEEDED(dev->CreateVertexShader(kTexFixVs, sizeof(kTexFixVs), nullptr, &r_vs)) &&
             SUCCEEDED(dev->CreatePixelShader(kTexFixPs, sizeof(kTexFixPs), nullptr, &r_ps)) &&
             SUCCEEDED(dev->CreateBuffer(&bd, nullptr, &r_cb)) && SUCCEEDED(dev->CreateRasterizerState(&rd, &r_rs)) &&
             SUCCEEDED(dev->CreateBlendState(&bld, &r_bs)) && SUCCEEDED(dev->CreateDepthStencilState(&dsd, &r_dss));
  if (!r_pipeOk) Log("texture fix: the copy pass could not be made; mode clean does nothing");
  return r_pipeOk;
}

// One copy pass into `e.tex`: every mip of the game's picture (read through `src`), alpha below `floor`/255 made 0.
void Pass(ID3D11DeviceContext* c, ID3D11Device* dev, ID3D11ShaderResourceView* src, const Cleaned& e,
          DXGI_FORMAT outFmt, const D3D11_TEXTURE2D_DESC& td, const Params& p) {
  c->IASetPrimitiveTopology(D3D11_PRIMITIVE_TOPOLOGY_TRIANGLELIST);
  c->IASetInputLayout(nullptr);
  c->VSSetShader(r_vs, nullptr, 0);
  c->GSSetShader(nullptr, nullptr, 0);
  c->HSSetShader(nullptr, nullptr, 0);
  c->DSSetShader(nullptr, nullptr, 0);
  c->PSSetShader(r_ps, nullptr, 0);
  c->PSSetConstantBuffers(0, 1, &r_cb);
  c->RSSetState(r_rs);
  const float zero[4] = {};
  c->OMSetBlendState(r_bs, zero, 0xFFFFFFFF);
  c->OMSetDepthStencilState(r_dss, 0);
  for (UINT m = 0; m < td.MipLevels; ++m) {
    D3D11_RENDER_TARGET_VIEW_DESC rv{};
    rv.Format = outFmt;
    rv.ViewDimension = D3D11_RTV_DIMENSION_TEXTURE2D;
    rv.Texture2D.MipSlice = m;
    ID3D11RenderTargetView* rtv = nullptr;
    if (FAILED(dev->CreateRenderTargetView(e.tex, &rv, &rtv)) || !rtv) continue;
    ID3D11ShaderResourceView* none = nullptr;
    c->PSSetShaderResources(0, 1, &none);
    c->OMSetRenderTargets(1, &rtv, nullptr);
    c->PSSetShaderResources(0, 1, &src);
    const D3D11_VIEWPORT vp{0, 0, static_cast<float>(std::max(1u, td.Width >> m)),
                            static_cast<float>(std::max(1u, td.Height >> m)), 0, 1};
    c->RSSetViewports(1, &vp);
    struct {
      UINT mip;
      float floor;
      float pad[2];
    } cb{m, static_cast<float>(p.floor) / 255.0f - 0.5f / 255.0f, {}};  // below N/255: values up to (N-1)/255
    c->UpdateSubresource(r_cb, 0, nullptr, &cb, 0, 0);
    c->Draw(3, 0);
    rtv->Release();
  }
}

// What the game's picture holds, mip by mip: how many texels in each band of alpha (counted, never kept).
void Stats(ID3D11DeviceContext* c, ID3D11Device* dev, const Cleaned& e, const D3D11_TEXTURE2D_DESC& td) {
  D3D11_TEXTURE2D_DESC sd{};
  e.tex->GetDesc(&sd);
  sd.Usage = D3D11_USAGE_STAGING;
  sd.BindFlags = 0;
  sd.CPUAccessFlags = D3D11_CPU_ACCESS_READ;
  sd.MiscFlags = 0;
  ID3D11Texture2D* st = nullptr;
  if (FAILED(dev->CreateTexture2D(&sd, nullptr, &st)) || !st) return;
  c->CopyResource(st, e.tex);
  for (UINT m = 0; m < td.MipLevels; ++m) {
    D3D11_MAPPED_SUBRESOURCE map{};
    if (FAILED(c->Map(st, m, D3D11_MAP_READ, 0, &map)) || !map.pData) continue;  // waits once, per picture
    const UINT w = std::max(1u, td.Width >> m), h = std::max(1u, td.Height >> m);
    unsigned long long band[7] = {};  // 0, 1-2, 3-8, 9-32, 33-128, 129-254, 255
    for (UINT y = 0; y < h; ++y) {
      const uint8_t* row = static_cast<const uint8_t*>(map.pData) + static_cast<size_t>(map.RowPitch) * y;
      for (UINT x = 0; x < w; ++x) {
        const uint8_t a = row[x * 4 + 3];
        ++band[a == 0 ? 0 : a <= 2 ? 1 : a <= 8 ? 2 : a <= 32 ? 3 : a <= 128 ? 4 : a < 255 ? 5 : 6];
      }
    }
    c->Unmap(st, m);
    if (m < 8 || m + 1 == td.MipLevels)
      Log("texture fix: T%d mip %u (%ux%u) alpha 0: %llu, 1-2: %llu, 3-8: %llu, 9-32: %llu, 33-128: %llu, "
          "129-254: %llu, 255: %llu",
          e.id, m, w, h, band[0], band[1], band[2], band[3], band[4], band[5], band[6]);
  }
  st->Release();
}

// Makes the copy's faint islands empty, mip by mip: an island is texels with alpha > 0 that touch (8 neighbours); one
// whose strongest texel is below p.island/255 gets alpha 0 (colour kept). The icons' junk lies in such islands apart from
// the shapes; their glow is as faint at its edge but joins brighter texels. Read back and written on this thread, once per
// copy; nothing kept. Returns the texels made empty, all mips.
unsigned long long Islands(ID3D11DeviceContext* c, ID3D11Device* dev, const Cleaned& e, const D3D11_TEXTURE2D_DESC& td,
                           const Params& p) {
  D3D11_TEXTURE2D_DESC sd{};
  e.tex->GetDesc(&sd);
  sd.Usage = D3D11_USAGE_STAGING;
  sd.BindFlags = 0;
  sd.CPUAccessFlags = D3D11_CPU_ACCESS_READ;
  sd.MiscFlags = 0;
  ID3D11Texture2D* st = nullptr;
  if (FAILED(dev->CreateTexture2D(&sd, nullptr, &st)) || !st) return 0;
  c->CopyResource(st, e.tex);
  unsigned long long all = 0;
  std::vector<uint8_t> px;
  std::vector<int> label, stack;
  struct Island {
    int strongest = 0;
    unsigned long long texels = 0;
  };
  std::vector<Island> found;
  for (UINT m = 0; m < td.MipLevels; ++m) {
    D3D11_MAPPED_SUBRESOURCE map{};
    if (FAILED(c->Map(st, m, D3D11_MAP_READ, 0, &map)) || !map.pData) continue;  // waits once, per copy
    const int w = static_cast<int>(std::max(1u, td.Width >> m)), h = static_cast<int>(std::max(1u, td.Height >> m));
    px.resize(static_cast<size_t>(w) * h * 4);
    for (int y = 0; y < h; ++y)
      memcpy(&px[static_cast<size_t>(y) * w * 4],
             static_cast<const uint8_t*>(map.pData) + static_cast<size_t>(map.RowPitch) * y, static_cast<size_t>(w) * 4);
    c->Unmap(st, m);
    label.assign(static_cast<size_t>(w) * h, -1);
    found.clear();
    for (int start = 0; start < w * h; ++start) {
      if (label[start] >= 0 || px[static_cast<size_t>(start) * 4 + 3] == 0) continue;
      const int id = static_cast<int>(found.size());
      Island isl;
      label[start] = id;
      stack.assign(1, start);
      while (!stack.empty()) {
        const int i = stack.back();
        stack.pop_back();
        isl.strongest = std::max<int>(isl.strongest, px[static_cast<size_t>(i) * 4 + 3]);
        ++isl.texels;
        const int x = i % w, y = i / w;
        for (int dy = -1; dy <= 1; ++dy)
          for (int dx = -1; dx <= 1; ++dx) {
            const int nx = x + dx, ny = y + dy;
            if ((!dx && !dy) || nx < 0 || ny < 0 || nx >= w || ny >= h) continue;
            const int n = ny * w + nx;
            if (label[n] >= 0 || px[static_cast<size_t>(n) * 4 + 3] == 0) continue;
            label[n] = id;
            stack.push_back(n);
          }
      }
      found.push_back(isl);
    }
    unsigned long long emptied = 0;
    size_t emptiedIslands = 0;
    for (const Island& isl : found) emptiedIslands += isl.strongest < p.island;
    if (emptiedIslands) {
      for (size_t i = 0; i < label.size(); ++i)
        if (label[i] >= 0 && found[label[i]].strongest < p.island) {
          px[i * 4 + 3] = 0;
          ++emptied;
        }
      c->UpdateSubresource(e.tex, m, nullptr, px.data(), static_cast<UINT>(w) * 4, 0);
    }
    all += emptied;
    if (m == 0 || m == 1) {
      // By their strongest texel: 1-7, 8-15, 16-32, 33-128, 129-255 (islands, texels).
      size_t n[5] = {};
      unsigned long long t[5] = {};
      for (const Island& isl : found) {
        const int s = isl.strongest;
        const int b = s < 8 ? 0 : s < 16 ? 1 : s <= 32 ? 2 : s <= 128 ? 3 : 4;
        ++n[b];
        t[b] += isl.texels;
      }
      Log("texture fix: T%d mip %u: %zu islands, %zu made empty (%llu texels); by strongest texel: 1-7: %zu (%llu "
          "texels), 8-15: %zu (%llu), 16-32: %zu (%llu), 33-128: %zu (%llu), 129-255: %zu (%llu)",
          e.id, m, found.size(), emptiedIslands, emptied, n[0], t[0], n[1], t[1], n[2], t[2], n[3], t[3], n[4], t[4]);
    }
  }
  st->Release();
  return all;
}

void DropAll() {
  for (auto& [v, e] : r_cleaned) {
    Rel(e.out);
    Rel(e.tex);
    v->Release();
  }
  r_cleaned.clear();
}

// Makes (or makes again) e's clean copy. False: not a picture this mode cleans.
bool Make(ID3D11DeviceContext* c, ID3D11ShaderResourceView* view, Cleaned& e, const Params& p) {
  D3D11_SHADER_RESOURCE_VIEW_DESC vd{};
  view->GetDesc(&vd);
  if (vd.ViewDimension != D3D11_SRV_DIMENSION_TEXTURE2D) return false;
  ID3D11Texture2D* t = nullptr;
  if (FAILED(e.res->QueryInterface(__uuidof(ID3D11Texture2D), reinterpret_cast<void**>(&t))) || !t) return false;
  D3D11_TEXTURE2D_DESC td{};
  t->GetDesc(&td);
  t->Release();
  const DXGI_FORMAT readAs = vd.Format != DXGI_FORMAT_UNKNOWN ? vd.Format : td.Format;
  const DXGI_FORMAT outFmt = CleanFormat(readAs);
  if (outFmt == DXGI_FORMAT_UNKNOWN || td.ArraySize != 1 || td.SampleDesc.Count != 1 ||
      (td.BindFlags & (D3D11_BIND_RENDER_TARGET | D3D11_BIND_DEPTH_STENCIL | D3D11_BIND_UNORDERED_ACCESS)))
    return false;
  // Only pictures the game cannot rewrite unseen: a dynamic one changes through Map, which is not watched, so its
  // clean copy would keep showing the first picture (review 2026-12-18).
  if (td.Usage != D3D11_USAGE_DEFAULT && td.Usage != D3D11_USAGE_IMMUTABLE) return false;
  ID3D11Device* dev = nullptr;
  c->GetDevice(&dev);
  if (!dev) return false;
  bool ok = false;
  if (Pipeline(dev)) {
    if (!e.tex) {
      D3D11_TEXTURE2D_DESC cd{};
      cd.Width = td.Width;
      cd.Height = td.Height;
      cd.MipLevels = td.MipLevels;
      cd.ArraySize = 1;
      cd.Format = DXGI_FORMAT_R8G8B8A8_TYPELESS;
      cd.SampleDesc.Count = 1;
      cd.Usage = D3D11_USAGE_DEFAULT;
      cd.BindFlags = D3D11_BIND_SHADER_RESOURCE | D3D11_BIND_RENDER_TARGET;
      D3D11_SHADER_RESOURCE_VIEW_DESC od = vd;
      od.Format = outFmt;
      if (FAILED(dev->CreateTexture2D(&cd, nullptr, &e.tex)) || !e.tex ||
          FAILED(dev->CreateShaderResourceView(e.tex, &od, &e.out)) || !e.out) {
        Rel(e.out);
        Rel(e.tex);
      }
    }
    // The game's picture read whole (every mip from 0), whatever part its own view shows.
    D3D11_SHADER_RESOURCE_VIEW_DESC sd{};
    sd.Format = readAs;
    sd.ViewDimension = D3D11_SRV_DIMENSION_TEXTURE2D;
    sd.Texture2D.MostDetailedMip = 0;
    sd.Texture2D.MipLevels = td.MipLevels;
    ID3D11ShaderResourceView* src = nullptr;
    if (e.tex && SUCCEEDED(dev->CreateShaderResourceView(e.res, &sd, &src)) && src) {
      Saved s;
      Save(c, s);
      g_overlayBusy = true;
      if (!e.stats) {
        e.stats = true;
        Pass(c, dev, src, e, outFmt, td, Params{});
        Stats(c, dev, e, td);
      }
      Pass(c, dev, src, e, outFmt, td, p);
      const unsigned long long emptied = p.Islands() ? Islands(c, dev, e, td, p) : 0;
      g_overlayBusy = false;
      Restore(c, s);
      src->Release();
      ok = true;
      char more[64] = "";
      if (p.Islands()) snprintf(more, sizeof(more), "; %llu texels in islands made empty, all mips", emptied);
      Log("texture fix: T%d %ux%u %s, %u mips -> a clean copy (%s)%s%s", e.id, td.Width, td.Height, FmtText(readAs),
          td.MipLevels, ParamText(p).c_str(), more, e.floor == -2 ? ", again: the game wrote the picture" : "");
    }
  }
  dev->Release();
  return ok;
}

ID3D11ShaderResourceView* CleanFor(ID3D11DeviceContext* c, ID3D11ShaderResourceView* v, const Params& p) {
  if (!v) return nullptr;
  auto it = r_cleaned.find(v);
  if (it == r_cleaned.end()) {
    if (r_cleaned.size() >= kMaxCleaned) {
      Log("texture fix: %zu clean copies held; dropped, made again as needed", r_cleaned.size());
      DropAll();
    }
    Cleaned e;
    e.id = ++r_nextId;
    v->GetResource(&e.res);
    if (e.res) e.res->Release();  // the view holds it
    v->AddRef();
    it = r_cleaned.emplace(v, e).first;
  }
  Cleaned& e = it->second;
  if (e.skip || !e.res) return v;
  if (e.floor != p.Key()) {
    if (!Make(c, v, e, p)) {
      e.skip = true;
      return v;
    }
    e.floor = p.Key();
  }
  return e.out ? e.out : v;
}

int BeforeImpl(ID3D11DeviceContext* c) {
  const LONG mode = g_mode;
  if (mode == kModeHide) {
    InterlockedIncrement(&g_hidden);
    return 2;
  }
  if (mode == kModeClean) {
    c->PSGetShaderResources(0, kSlots, r_savedSrv);
    ID3D11ShaderResourceView* mine[kSlots] = {};
    bool any = false;
    const Params p{static_cast<int>(g_floor), static_cast<int>(g_island)};
    for (UINT i = 0; i < kSlots; ++i) {
      mine[i] = CleanFor(c, r_savedSrv[i], p);
      if (mine[i] != r_savedSrv[i]) any = true;
    }
    if (!any) {
      for (auto*& v : r_savedSrv) Rel(v);
      return 0;
    }
    c->PSSetShaderResources(0, kSlots, mine);
    r_swapped = 2;
    InterlockedIncrement(&g_cleanDraws);
    return 1;
  }
  c->PSGetSamplers(0, kSlots, r_savedSmp);
  ID3D11SamplerState* mine[kSlots] = {};
  bool any = false;
  for (UINT i = 0; i < kSlots; ++i) {
    mine[i] = Clamped(c, r_savedSmp[i]);
    if (mine[i] != r_savedSmp[i]) any = true;
  }
  if (!any) {
    for (auto*& s : r_savedSmp) Rel(s);
    return 0;
  }
  c->PSSetSamplers(0, kSlots, mine);
  r_swapped = 1;
  InterlockedIncrement(&g_fixed);
  return 1;
}

void AfterImpl(ID3D11DeviceContext* c) {
  if (r_swapped == 2) {
    c->PSSetShaderResources(0, kSlots, r_savedSrv);
    for (auto*& v : r_savedSrv) Rel(v);
  } else if (r_swapped == 1) {
    c->PSSetSamplers(0, kSlots, r_savedSmp);
    for (auto*& s : r_savedSmp) Rel(s);
  }
  r_swapped = 0;
}

// ---- the settings file --------------------------------------------------------------------------------------------------
std::wstring Trim(const std::wstring& s) {
  size_t a = s.find_first_not_of(L" \t\r\n");
  size_t b = s.find_last_not_of(L" \t\r\n");
  return a == std::wstring::npos ? L"" : s.substr(a, b - a + 1);
}

Settings Read(const std::wstring& path) {
  Settings s;
  bool psGiven = false;
  FILE* f = nullptr;
  if (_wfopen_s(&f, path.c_str(), L"rt, ccs=UTF-8") == 0 && f) {
    wchar_t line[1024];
    while (fgetws(line, 1024, f)) {
      std::wstring l = line;
      size_t c = l.find_first_of(L";#");
      if (c != std::wstring::npos) l = l.substr(0, c);
      size_t eq = l.find(L'=');
      if (eq == std::wstring::npos) continue;
      const std::wstring k = Trim(l.substr(0, eq)), v = Trim(l.substr(eq + 1));
      if (k == L"fix") s.on = v != L"0";
      else if (k == L"mode") s.mode = v == L"hide" ? kModeHide : v == L"clamp" ? kModeClamp : kModeClean;
      else if (k == L"floor") s.floor = std::clamp(_wtoi(v.c_str()), 0, 255);
      else if (k == L"island") s.island = std::clamp(_wtoi(v.c_str()), 0, 255);
      else if (k == L"ps") {
        psGiven = true;
        size_t at = 0;
        while (at < v.size() && s.n < kMaxPs) {
          size_t end = v.find_first_of(L", ", at);
          if (end == std::wstring::npos) end = v.size();
          const std::wstring one = v.substr(at, end - at);
          at = end + 1;
          if (one.empty()) continue;
          unsigned long long h = 0;
          if (swscanf_s(one.c_str(), L"%llx", &h) == 1 && h) s.ps[s.n++] = h;
        }
      }
    }
    fclose(f);
  }
  if (!psGiven)
    for (uint64_t h : kDefaultPs) s.ps[s.n++] = h;
  return s;
}

}  // namespace

void TexFixCheckFile(const std::wstring& dir) {
  static FILETIME seen{};
  static bool made = false;
  const std::wstring path = dir + L"\\texture_fix.ini";
  WIN32_FILE_ATTRIBUTE_DATA a;
  if (!GetFileAttributesExW(path.c_str(), GetFileExInfoStandard, &a)) {
    if (made) return;
    made = true;
    HANDLE h = CreateFileW(path.c_str(), GENERIC_WRITE, 0, nullptr, CREATE_NEW, FILE_ATTRIBUTE_NORMAL, nullptr);
    if (h != INVALID_HANDLE_VALUE) {
      DWORD wrote = 0;
      WriteFile(h, kDefaultFile, sizeof(kDefaultFile) - 1, &wrote, nullptr);
      CloseHandle(h);
      Log("texture fix: made texture_fix.ini with the defaults (on, clean, %s, %zu shaders)",
          ParamText(Params{kDefaultFloor, kDefaultIsland}).c_str(),
          sizeof(kDefaultPs) / sizeof(kDefaultPs[0]));
    }
    return;
  }
  if (CompareFileTime(&a.ftLastWriteTime, &seen) == 0) return;
  seen = a.ftLastWriteTime;
  const Settings s = Read(path);
  AcquireSRWLockExclusive(&g_lock);
  g_set = s;
  ReleaseSRWLockExclusive(&g_lock);
  InterlockedExchange(&g_floor, s.floor);
  InterlockedExchange(&g_island, s.island);
  InterlockedExchange(&g_mode, s.mode);
  if (!s.on) g_tfActive = false;  // at once; a shader bound before stays unfixed until the next PSSetShader anyway
  std::string list;
  for (int i = 0; i < s.n; ++i) {
    char b[24];
    snprintf(b, sizeof(b), "%s%016llX", i ? ", " : "", static_cast<unsigned long long>(s.ps[i]));
    list += b;
  }
  const std::string params =
      s.mode == kModeClean ? " (" + ParamText(Params{s.floor, s.island}) + ")" : std::string();
  Log("texture fix: %s, mode %s%s, pixel shaders %s", s.on ? "on" : "off", ModeText(s.mode), params.c_str(),
      list.empty() ? "(none)" : list.c_str());
}

void TexFixPixelShader(uint64_t hash) {
  bool active = false;
  if (hash) {
    AcquireSRWLockShared(&g_lock);
    if (g_set.on)
      for (int i = 0; i < g_set.n && !active; ++i) active = g_set.ps[i] == hash;
    ReleaseSRWLockShared(&g_lock);
  }
  g_tfActive = active;
}

int TexFixBefore(ID3D11DeviceContext* c) {
  __try {
    return BeforeImpl(c);
  } __except (EXCEPTION_EXECUTE_HANDLER) {
    Log("texture fix FAULT at a draw: off for this session (the game goes on)");
    g_overlayBusy = false;
    g_tfActive = false;
    AcquireSRWLockExclusive(&g_lock);
    g_set.on = false;
    ReleaseSRWLockExclusive(&g_lock);
    return 0;
  }
}

void TexFixAfter(ID3D11DeviceContext* c) {
  __try {
    AfterImpl(c);
  } __except (EXCEPTION_EXECUTE_HANDLER) {
    Log("texture fix FAULT after a draw");
  }
}

void TexFixWritten(ID3D11Resource* r) {
  if (!r || r_cleaned.empty()) return;
  for (auto& [v, e] : r_cleaned)
    if (e.res == r && e.floor >= 0) e.floor = -2;
}

bool TexFixIsOurs(ID3D11Resource* r) {
  if (!r) return false;
  for (auto& [v, e] : r_cleaned)
    if (e.tex == r) return true;
  return false;
}

void TexFixLogStats() {
  const LONG fixed = InterlockedExchange(&g_fixed, 0), hidden = InterlockedExchange(&g_hidden, 0),
             cleaned = InterlockedExchange(&g_cleanDraws, 0);
  if (fixed || hidden || cleaned)
    Log("  texture fix: %ld draws read clean copies, %ld read clamped, %ld hidden", cleaned, fixed, hidden);
}

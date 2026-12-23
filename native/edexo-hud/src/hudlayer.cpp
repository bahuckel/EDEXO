// edexo_hud.dll: the game's cockpit HUD in a layer of its own. See hudlayer.h.
#include "hudlayer.h"

#include <windows.h>

#include <vector>

#include "log.h"
#include "overlay.h"

bool g_hudLayerOpen = false;

namespace {

// A run of HUD draws ends when the game draws to another target, every frame. Only if that never came: a new run.
constexpr ULONGLONG kRunMs = 100;

ID3D11Texture2D* r_tex = nullptr;
ID3D11RenderTargetView* r_rtv = nullptr;
ID3D11ShaderResourceView* r_srv = nullptr;
UINT r_w = 0, r_h = 0;
constexpr ULONGLONG kTryAgainMs = 10000;
ULONGLONG r_failedAt = 0;  // the layer could not be made (no memory left): not asked for again at every draw
ID3D11Resource* r_target = nullptr;  // the run's target: an address to compare with, not kept alive
ULONGLONG r_opened = 0;
UINT r_inLayer = 0;  // draws in the layer so far, this run
bool r_noLayerLogged = false;
uint64_t r_draws = 0, r_runs = 0;

// The game's blend and depth states, each with the one its draw gets in the layer. Null: such a draw is left out of it.
struct BlendPair {
  ID3D11BlendState* game;
  ID3D11BlendState* layer;
};
struct DepthPair {
  ID3D11DepthStencilState* game;  // null: Direct3D's default
  ID3D11DepthStencilState* layer;
};
std::vector<BlendPair>* r_blends = nullptr;
std::vector<DepthPair>* r_depths = nullptr;

// The game's state between HudLayerBegin and HudLayerEnd.
struct Held {
  ID3D11RenderTargetView* rtv[D3D11_SIMULTANEOUS_RENDER_TARGET_COUNT] = {};
  ID3D11DepthStencilView* dsv = nullptr;
  ID3D11BlendState* blend = nullptr;
  float factor[4] = {};
  UINT mask = 0;
  ID3D11DepthStencilState* depth = nullptr;
  UINT ref = 0;
};
Held r_held;

template <typename T>
void Rel(T*& p) {
  if (p) p->Release();
  p = nullptr;
}

void Release(Held& h) {
  for (auto*& v : h.rtv) Rel(v);
  Rel(h.dsv);
  Rel(h.blend);
  Rel(h.depth);
}

ID3D11Resource* TargetOf(ID3D11RenderTargetView* rtv) {
  ID3D11Resource* res = nullptr;
  if (rtv) rtv->GetResource(&res);
  if (res) res->Release();  // the view keeps it; only its address is used
  return res;
}

// Whether a source factor reads only what the draw itself puts out: nothing of the target, no second output.
bool OwnFactor(D3D11_BLEND f) {
  switch (f) {
    case D3D11_BLEND_ZERO:
    case D3D11_BLEND_ONE:
    case D3D11_BLEND_SRC_COLOR:
    case D3D11_BLEND_INV_SRC_COLOR:
    case D3D11_BLEND_SRC_ALPHA:
    case D3D11_BLEND_INV_SRC_ALPHA:
    case D3D11_BLEND_BLEND_FACTOR:
    case D3D11_BLEND_INV_BLEND_FACTOR:
      return true;
    default:
      return false;
  }
}

/*
  The game's blending, with the layer's alpha kept as well: how much of what lies below still shows. A draw that lays
  its colour over (target x (1 - alpha)) covers that much more; one that only adds light (target x 1) covers nothing.
  Every HUD draw is one of the two. Anything else (no blending, factors that read the target) has no place in a layer.
*/
ID3D11BlendState* LayerBlend(ID3D11Device* dev, ID3D11BlendState* game) {
  if (!game) return nullptr;
  if (!r_blends) r_blends = new std::vector<BlendPair>();
  for (const BlendPair& p : *r_blends)
    if (p.game == game) return p.layer;
  D3D11_BLEND_DESC d{};
  game->GetDesc(&d);
  auto& rt = d.RenderTarget[0];
  constexpr UINT8 kColour = D3D11_COLOR_WRITE_ENABLE_RED | D3D11_COLOR_WRITE_ENABLE_GREEN | D3D11_COLOR_WRITE_ENABLE_BLUE;
  const bool over = rt.DestBlend == D3D11_BLEND_INV_SRC_ALPHA, adds = rt.DestBlend == D3D11_BLEND_ONE;
  ID3D11BlendState* layer = nullptr;
  if (rt.BlendEnable && rt.BlendOp == D3D11_BLEND_OP_ADD && OwnFactor(rt.SrcBlend) && (over || adds) &&
      (rt.RenderTargetWriteMask & kColour) == kColour) {
    rt.SrcBlendAlpha = over ? D3D11_BLEND_ONE : D3D11_BLEND_ZERO;
    rt.DestBlendAlpha = over ? D3D11_BLEND_INV_SRC_ALPHA : D3D11_BLEND_ONE;
    rt.BlendOpAlpha = D3D11_BLEND_OP_ADD;
    rt.RenderTargetWriteMask = D3D11_COLOR_WRITE_ENABLE_ALL;
    if (FAILED(dev->CreateBlendState(&d, &layer))) layer = nullptr;
  }
  game->AddRef();  // so that its address stays its own
  r_blends->push_back({game, layer});
  return layer;
}

// The game's depth and stencil tests as they are, writing neither: its own draw comes next and must find them untouched.
ID3D11DepthStencilState* LayerDepth(ID3D11Device* dev, ID3D11DepthStencilState* game) {
  if (!r_depths) r_depths = new std::vector<DepthPair>();
  for (const DepthPair& p : *r_depths)
    if (p.game == game) return p.layer;
  D3D11_DEPTH_STENCIL_DESC d{};
  if (game) {
    game->GetDesc(&d);
  } else {
    d.DepthEnable = TRUE;
    d.DepthFunc = D3D11_COMPARISON_LESS;
  }
  d.DepthWriteMask = D3D11_DEPTH_WRITE_MASK_ZERO;
  d.StencilWriteMask = 0;
  ID3D11DepthStencilState* layer = nullptr;
  if (FAILED(dev->CreateDepthStencilState(&d, &layer))) layer = nullptr;
  if (game) game->AddRef();
  r_depths->push_back({game, layer});
  return layer;
}

bool EnsureLayer(ID3D11DeviceContext* c, const D3D11_TEXTURE2D_DESC& target) {
  if (r_tex && r_w == target.Width && r_h == target.Height) return true;
  if (r_failedAt && GetTickCount64() - r_failedAt < kTryAgainMs) return false;
  HudLayerDrop();
  ID3D11Device* dev = nullptr;
  c->GetDevice(&dev);
  if (!dev) return false;
  D3D11_TEXTURE2D_DESC d{};
  d.Width = target.Width;
  d.Height = target.Height;
  d.MipLevels = d.ArraySize = 1;
  d.Format = DXGI_FORMAT_R16G16B16A16_FLOAT;  // the scene's range (its target holds light above 1), and an alpha
  d.SampleDesc.Count = 1;
  d.BindFlags = D3D11_BIND_RENDER_TARGET | D3D11_BIND_SHADER_RESOURCE;
  const bool ok = SUCCEEDED(dev->CreateTexture2D(&d, nullptr, &r_tex)) &&
                  SUCCEEDED(dev->CreateRenderTargetView(r_tex, nullptr, &r_rtv)) &&
                  SUCCEEDED(dev->CreateShaderResourceView(r_tex, nullptr, &r_srv));
  dev->Release();
  r_failedAt = ok ? 0 : GetTickCount64();
  if (!ok) {
    HudLayerDrop();
    return false;
  }
  r_w = d.Width;
  r_h = d.Height;
  Log("overlay: behind the game's HUD: a layer of %ux%u for it (the target is format %u)", r_w, r_h,
      static_cast<UINT>(target.Format));
  return true;
}

// The layer and its states bound for the draw at hand, the game's kept in r_held. False: nothing bound.
bool Bind(ID3D11DeviceContext* c) {
  Held& h = r_held;
  c->OMGetRenderTargets(D3D11_SIMULTANEOUS_RENDER_TARGET_COUNT, h.rtv, &h.dsv);
  if (!h.rtv[0] || TargetOf(h.rtv[0]) != r_target) {
    g_hudLayerOpen = false;  // the game went on to another target: this frame's HUD is done
    return false;
  }
  // Nothing that writes elsewhere may run twice: stream output (needs a geometry shader), or a buffer beside the target.
  ID3D11GeometryShader* gs = nullptr;
  UINT n = 0;
  c->GSGetShader(&gs, nullptr, &n);
  ID3D11UnorderedAccessView* uav[D3D11_PS_CS_UAV_REGISTER_COUNT - 1] = {};
  c->OMGetRenderTargetsAndUnorderedAccessViews(0, nullptr, nullptr, 1, D3D11_PS_CS_UAV_REGISTER_COUNT - 1, uav);
  bool once = gs != nullptr;
  Rel(gs);
  for (auto*& u : uav) {
    if (u) once = true;
    Rel(u);
  }
  if (once) return false;
  c->OMGetBlendState(&h.blend, h.factor, &h.mask);
  c->OMGetDepthStencilState(&h.depth, &h.ref);
  ID3D11Device* dev = nullptr;
  c->GetDevice(&dev);
  if (!dev) return false;
  ID3D11BlendState* blend = LayerBlend(dev, h.blend);
  ID3D11DepthStencilState* depth = blend ? LayerDepth(dev, h.depth) : nullptr;
  dev->Release();
  if (!blend || !depth) return false;
  c->OMSetRenderTargets(1, &r_rtv, h.dsv);
  c->OMSetBlendState(blend, h.factor, h.mask);
  c->OMSetDepthStencilState(depth, h.ref);
  return true;
}

}  // namespace

void HudLayerOpen(ID3D11DeviceContext* ctx) {
  ID3D11RenderTargetView* rtv = nullptr;
  ctx->OMGetRenderTargets(1, &rtv, nullptr);
  if (!rtv) return;
  ID3D11Resource* target = TargetOf(rtv);
  const ULONGLONG now = GetTickCount64();
  if (g_hudLayerOpen && target == r_target && now - r_opened < kRunMs) {
    rtv->Release();
    return;
  }
  g_hudLayerOpen = false;
  D3D11_RENDER_TARGET_VIEW_DESC vd{};
  rtv->GetDesc(&vd);
  D3D11_TEXTURE2D_DESC td{};
  ID3D11Texture2D* tex = nullptr;
  if (target && SUCCEEDED(target->QueryInterface(IID_PPV_ARGS(&tex)))) {
    tex->GetDesc(&td);
    tex->Release();
  }
  rtv->Release();
  const bool plain = td.SampleDesc.Count == 1 && vd.ViewDimension == D3D11_RTV_DIMENSION_TEXTURE2D && vd.Texture2D.MipSlice == 0;
  if (!plain || !EnsureLayer(ctx, td)) {
    if (!r_noLayerLogged)
      Log("overlay: behind the game's HUD: not possible for this target (%ux%u, format %u, %u samples): drawn in front",
          td.Width, td.Height, static_cast<UINT>(td.Format), td.SampleDesc.Count);
    r_noLayerLogged = true;
    return;
  }
  const float empty[4] = {0, 0, 0, 0};
  ctx->ClearRenderTargetView(r_rtv, empty);
  r_target = target;
  r_opened = now;
  r_inLayer = 0;
  ++r_runs;
  g_hudLayerOpen = true;
}

bool HudLayerBegin(ID3D11DeviceContext* ctx) {
  g_overlayBusy = true;
  const bool on = Bind(ctx);
  if (!on) Release(r_held);
  g_overlayBusy = false;
  return on;
}

void HudLayerEnd(ID3D11DeviceContext* ctx) {
  g_overlayBusy = true;
  Held& h = r_held;
  ctx->OMSetRenderTargets(D3D11_SIMULTANEOUS_RENDER_TARGET_COUNT, h.rtv, h.dsv);
  ctx->OMSetBlendState(h.blend, h.factor, h.mask);
  ctx->OMSetDepthStencilState(h.depth, h.ref);
  Release(h);
  g_overlayBusy = false;
  ++r_inLayer;
  ++r_draws;
}

ID3D11ShaderResourceView* HudLayerFor(ID3D11RenderTargetView* target) {
  return g_hudLayerOpen && r_inLayer && target && TargetOf(target) == r_target ? r_srv : nullptr;
}

void HudLayerDrop() {
  g_hudLayerOpen = false;
  Rel(r_srv);
  Rel(r_rtv);
  Rel(r_tex);
  r_w = r_h = 0;
}

void HudLayerForget() {
  HudLayerDrop();
  r_failedAt = 0;
  if (r_blends) {
    for (BlendPair& p : *r_blends) {
      Rel(p.game);
      Rel(p.layer);
    }
    r_blends->clear();
  }
  if (r_depths) {
    for (DepthPair& p : *r_depths) {
      Rel(p.game);
      Rel(p.layer);
    }
    r_depths->clear();
  }
}

void HudLayerLogStats(bool log) {
  if (log && r_draws)
    Log("  overlay: behind the game's HUD: %llu of its draws made again in %llu frames", r_draws, r_runs);
  r_draws = r_runs = 0;
}

// edexo_hud.dll: the game's cockpit HUD in a layer of its own. See hudlayer.h.
#include "hudlayer.h"

#include <windows.h>

#include <algorithm>
#include <cstring>
#include <initializer_list>
#include <vector>

#include "hudlayer_ps.h"  // kLayerPs (fxc, build.mjs)
#include "log.h"
#include "overlay.h"
#include "overlay_vs.h"  // kOverlayVs

bool g_hudLayerOpen = false;
bool g_hudOnce = false;
bool g_hudMisfit = false;
bool g_hudRun = false;
bool g_hudStood = false;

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
UINT r_inLayer = 0;  // draws in the layer so far, this run (twice)
bool r_noLayerLogged = false;
uint64_t r_draws = 0, r_runs = 0, r_onceCounted = 0;  // since the last summary

// Whether the game's draws need to be made only once (hudlayer.h).
constexpr UINT kProve = 120, kMostToProve = 30000;
UINT r_fine = 0, r_needed = kProve;  // frames in a row that would have done; how many it takes
const char* r_wrong = nullptr;       // what would not have, in this run
const char* r_toldWrong = nullptr;
bool r_onceSaid = false;
int r_told = 0;                      // lines of the log about it
constexpr int kMostTold = 20;
bool r_never = false;

ID3D11RenderTargetView* r_real = nullptr;  // once: the game's target, for which the layer stands; kept while g_hudStood
struct Blending {
  ID3D11BlendState* state = nullptr;  // kept alive by its pair below; without one it is bound as it is
  float factor[4] = {};
  UINT mask = 0;
};
Blending r_game;  // once: what the game has set

// When each slot was last drawn. One drawn a moment ago is waited for before the layer is done with, and as many times as
// then: with two views of the cockpit in one target (one for each eye) it is drawn in both.
struct SlotSeen {
  UINT run = 0;  // 0: never
  UINT draws = 0, expected = 0;
};
constexpr UINT kStillThere = 16;  // runs
UINT r_run = 0;
SlotSeen r_slots[kHudLayerSlots];

// What lays the layer over the target.
ID3D11VertexShader* r_overVs = nullptr;
ID3D11PixelShader* r_overPs = nullptr;
ID3D11BlendState* r_overBlend = nullptr;
ID3D11DepthStencilState* r_overDepth = nullptr;
ID3D11RasterizerState* r_overRs = nullptr;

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
  Every HUD draw is one of the two, or writes no colour at all (a mask for the ones after it). Anything else (no blending,
  factors that read the target) has no place in a layer.
*/
ID3D11BlendState* LayerBlend(ID3D11DeviceContext* c, ID3D11BlendState* game) {
  if (!game) return nullptr;
  if (!r_blends) r_blends = new std::vector<BlendPair>();
  for (const BlendPair& p : *r_blends)
    if (p.game == game) return p.layer;
  ID3D11Device* dev = nullptr;
  c->GetDevice(&dev);
  if (!dev) return nullptr;
  D3D11_BLEND_DESC d{};
  game->GetDesc(&d);
  auto& rt = d.RenderTarget[0];
  constexpr UINT8 kColour = D3D11_COLOR_WRITE_ENABLE_RED | D3D11_COLOR_WRITE_ENABLE_GREEN | D3D11_COLOR_WRITE_ENABLE_BLUE;
  const bool over = rt.DestBlend == D3D11_BLEND_INV_SRC_ALPHA, adds = rt.DestBlend == D3D11_BLEND_ONE;
  ID3D11BlendState* layer = nullptr;
  if (!(rt.RenderTargetWriteMask & kColour)) {
    rt.RenderTargetWriteMask = 0;
    if (FAILED(dev->CreateBlendState(&d, &layer))) layer = nullptr;
  } else if (rt.BlendEnable && rt.BlendOp == D3D11_BLEND_OP_ADD && OwnFactor(rt.SrcBlend) && (over || adds) &&
      (rt.RenderTargetWriteMask & kColour) == kColour) {
    rt.SrcBlendAlpha = over ? D3D11_BLEND_ONE : D3D11_BLEND_ZERO;
    rt.DestBlendAlpha = over ? D3D11_BLEND_INV_SRC_ALPHA : D3D11_BLEND_ONE;
    rt.BlendOpAlpha = D3D11_BLEND_OP_ADD;
    rt.RenderTargetWriteMask = D3D11_COLOR_WRITE_ENABLE_ALL;
    if (FAILED(dev->CreateBlendState(&d, &layer))) layer = nullptr;
  }
  dev->Release();
  game->AddRef();  // so that its address stays its own
  r_blends->push_back({game, layer});
  return layer;
}

// The game's depth and stencil tests as they are, writing neither: its own draw comes next and must find them untouched.
ID3D11DepthStencilState* LayerDepth(ID3D11DeviceContext* c, ID3D11DepthStencilState* game) {
  if (!r_depths) r_depths = new std::vector<DepthPair>();
  for (const DepthPair& p : *r_depths)
    if (p.game == game) return p.layer;
  ID3D11Device* dev = nullptr;
  c->GetDevice(&dev);
  if (!dev) return nullptr;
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
  dev->Release();
  if (game) game->AddRef();
  r_depths->push_back({game, layer});
  return layer;
}

void DropLayer() {
  Rel(r_srv);
  Rel(r_rtv);
  Rel(r_tex);
  r_w = r_h = 0;
}

bool EnsureLayer(ID3D11DeviceContext* c, const D3D11_TEXTURE2D_DESC& target) {
  if (r_tex && r_w == target.Width && r_h == target.Height) return true;
  if (r_failedAt && GetTickCount64() - r_failedAt < kTryAgainMs) return false;
  DropLayer();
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
    DropLayer();
    return false;
  }
  r_w = d.Width;
  r_h = d.Height;
  Log("overlay: behind the game's HUD: a layer of %ux%u for it (the target is format %u)", r_w, r_h,
      static_cast<UINT>(target.Format));
  return true;
}

bool EnsureOver(ID3D11DeviceContext* c) {
  if (r_overRs) return true;
  ID3D11Device* dev = nullptr;
  c->GetDevice(&dev);
  if (!dev) return false;
  D3D11_BLEND_DESC bd{};
  auto& rt = bd.RenderTarget[0];
  rt.BlendEnable = TRUE;
  rt.SrcBlend = rt.SrcBlendAlpha = D3D11_BLEND_ONE;
  rt.DestBlend = rt.DestBlendAlpha = D3D11_BLEND_INV_SRC_ALPHA;
  rt.BlendOp = rt.BlendOpAlpha = D3D11_BLEND_OP_ADD;
  rt.RenderTargetWriteMask = D3D11_COLOR_WRITE_ENABLE_RED | D3D11_COLOR_WRITE_ENABLE_GREEN | D3D11_COLOR_WRITE_ENABLE_BLUE;
  D3D11_DEPTH_STENCIL_DESC dd{};
  dd.DepthFunc = D3D11_COMPARISON_ALWAYS;
  D3D11_RASTERIZER_DESC rd{};
  rd.FillMode = D3D11_FILL_SOLID;
  rd.CullMode = D3D11_CULL_NONE;
  rd.DepthClipEnable = TRUE;
  const bool ok = SUCCEEDED(dev->CreateVertexShader(kOverlayVs, sizeof(kOverlayVs), nullptr, &r_overVs)) &&
                  SUCCEEDED(dev->CreatePixelShader(kLayerPs, sizeof(kLayerPs), nullptr, &r_overPs)) &&
                  SUCCEEDED(dev->CreateBlendState(&bd, &r_overBlend)) &&
                  SUCCEEDED(dev->CreateDepthStencilState(&dd, &r_overDepth)) &&
                  SUCCEEDED(dev->CreateRasterizerState(&rd, &r_overRs));
  dev->Release();
  if (!ok) r_never = true;
  return ok;
}

// Every piece of state LayOver touches, but the target and the blending, which are known.
struct Kept {
  ID3D11InputLayout* il = nullptr;
  D3D11_PRIMITIVE_TOPOLOGY topo = D3D11_PRIMITIVE_TOPOLOGY_UNDEFINED;
  ID3D11VertexShader* vs = nullptr;
  ID3D11HullShader* hs = nullptr;
  ID3D11DomainShader* ds = nullptr;
  ID3D11GeometryShader* gs = nullptr;
  ID3D11PixelShader* ps = nullptr;
  ID3D11ShaderResourceView* srv = nullptr;
  UINT views = D3D11_VIEWPORT_AND_SCISSORRECT_OBJECT_COUNT_PER_PIPELINE;
  D3D11_VIEWPORT view[D3D11_VIEWPORT_AND_SCISSORRECT_OBJECT_COUNT_PER_PIPELINE] = {};
  ID3D11RasterizerState* rs = nullptr;
  ID3D11DepthStencilView* dsv = nullptr;
  ID3D11DepthStencilState* depth = nullptr;
  UINT ref = 0;
  ID3D11Predicate* only = nullptr;  // the game draws the next things only if something was seen: not this
  BOOL onlyIf = FALSE;
};

// Once: what the layer holds goes over the game's target, which is bound again with the game's blending.
void LayOver(ID3D11DeviceContext* c) {
  g_hudOnce = g_hudMisfit = false;
  const bool busy = g_overlayBusy;
  g_overlayBusy = true;
  Kept k;
  UINT n = 0;
  c->IAGetInputLayout(&k.il);
  c->IAGetPrimitiveTopology(&k.topo);
  c->VSGetShader(&k.vs, nullptr, &n);
  n = 0;
  c->HSGetShader(&k.hs, nullptr, &n);
  n = 0;
  c->DSGetShader(&k.ds, nullptr, &n);
  n = 0;
  c->GSGetShader(&k.gs, nullptr, &n);
  n = 0;
  c->PSGetShader(&k.ps, nullptr, &n);
  c->PSGetShaderResources(0, 1, &k.srv);
  c->RSGetViewports(&k.views, k.view);
  c->RSGetState(&k.rs);
  c->OMGetRenderTargets(0, nullptr, &k.dsv);
  c->OMGetDepthStencilState(&k.depth, &k.ref);
  c->GetPredication(&k.only, &k.onlyIf);

  const D3D11_VIEWPORT all{0, 0, static_cast<float>(r_w), static_cast<float>(r_h), 0, 1};
  if (k.only) c->SetPredication(nullptr, FALSE);
  c->OMSetRenderTargets(1, &r_real, nullptr);
  c->OMSetBlendState(r_overBlend, nullptr, 0xFFFFFFFF);
  c->OMSetDepthStencilState(r_overDepth, 0);
  c->IASetInputLayout(nullptr);
  c->IASetPrimitiveTopology(D3D11_PRIMITIVE_TOPOLOGY_TRIANGLESTRIP);
  c->VSSetShader(r_overVs, nullptr, 0);
  c->HSSetShader(nullptr, nullptr, 0);
  c->DSSetShader(nullptr, nullptr, 0);
  c->GSSetShader(nullptr, nullptr, 0);
  c->PSSetShader(r_overPs, nullptr, 0);
  c->PSSetShaderResources(0, 1, &r_srv);
  c->RSSetViewports(1, &all);
  c->RSSetState(r_overRs);
  c->Draw(4, 0);

  c->PSSetShaderResources(0, 1, &k.srv);
  c->PSSetShader(k.ps, nullptr, 0);
  c->GSSetShader(k.gs, nullptr, 0);
  c->DSSetShader(k.ds, nullptr, 0);
  c->HSSetShader(k.hs, nullptr, 0);
  c->VSSetShader(k.vs, nullptr, 0);
  c->IASetPrimitiveTopology(k.topo);
  c->IASetInputLayout(k.il);
  c->RSSetViewports(k.views, k.view);
  c->RSSetState(k.rs);
  c->OMSetRenderTargets(1, &r_real, k.dsv);
  c->OMSetBlendState(r_game.state, r_game.factor, r_game.mask);
  c->OMSetDepthStencilState(k.depth, k.ref);
  if (k.only) c->SetPredication(k.only, k.onlyIf);
  for (IUnknown* u : std::initializer_list<IUnknown*>{k.il, k.vs, k.hs, k.ds, k.gs, k.ps, k.srv, k.rs, k.dsv, k.depth, k.only})
    if (u) u->Release();
  g_overlayBusy = busy;
}

void LetGoOfTarget() {
  Rel(r_real);
  g_hudStood = false;
}

void Tell(const char* what, const char* why) {
  if (++r_told <= kMostTold) Log("overlay: behind the game's HUD: %s%s", what, why);
}

// Something came that a layer in the target's place cannot take (`why`): nothing of it if the layer's work is done.
void Misfit(ID3D11DeviceContext* c, const char* why) {
  if (g_hudOnce) {
    LayOver(c);
    r_needed = (std::min)(r_needed * 4, kMostToProve);
    Tell("each of its draws made twice again: ", why);
    r_toldWrong = why;
    r_onceSaid = false;
  } else if (!g_hudLayerOpen) {
    return;
  }
  r_wrong = why;
}

// The frame's HUD is over. `seen`: by the game setting another target, as it has to be for `once`.
void EndRun(ID3D11DeviceContext* c, bool seen) {
  if (!g_hudRun) return;
  if (g_hudOnce) LayOver(c);
  g_hudRun = g_hudLayerOpen = g_hudMisfit = false;
  const bool slot = std::any_of(r_slots, r_slots + kHudLayerSlots, [](const SlotSeen& s) { return s.run == r_run; });
  if (r_wrong && r_wrong != r_toldWrong) {
    Tell("its draws have to be made twice: ", r_wrong);
    r_toldWrong = r_wrong;
  }
  if (r_wrong || !seen) r_fine = 0;
  else if (slot && r_fine < kMostToProve) ++r_fine;
}

// Twice: the layer and its states bound for the draw at hand, the game's kept in r_held. False: nothing bound.
bool Bind(ID3D11DeviceContext* c) {
  Held& h = r_held;
  c->OMGetRenderTargets(D3D11_SIMULTANEOUS_RENDER_TARGET_COUNT, h.rtv, &h.dsv);
  if (!h.rtv[0] || TargetOf(h.rtv[0]) != r_target) {
    EndRun(c, false);  // the game went on to another target, and the hooks were not told
    return false;
  }
  if (std::any_of(h.rtv + 1, h.rtv + D3D11_SIMULTANEOUS_RENDER_TARGET_COUNT, [](auto* v) { return v != nullptr; }))
    r_wrong = "more than one target";
  // Nothing that writes elsewhere may run twice: stream output (needs a geometry shader; drawn once it is no matter), or a
  // buffer beside the target.
  ID3D11GeometryShader* gs = nullptr;
  UINT n = 0;
  c->GSGetShader(&gs, nullptr, &n);
  ID3D11UnorderedAccessView* uav[D3D11_PS_CS_UAV_REGISTER_COUNT - 1] = {};
  c->OMGetRenderTargetsAndUnorderedAccessViews(0, nullptr, nullptr, 1, D3D11_PS_CS_UAV_REGISTER_COUNT - 1, uav);
  bool elsewhere = false;
  for (auto*& u : uav) {
    if (u) elsewhere = true;
    Rel(u);
  }
  c->OMGetBlendState(&h.blend, h.factor, &h.mask);
  c->OMGetDepthStencilState(&h.depth, &h.ref);
  ID3D11BlendState* blend = LayerBlend(c, h.blend);
  if (elsewhere || !blend) r_wrong = elsewhere ? "a draw that writes elsewhere too" : "a draw that is not laid over";
  ID3D11DepthStencilState* depth = blend && !elsewhere && !gs ? LayerDepth(c, h.depth) : nullptr;
  Rel(gs);
  if (!depth) return false;
  c->OMSetRenderTargets(1, &r_rtv, h.dsv);
  c->OMSetBlendState(blend, h.factor, h.mask);
  c->OMSetDepthStencilState(depth, h.ref);
  return true;
}

// Once, if the frames so far allow it: the layer bound in the target's place, with the game's blending made for it.
bool StandIn(ID3D11DeviceContext* c, ID3D11RenderTargetView* const* rtv, ID3D11DepthStencilView* dsv, DXGI_FORMAT target) {
  // A target with an alpha would need what the game's draws do to it, and one of whole numbers ends at 1 after each draw.
  if (r_never || r_fine < r_needed || target != DXGI_FORMAT_R11G11B10_FLOAT) return false;
  if (std::any_of(rtv + 1, rtv + D3D11_SIMULTANEOUS_RENDER_TARGET_COUNT, [](auto* v) { return v != nullptr; })) return false;
  ID3D11BlendState* state = nullptr;
  c->OMGetBlendState(&state, r_game.factor, &r_game.mask);
  if (state) state->Release();  // bound, and with its pair kept alive
  ID3D11BlendState* const layer = LayerBlend(c, state);
  if (!layer || !EnsureOver(c)) return false;
  r_game.state = state;
  r_real = rtv[0];
  r_real->AddRef();
  g_hudStood = true;
  c->OMSetRenderTargets(1, &r_rtv, dsv);
  c->OMSetBlendState(layer, r_game.factor, r_game.mask);
  return true;
}

}  // namespace

void HudLayerOpen(ID3D11DeviceContext* ctx, bool twice) {
  const ULONGLONG now = GetTickCount64();
  if (g_hudOnce && now - r_opened < kRunMs) return;  // the hooks tell when it is over
  if (g_hudRun && !g_hudOnce && now - r_opened < kRunMs) {
    ID3D11RenderTargetView* same = nullptr;
    ctx->OMGetRenderTargets(1, &same, nullptr);
    const bool on = same && TargetOf(same) == r_target;
    Rel(same);
    if (on) return;
  }
  EndRun(ctx, false);
  LetGoOfTarget();
  ID3D11RenderTargetView* rtv[D3D11_SIMULTANEOUS_RENDER_TARGET_COUNT] = {};
  ID3D11DepthStencilView* dsv = nullptr;
  ctx->OMGetRenderTargets(D3D11_SIMULTANEOUS_RENDER_TARGET_COUNT, rtv, &dsv);
  auto done = [&] {
    for (auto*& v : rtv) Rel(v);
    Rel(dsv);
  };
  ID3D11Resource* target = TargetOf(rtv[0]);
  if (!target) return done();
  D3D11_RENDER_TARGET_VIEW_DESC vd{};
  rtv[0]->GetDesc(&vd);
  D3D11_TEXTURE2D_DESC td{};
  ID3D11Texture2D* tex = nullptr;
  if (SUCCEEDED(target->QueryInterface(IID_PPV_ARGS(&tex)))) {
    tex->GetDesc(&td);
    tex->Release();
  }
  const bool plain = td.SampleDesc.Count == 1 && vd.ViewDimension == D3D11_RTV_DIMENSION_TEXTURE2D && vd.Texture2D.MipSlice == 0;
  if (!plain || !EnsureLayer(ctx, td)) {
    if (!r_noLayerLogged)
      Log("overlay: behind the game's HUD: not possible for this target (%ux%u, format %u, %u samples): drawn in front",
          td.Width, td.Height, static_cast<UINT>(td.Format), td.SampleDesc.Count);
    r_noLayerLogged = true;
    return done();
  }
  const float empty[4] = {0, 0, 0, 0};
  ctx->ClearRenderTargetView(r_rtv, empty);
  r_target = target;
  r_opened = now;
  r_inLayer = 0;
  r_wrong = nullptr;
  if (!++r_run) r_run = 1;
  g_hudRun = true;
  g_hudOnce = !twice && StandIn(ctx, rtv, dsv, vd.Format);
  g_hudLayerOpen = !g_hudOnce;
  if (g_hudOnce) {
    if (!r_onceSaid) Tell("each of its draws made once, into the layer", "");
    r_onceSaid = true;
    ++r_onceCounted;
  } else {
    ++r_runs;
  }
  done();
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

ID3D11RenderTargetView* HudLayerTargets(ID3D11DeviceContext* ctx, UINT n, ID3D11RenderTargetView* const* rtv, bool more) {
  if (n == D3D11_KEEP_RENDER_TARGETS_AND_DEPTH_STENCIL) {
    Misfit(ctx, "a buffer beside the target");
    return nullptr;
  }
  ID3D11RenderTargetView* const first = n && rtv ? rtv[0] : nullptr;
  for (UINT i = 1; first && i < n; ++i) more = more || rtv[i];
  if (first && first == r_rtv && r_real) {  // another mod puts back what it found bound
    if (g_hudOnce && !more) return nullptr;
    Misfit(ctx, "another way to draw into the target");
    return r_real;
  }
  if (!g_hudRun) {
    if (GetTickCount64() - r_opened > kRunMs) LetGoOfTarget();
    return nullptr;
  }
  if (!first || TargetOf(first) != r_target) {
    EndRun(ctx, true);
    return nullptr;
  }
  if (!g_hudOnce) return nullptr;
  if (first != r_real) {
    D3D11_RENDER_TARGET_VIEW_DESC now{}, was{};
    first->GetDesc(&now);
    r_real->GetDesc(&was);
    more = more || now.Format != was.Format || now.ViewDimension != was.ViewDimension || now.Texture2D.MipSlice;
  }
  if (more) {
    Misfit(ctx, "another way to draw into the target");
    return nullptr;
  }
  if (first != r_real) {
    first->AddRef();
    Rel(r_real);
    r_real = first;
  }
  return r_rtv;
}

ID3D11BlendState* HudLayerBlending(ID3D11DeviceContext* ctx, ID3D11BlendState* state, const float* factor, UINT mask) {
  const float ones[4] = {1, 1, 1, 1};
  memcpy(r_game.factor, factor ? factor : ones, sizeof(r_game.factor));
  r_game.mask = mask;
  r_game.state = state;
  ID3D11BlendState* const layer = LayerBlend(ctx, state);
  g_hudMisfit = !layer;  // only a draw with it matters: the game may set it for what comes after the HUD
  return layer ? layer : state;
}

void HudLayerMisfit(ID3D11DeviceContext* ctx) { Misfit(ctx, "a draw that is not laid over"); }

void HudLayerTouched(ID3D11DeviceContext* ctx, ID3D11Resource* res) {
  if (res == r_target) Misfit(ctx, "the target copied on the way");
}

void HudLayerCleared(ID3D11DeviceContext* ctx, ID3D11RenderTargetView* rtv) {
  if (!rtv || TargetOf(rtv) == r_target) EndRun(ctx, false);
}

ID3D11RenderTargetView* HudLayerStandsFor(ID3D11RenderTargetView* bound) {
  return g_hudOnce && bound == r_rtv ? r_real : bound;
}

bool HudLayerSlot(int slot, ID3D11RenderTargetView* bound, ID3D11RenderTargetView** into, ID3D11ShaderResourceView** hud) {
  *into = HudLayerStandsFor(bound);
  *hud = nullptr;
  if (!g_hudRun || !*into || TargetOf(*into) != r_target) return true;
  SlotSeen& s = r_slots[slot];
  if (s.run != r_run) s = {r_run, 0, s.draws};
  ++s.draws;
  if (g_hudLayerOpen && r_inLayer) *hud = r_srv;
  return g_hudOnce || g_hudLayerOpen;
}

void HudLayerSlotsDrawn(ID3D11DeviceContext* ctx) {
  if (!g_hudOnce && !g_hudLayerOpen) return;
  bool any = false;
  for (const SlotSeen& s : r_slots) {
    const bool now = s.run == r_run;
    if (now ? s.draws < s.expected : s.run && r_run - s.run <= kStillThere) return;  // one more is to come
    any = any || now;
  }
  if (!any) return;
  if (g_hudOnce) LayOver(ctx);
  g_hudLayerOpen = false;
}

void HudLayerDrop(ID3D11DeviceContext* ctx) {
  EndRun(ctx, false);
  LetGoOfTarget();
  DropLayer();
  r_needed = kProve;
  std::fill_n(r_slots, kHudLayerSlots, SlotSeen{});
}

void HudLayerForget() {
  g_hudRun = g_hudLayerOpen = g_hudOnce = g_hudMisfit = false;
  DropLayer();
  LetGoOfTarget();
  Rel(r_overVs);
  Rel(r_overPs);
  Rel(r_overBlend);
  Rel(r_overDepth);
  Rel(r_overRs);
  r_game = {};
  r_failedAt = 0;
  r_fine = 0;
  r_needed = kProve;
  std::fill_n(r_slots, kHudLayerSlots, SlotSeen{});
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

void HudLayerLost(ID3D11DeviceContext* ctx) {
  g_hudRun = g_hudLayerOpen = g_hudOnce = g_hudMisfit = g_hudStood = false;
  r_never = true;
  if (!r_real) return;
  g_overlayBusy = true;
  __try {
    ctx->OMSetRenderTargets(1, &r_real, nullptr);
    ctx->OMSetBlendState(r_game.state, r_game.factor, r_game.mask);
  } __except (EXCEPTION_EXECUTE_HANDLER) {
  }
  r_real = nullptr;  // not let go: what it points at is in doubt
  g_overlayBusy = false;
}

void HudLayerLogStats(bool log) {
  if (log && r_draws)
    Log("  overlay: behind the game's HUD: %llu of its draws made again in %llu frames", r_draws, r_runs);
  if (log && r_onceCounted) Log("  overlay: behind the game's HUD: %llu frames with its draws made once", r_onceCounted);
  r_draws = r_runs = r_onceCounted = 0;
}

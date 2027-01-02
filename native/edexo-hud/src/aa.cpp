// edexo_hud.dll's antialiasing: see aa.h.
#ifndef NOMINMAX
#define NOMINMAX
#endif
#include "aa.h"

#include <windows.h>
#include <d3d11_1.h>
#include <psapi.h>

#include <algorithm>
#include <cstdint>
#include <cstring>

#include "aa_ps.h"  // kAaPs (fxc, build.mjs)
#include "aa_vs.h"  // kAaVs
#include "hooks.h"
#include "log.h"
#include "overlay.h"  // g_overlayBusy: our own calls pass the hooks untouched
#include "readback.h"

volatile bool g_aaLive = false;

namespace {

volatile bool g_wanted = false;  // the setting; the render thread follows it (g_aaLive stays until it has)

// How much it smooths. Two things: how much it holds on to the frames before (light follows at once and leaves more
// crawling), and how wide each pixel looks (light: a part of it, crisp, thin wires can still break up; strong: into the
// ones around it, soft and steady). The first shows only in what moves or shimmers: standing still every strength ends
// up at the same mean, so the second is what tells them apart. The names of its numbers are the shader's.
struct Strength {
  const char* name;
  float least, moving, near_, lines, slow, sharp;
  float soft, spread;  // spread: how far aside the frames are drawn, 1: over the whole pixel
};
constexpr Strength kStrengths[] = {
    {"light", 0.12f, 0.4f, 1.0f, 2, 1, 0, 0, 0.5f},
    {"normal", 0.06f, 0.2f, 1.25f, 2, 0, 0.25f, 0.35f, 1},
    {"strong", 0.03f, 0.1f, 1.5f, 3, 0, 0.3f, 0.65f, 1},
};
constexpr LONG kNormal = 1;
volatile LONG g_strength = kNormal;

constexpr int kSlotRSSetViewports = 44;
using SetViewports_t = void(STDMETHODCALLTYPE*)(ID3D11DeviceContext*, UINT, const D3D11_VIEWPORT*);

// The camera in the game's per-frame constants (vertex shader b1): rows 269 to 274. Two are kept of a frame: the solid
// things' and the sky's.
constexpr UINT kCameraRow = 269, kCameraRows = 6, kCameras = 2;
constexpr UINT kMinWidth = 640;   // a reflection is 256 wide
constexpr UINT kMinDraws = 16;    // a map draws 2 to 11 times into the four targets, a cockpit 65 and more
constexpr UINT kPhases = 16;      // after so many frames the shifts begin again
constexpr ULONGLONG kOldMs = 500;     // a smoothed picture from before a pause is not used
constexpr ULONGLONG kStuckMs = 250;   // a scene the copy never came for
constexpr int kMaxMissed = 4;         // so many frames in a row not smoothed: no shifting for a while (it would only shake)
constexpr ULONGLONG kPauseMs = 5000, kLongestPauseMs = 640000;  // twice as long each time
constexpr UINT kSlotConsts = 13;      // its constants' slot: one the game leaves empty
constexpr float kLeanSlope = 1;       // how much nearer what is drawn after it comes: what a face's depth changes over a
constexpr INT kLeanSteps = 4;         // pixel (the shift is half a one at most, each way), and a few of a float's steps
constexpr UINT kLeanMost = 64;
constexpr LONG kMaxFaults = 3;

template <typename T>
void Rel(T*& p) {
  if (p) p->Release();
  p = nullptr;
}

// ---- the frame at hand (the render thread's) ------------------------------------------------------------------------
struct Scene {
  bool open = false;  // its draws are coming; the copy has not been
  ID3D11Resource* colour = nullptr;  // addresses to compare with, not kept alive
  ID3D11Resource* depth = nullptr;
  UINT w = 0, h = 0;
  UINT draws = 0;
  bool shifted = false;  // this frame is drawn aside
  bool camera = false;   // and its camera is copied
  bool sky = false;      // and the sky's
  float x = 0, y = 0;    // by how much, in pixels
  ULONGLONG at = 0;
};
Scene r_scene;
UINT r_lastDraws = 0;  // of the scene before: decides whether this one is worth it before its first draw
UINT r_phase = 0;
UINT64 r_biggest = 0;  // a smaller scene is not the picture on the screen
int r_missed = 0;
ULONGLONG r_restsUntil = 0, r_pauseMs = kPauseMs, r_smoothedAt = 0;

bool r_inScene = false, r_inFour = false, r_past = false;  // what is bound now: the scene, all four of it, bloom's first
D3D11_VIEWPORT r_view{};     // the game's
bool r_viewWhole = false;    // over all of the scene
UINT r_views = 0;
bool r_aside = false;        // what Direct3D has now is ours

/*
  What the game draws after the smoothing (the HUD, and a second layer on what is there already: a plant's glow, glass) is
  not moved aside, but the depth it is held against is that of the moved frame. A second layer would be cut away on every
  face that leans the wrong way, other ones each frame. So such a draw comes a little nearer, by the slope of its face: the
  game's rasterizer state with a bias added. Each of the game's with ours; both kept alive.
*/
struct Lean {
  ID3D11RasterizerState* game = nullptr;  // null: Direct3D's default
  ID3D11RasterizerState* ours = nullptr;  // null: could not be made
};
Lean r_leans[kLeanMost];
UINT r_leanCount = 0;
const Lean* r_leaning = nullptr;  // ours of this one is set on the context, as far as is known
bool r_moved = false;             // the scene's depth is a moved frame's that is done
bool r_onDepth = false;           // and it is bound

uint64_t r_frames = 0, r_unfit = 0;
LONG r_faults = 0;

// ---- what is made on the device --------------------------------------------------------------------------------------
struct Target {
  ID3D11Texture2D* tex = nullptr;
  ID3D11RenderTargetView* rtv = nullptr;
  ID3D11ShaderResourceView* srv = nullptr;
};
void Drop(Target& t) {
  Rel(t.srv);
  Rel(t.rtv);
  Rel(t.tex);
}
struct Camera {
  ID3D11Buffer* buf = nullptr;
  ID3D11ShaderResourceView* srv = nullptr;
};
ID3D11VertexShader* r_vs = nullptr;
ID3D11PixelShader* r_ps = nullptr;
ID3D11Buffer* r_cb = nullptr;
ID3D11SamplerState* r_linear = nullptr;
ID3D11RasterizerState* r_rs = nullptr;
ID3D11BlendState* r_bs = nullptr;
ID3D11DepthStencilState* r_dss = nullptr;
bool r_tried = false, r_made = false;
Camera r_cam[2];
Target r_smooth[2], r_swing[2], r_out;
int r_now = 0;  // which of the two is this frame's
bool r_hasPast = false;
UINT r_w = 0, r_h = 0;
ULONGLONG r_noMemoryAt = 0;
// Views of the game's scene, for the textures they were made of (kept alive by them until another scene comes).
ID3D11Resource *r_colourOf = nullptr, *r_depthOf = nullptr;
ID3D11ShaderResourceView *r_colourSrv = nullptr, *r_depthSrv = nullptr, *r_marksSrv = nullptr;

struct Consts {
  float size[2];
  float shift[2];
  UINT fresh;
  float least, moving, near_, lines, slow, sharp;
  float soft;
};
static_assert(sizeof(Consts) % 16 == 0);

// How long the pass takes on the GPU, now and then, for the log.
struct Clock {
  ID3D11Query *frame = nullptr, *from = nullptr, *to = nullptr;
  bool asked = false, none = false;
  double sum = 0;
  UINT n = 0;
};
Clock r_clock;

void DropPictures() {
  for (Target* t : {&r_smooth[0], &r_smooth[1], &r_swing[0], &r_swing[1], &r_out}) Drop(*t);
  r_w = r_h = 0;
  r_hasPast = false;
}

void DropViews() {
  Rel(r_colourSrv);
  Rel(r_depthSrv);
  Rel(r_marksSrv);
  r_colourOf = r_depthOf = nullptr;
}

void DropAll() {
  DropPictures();
  DropViews();
  for (Camera& cam : r_cam) {
    Rel(cam.srv);
    Rel(cam.buf);
  }
  Rel(r_vs);
  Rel(r_ps);
  Rel(r_cb);
  Rel(r_linear);
  Rel(r_rs);
  Rel(r_bs);
  Rel(r_dss);
  for (UINT i = 0; i < r_leanCount; ++i) {
    Rel(r_leans[i].game);
    Rel(r_leans[i].ours);
  }
  r_leanCount = 0;
  r_leaning = nullptr;
  Rel(r_clock.frame);
  Rel(r_clock.from);
  Rel(r_clock.to);
  r_clock.asked = r_clock.none = false;  // what it measured stays for the log
  r_tried = r_made = false;
}

bool Make(ID3D11Device* dev) {
  if (r_tried) return r_made;
  r_tried = true;
  D3D11_BUFFER_DESC cb{};
  cb.ByteWidth = sizeof(Consts);
  cb.BindFlags = D3D11_BIND_CONSTANT_BUFFER;
  D3D11_SAMPLER_DESC sd{};
  sd.Filter = D3D11_FILTER_MIN_MAG_LINEAR_MIP_POINT;
  sd.AddressU = sd.AddressV = sd.AddressW = D3D11_TEXTURE_ADDRESS_CLAMP;
  D3D11_RASTERIZER_DESC rd{};
  rd.FillMode = D3D11_FILL_SOLID;
  rd.CullMode = D3D11_CULL_NONE;
  rd.DepthClipEnable = TRUE;
  D3D11_BLEND_DESC bd{};
  bd.RenderTarget[0].RenderTargetWriteMask = D3D11_COLOR_WRITE_ENABLE_ALL;
  D3D11_DEPTH_STENCIL_DESC dd{};
  dd.DepthWriteMask = D3D11_DEPTH_WRITE_MASK_ZERO;
  dd.DepthFunc = D3D11_COMPARISON_ALWAYS;
  r_made = SUCCEEDED(dev->CreateVertexShader(kAaVs, sizeof(kAaVs), nullptr, &r_vs)) &&
           SUCCEEDED(dev->CreatePixelShader(kAaPs, sizeof(kAaPs), nullptr, &r_ps)) &&
           SUCCEEDED(dev->CreateBuffer(&cb, nullptr, &r_cb)) && SUCCEEDED(dev->CreateSamplerState(&sd, &r_linear)) &&
           SUCCEEDED(dev->CreateRasterizerState(&rd, &r_rs)) && SUCCEEDED(dev->CreateBlendState(&bd, &r_bs)) &&
           SUCCEEDED(dev->CreateDepthStencilState(&dd, &r_dss));
  D3D11_BUFFER_DESC cam{};
  cam.ByteWidth = kCameras * kCameraRows * 16;
  cam.BindFlags = D3D11_BIND_SHADER_RESOURCE;
  D3D11_SHADER_RESOURCE_VIEW_DESC v{};
  v.Format = DXGI_FORMAT_R32G32B32A32_FLOAT;
  v.ViewDimension = D3D11_SRV_DIMENSION_BUFFER;
  v.Buffer.NumElements = kCameras * kCameraRows;
  for (Camera& one : r_cam)
    r_made = r_made && SUCCEEDED(dev->CreateBuffer(&cam, nullptr, &one.buf)) &&
             SUCCEEDED(dev->CreateShaderResourceView(one.buf, &v, &one.srv));
  if (!r_made) Log("antialiasing: its shaders or states could not be made; it does nothing");
  return r_made;
}

bool MakeTarget(ID3D11Device* dev, DXGI_FORMAT format, Target& t) {
  D3D11_TEXTURE2D_DESC d{};
  d.Width = r_scene.w;
  d.Height = r_scene.h;
  d.MipLevels = d.ArraySize = 1;
  d.Format = format;
  d.SampleDesc.Count = 1;
  d.BindFlags = D3D11_BIND_RENDER_TARGET | D3D11_BIND_SHADER_RESOURCE;
  return SUCCEEDED(dev->CreateTexture2D(&d, nullptr, &t.tex)) &&
         SUCCEEDED(dev->CreateRenderTargetView(t.tex, nullptr, &t.rtv)) &&
         SUCCEEDED(dev->CreateShaderResourceView(t.tex, nullptr, &t.srv));
}

bool Pictures(ID3D11Device* dev) {
  if (r_w == r_scene.w && r_h == r_scene.h) return true;
  if (r_noMemoryAt && GetTickCount64() - r_noMemoryAt < 10000) return false;
  DropPictures();
  bool ok = MakeTarget(dev, DXGI_FORMAT_R11G11B10_FLOAT, r_out);
  for (int i = 0; i < 2; ++i)
    ok = ok && MakeTarget(dev, DXGI_FORMAT_R16G16B16A16_FLOAT, r_smooth[i]) &&
         MakeTarget(dev, DXGI_FORMAT_R16G16B16A16_FLOAT, r_swing[i]);
  r_noMemoryAt = ok ? 0 : GetTickCount64();
  if (!ok) {
    DropPictures();
    Log("antialiasing: no memory for its pictures (%ux%u); tried again in 10 s", r_scene.w, r_scene.h);
    return false;
  }
  r_w = r_scene.w;
  r_h = r_scene.h;
  Log("antialiasing: smoothing the scene at %ux%u", r_w, r_h);
  return true;
}

bool Views(ID3D11Device* dev) {
  if (r_colourOf == r_scene.colour && r_depthOf == r_scene.depth && r_marksSrv) return true;
  DropViews();
  D3D11_SHADER_RESOURCE_VIEW_DESC v{};
  v.ViewDimension = D3D11_SRV_DIMENSION_TEXTURE2D;
  v.Texture2D.MipLevels = 1;
  v.Format = DXGI_FORMAT_R11G11B10_FLOAT;
  bool ok = SUCCEEDED(dev->CreateShaderResourceView(r_scene.colour, &v, &r_colourSrv));
  v.Format = DXGI_FORMAT_R32_FLOAT_X8X24_TYPELESS;
  ok = ok && SUCCEEDED(dev->CreateShaderResourceView(r_scene.depth, &v, &r_depthSrv));
  v.Format = DXGI_FORMAT_X32_TYPELESS_G8X24_UINT;
  ok = ok && SUCCEEDED(dev->CreateShaderResourceView(r_scene.depth, &v, &r_marksSrv));
  if (!ok) {
    DropViews();
    return false;
  }
  r_colourOf = r_scene.colour;
  r_depthOf = r_scene.depth;
  return true;
}

// ---- the game's state, as it had it -----------------------------------------------------------------------------------
constexpr UINT kSrvs = 7;
constexpr UINT kTargets = D3D11_SIMULTANEOUS_RENDER_TARGET_COUNT;
struct Kept {
  ID3D11InputLayout* il = nullptr;
  D3D11_PRIMITIVE_TOPOLOGY topology = D3D11_PRIMITIVE_TOPOLOGY_UNDEFINED;
  ID3D11VertexShader* vs = nullptr;
  ID3D11HullShader* hs = nullptr;
  ID3D11DomainShader* ds = nullptr;
  ID3D11GeometryShader* gs = nullptr;
  ID3D11PixelShader* ps = nullptr;
  ID3D11ShaderResourceView *vsSrv[kSrvs] = {}, *psSrv[kSrvs] = {};
  ID3D11Buffer *vsCb = nullptr, *psCb = nullptr;
  ID3D11SamplerState* sampler = nullptr;
  ID3D11RasterizerState* rs = nullptr;
  UINT views = D3D11_VIEWPORT_AND_SCISSORRECT_OBJECT_COUNT_PER_PIPELINE;
  D3D11_VIEWPORT view[D3D11_VIEWPORT_AND_SCISSORRECT_OBJECT_COUNT_PER_PIPELINE] = {};
  ID3D11RenderTargetView* rtv[kTargets] = {};
  ID3D11DepthStencilView* dsv = nullptr;
  ID3D11UnorderedAccessView* uav[kTargets] = {};
  ID3D11BlendState* bs = nullptr;
  float factor[4] = {};
  UINT mask = 0;
  ID3D11DepthStencilState* dss = nullptr;
  UINT ref = 0;
  ID3D11Predicate* only = nullptr;  // draw only if ...
  BOOL onlyIf = FALSE;
  bool full = false;  // the game's state is in here, not on the context
};
Kept r_kept;

void Keep(ID3D11DeviceContext* c, Kept& k) {
  c->IAGetInputLayout(&k.il);
  c->IAGetPrimitiveTopology(&k.topology);
  c->VSGetShader(&k.vs, nullptr, nullptr);
  c->HSGetShader(&k.hs, nullptr, nullptr);
  c->DSGetShader(&k.ds, nullptr, nullptr);
  c->GSGetShader(&k.gs, nullptr, nullptr);
  c->PSGetShader(&k.ps, nullptr, nullptr);
  c->VSGetShaderResources(0, kSrvs, k.vsSrv);
  c->PSGetShaderResources(0, kSrvs, k.psSrv);
  c->VSGetConstantBuffers(kSlotConsts, 1, &k.vsCb);
  c->PSGetConstantBuffers(kSlotConsts, 1, &k.psCb);
  c->PSGetSamplers(0, 1, &k.sampler);
  c->RSGetState(&k.rs);
  c->RSGetViewports(&k.views, k.view);
  c->OMGetRenderTargetsAndUnorderedAccessViews(kTargets, k.rtv, &k.dsv, 0, kTargets, k.uav);
  c->OMGetBlendState(&k.bs, k.factor, &k.mask);
  c->OMGetDepthStencilState(&k.dss, &k.ref);
  c->GetPredication(&k.only, &k.onlyIf);
  k.full = true;
}

void PutBack(ID3D11DeviceContext* c, Kept& k) {
  k.full = false;
  UINT first = kTargets;
  for (UINT i = kTargets; i-- > 0;)
    if (k.uav[i]) first = i;
  if (first == kTargets) {
    c->OMSetRenderTargets(kTargets, k.rtv, k.dsv);
  } else {
    UINT counts[kTargets];
    std::fill(counts, counts + kTargets, ~0u);  // their counters stay as they are
    c->OMSetRenderTargetsAndUnorderedAccessViews(first, k.rtv, k.dsv, first, kTargets - first, k.uav + first, counts);
  }
  c->OMSetBlendState(k.bs, k.factor, k.mask);
  c->OMSetDepthStencilState(k.dss, k.ref);
  c->RSSetState(k.rs);
  c->RSSetViewports(k.views, k.view);
  c->PSSetSamplers(0, 1, &k.sampler);
  c->SetPredication(k.only, k.onlyIf);
  c->VSSetConstantBuffers(kSlotConsts, 1, &k.vsCb);
  c->PSSetConstantBuffers(kSlotConsts, 1, &k.psCb);
  c->VSSetShaderResources(0, kSrvs, k.vsSrv);
  c->PSSetShaderResources(0, kSrvs, k.psSrv);
  c->VSSetShader(k.vs, nullptr, 0);
  c->HSSetShader(k.hs, nullptr, 0);
  c->DSSetShader(k.ds, nullptr, 0);
  c->GSSetShader(k.gs, nullptr, 0);
  c->PSSetShader(k.ps, nullptr, 0);
  c->IASetPrimitiveTopology(k.topology);
  c->IASetInputLayout(k.il);
  Rel(k.il);
  Rel(k.vs);
  Rel(k.hs);
  Rel(k.ds);
  Rel(k.gs);
  Rel(k.ps);
  for (UINT i = 0; i < kSrvs; ++i) {
    Rel(k.vsSrv[i]);
    Rel(k.psSrv[i]);
  }
  Rel(k.vsCb);
  Rel(k.psCb);
  Rel(k.sampler);
  Rel(k.rs);
  for (UINT i = 0; i < kTargets; ++i) {
    Rel(k.rtv[i]);
    Rel(k.uav[i]);
  }
  Rel(k.dsv);
  Rel(k.bs);
  Rel(k.dss);
  Rel(k.only);
}

// ---- the work ---------------------------------------------------------------------------------------------------------
// The i-th point (from 1) of an even spread between 0 and 1 (Halton's sequence).
float Spread(UINT i, UINT base) {
  float part = 1.0f, sum = 0.0f;
  for (; i; i /= base) {
    part /= static_cast<float>(base);
    sum += part * static_cast<float>(i % base);
  }
  return sum;
}

void SetView(ID3D11DeviceContext* c, bool aside) {
  D3D11_VIEWPORT v = r_view;
  if (aside) {
    v.TopLeftX += r_scene.x;
    v.TopLeftY += r_scene.y;
  }
  Orig<SetViewports_t>(c, kSlotRSSetViewports)(c, 1, &v);
  r_aside = aside;
}

// The game's rasterizer state with what it takes to fit on the moved frame's depth (nearer is larger there).
const Lean* LeanFor(ID3D11DeviceContext* c, ID3D11RasterizerState* game) {
  for (UINT i = 0; i < r_leanCount; ++i)
    if (r_leans[i].game == game) return &r_leans[i];
  if (r_leanCount == kLeanMost) return nullptr;
  Lean& l = r_leans[r_leanCount++];
  l.game = game;
  D3D11_RASTERIZER_DESC d{};
  if (game) {
    game->AddRef();
    game->GetDesc(&d);
  } else {
    d.FillMode = D3D11_FILL_SOLID;
    d.CullMode = D3D11_CULL_BACK;
    d.DepthClipEnable = TRUE;
  }
  d.DepthBias += kLeanSteps;
  d.SlopeScaledDepthBias += kLeanSlope;
  ID3D11Device* dev = nullptr;
  c->GetDevice(&dev);
  if (dev) dev->CreateRasterizerState(&d, &l.ours);
  Rel(dev);
  return &l;
}

// The game may have set another state since ours, or cleared all: then ours is not there any more.
void LeanOn(ID3D11DeviceContext* c) {
  ID3D11RasterizerState* now = nullptr;
  c->RSGetState(&now);
  if (!r_leaning || now != r_leaning->ours) {
    r_leaning = LeanFor(c, now);
    if (r_leaning && !r_leaning->ours) r_leaning = nullptr;
    if (r_leaning) c->RSSetState(r_leaning->ours);
  }
  Rel(now);
}

void LeanOff(ID3D11DeviceContext* c) {
  ID3D11RasterizerState* now = nullptr;
  c->RSGetState(&now);
  if (now == r_leaning->ours) c->RSSetState(r_leaning->game);
  Rel(now);
  r_leaning = nullptr;
}

bool ClockStart(ID3D11DeviceContext* c, ID3D11Device* dev) {
  Clock& k = r_clock;
  if (k.none) return false;
  if (!k.frame) {
    D3D11_QUERY_DESC q{D3D11_QUERY_TIMESTAMP_DISJOINT, 0};
    k.none = FAILED(dev->CreateQuery(&q, &k.frame));
    q.Query = D3D11_QUERY_TIMESTAMP;
    k.none = k.none || FAILED(dev->CreateQuery(&q, &k.from)) || FAILED(dev->CreateQuery(&q, &k.to));
    if (k.none) return false;
  }
  if (k.asked) {
    D3D11_QUERY_DATA_TIMESTAMP_DISJOINT d{};
    UINT64 a = 0, b = 0;
    if (c->GetData(k.frame, &d, sizeof(d), D3D11_ASYNC_GETDATA_DONOTFLUSH) != S_OK ||
        c->GetData(k.from, &a, sizeof(a), D3D11_ASYNC_GETDATA_DONOTFLUSH) != S_OK ||
        c->GetData(k.to, &b, sizeof(b), D3D11_ASYNC_GETDATA_DONOTFLUSH) != S_OK)
      return false;
    k.asked = false;
    if (!d.Disjoint && d.Frequency && b > a) {
      k.sum += static_cast<double>(b - a) * 1000.0 / static_cast<double>(d.Frequency);
      ++k.n;
    }
  }
  if (r_frames & 31) return false;
  c->Begin(k.frame);
  c->End(k.from);
  return true;
}

void ClockStop(ID3D11DeviceContext* c) {
  c->End(r_clock.to);
  c->End(r_clock.frame);
  r_clock.asked = true;
}

// The scene is complete: this frame's sample goes into the smoothed picture, and that into the game's scene.
void Smooth(ID3D11DeviceContext* c, ID3D11Device* dev) {
  const ULONGLONG now = GetTickCount64();
  const bool fresh = !r_hasPast || now - r_smoothedAt > kOldMs;
  Target &to = r_smooth[r_now], &from = r_smooth[r_now ^ 1];
  Keep(c, r_kept);
  c->SetPredication(nullptr, FALSE);
  const bool timed = ClockStart(c, dev);
  const Strength& s = kStrengths[g_strength];
  const Consts consts{{static_cast<float>(r_w), static_cast<float>(r_h)}, {r_scene.x, r_scene.y}, fresh,
                      s.least, s.moving, s.near_, s.lines, s.slow, s.sharp, s.soft};
  c->UpdateSubresource(r_cb, 0, nullptr, &consts, 0, 0);
  ID3D11RenderTargetView* const targets[3] = {to.rtv, r_swing[r_now].rtv, r_out.rtv};
  ID3D11ShaderResourceView* const reads[kSrvs] = {r_colourSrv, r_depthSrv, r_marksSrv, from.srv, r_swing[r_now ^ 1].srv,
                                                  r_cam[r_now].srv, r_cam[r_now ^ 1].srv};
  c->OMSetRenderTargets(3, targets, nullptr);  // first: the scene and its depth are bound as targets until then
  const float zero[4] = {};
  c->OMSetBlendState(r_bs, zero, 0xFFFFFFFF);
  c->OMSetDepthStencilState(r_dss, 0);
  const D3D11_VIEWPORT whole{0, 0, static_cast<float>(r_w), static_cast<float>(r_h), 0, 1};
  c->RSSetViewports(1, &whole);
  c->RSSetState(r_rs);
  c->IASetInputLayout(nullptr);
  c->IASetPrimitiveTopology(D3D11_PRIMITIVE_TOPOLOGY_TRIANGLELIST);
  c->VSSetShader(r_vs, nullptr, 0);
  c->HSSetShader(nullptr, nullptr, 0);
  c->DSSetShader(nullptr, nullptr, 0);
  c->GSSetShader(nullptr, nullptr, 0);
  c->PSSetShader(r_ps, nullptr, 0);
  c->VSSetConstantBuffers(kSlotConsts, 1, &r_cb);
  c->PSSetConstantBuffers(kSlotConsts, 1, &r_cb);
  c->VSSetShaderResources(0, kSrvs, reads);
  c->PSSetShaderResources(0, kSrvs, reads);
  c->PSSetSamplers(0, 1, &r_linear);
  c->Draw(3, 0);
  ID3D11ShaderResourceView* const none[kSrvs] = {};
  c->VSSetShaderResources(0, kSrvs, none);
  c->PSSetShaderResources(0, kSrvs, none);
  c->OMSetRenderTargets(0, nullptr, nullptr);
  c->CopySubresourceRegion(r_scene.colour, 0, 0, 0, 0, r_out.tex, 0, nullptr);
  if (timed) ClockStop(c);
  PutBack(c, r_kept);
  r_hasPast = true;
  r_smoothedAt = now;
  r_now ^= 1;
  ++r_frames;
}

void PutAway(ID3D11DeviceContext* c) {
  if (r_aside) SetView(c, false);
  if (r_leaning) LeanOff(c);
  DropAll();
  r_scene = {};
  r_inScene = r_inFour = r_past = r_viewWhole = r_moved = r_onDepth = false;
  r_views = 0;  // the game's viewport is not followed while it is off: known again once it sets one
  g_aaLive = false;
  MemoryBarrier();
  if (g_wanted) g_aaLive = true;  // switched on again just now
}

// A frame drawn aside that was not smoothed. Several in a row: the shifting rests, or the picture would only shake.
void Missed(const char* why) {
  r_hasPast = false;
  ++r_unfit;
  if (++r_missed < kMaxMissed) return;
  r_missed = 0;
  r_restsUntil = GetTickCount64() + r_pauseMs;
  Log("antialiasing: %s, %d frames in a row; off for %llu s", why, kMaxMissed, r_pauseMs / 1000);
  r_pauseMs = std::min(r_pauseMs * 2, kLongestPauseMs);
}

void End(ID3D11DeviceContext* c) {
  r_scene.open = false;
  r_inScene = r_inFour = r_past = false;
  if (r_aside) SetView(c, false);
  r_lastDraws = r_scene.draws;
  r_moved = r_scene.shifted;
  if (!r_scene.shifted) {
    r_hasPast = false;
    return;
  }
  if (!r_scene.camera) return Missed("the game's camera was not found");
  ID3D11Device* dev = nullptr;
  c->GetDevice(&dev);
  if (!dev) return;
  g_overlayBusy = true;
  const bool can = Pictures(dev) && Views(dev);
  if (can) Smooth(c, dev);
  g_overlayBusy = false;
  dev->Release();
  if (!can) return Missed("its pictures could not be made");
  r_missed = 0;
  r_pauseMs = kPauseMs;
}

// The four targets and the depth of the game's scene: their sizes and formats, as its frames were logged.
bool IsScene(UINT n, ID3D11RenderTargetView* const* rtv, ID3D11DepthStencilView* dsv, D3D11_TEXTURE2D_DESC* size,
             ID3D11Resource** colour, ID3D11Resource** depth) {
  if (n < 4 || !rtv || !dsv || !rtv[0] || !rtv[1] || !rtv[2] || !rtv[3]) return false;
  D3D11_RENDER_TARGET_VIEW_DESC first{}, fourth{};
  rtv[0]->GetDesc(&first);
  rtv[3]->GetDesc(&fourth);
  if (first.Format != DXGI_FORMAT_R10G10B10A2_UNORM || fourth.Format != DXGI_FORMAT_R11G11B10_FLOAT ||
      fourth.ViewDimension != D3D11_RTV_DIMENSION_TEXTURE2D || fourth.Texture2D.MipSlice)
    return false;
  rtv[3]->GetResource(colour);
  dsv->GetResource(depth);
  (*colour)->Release();  // the views keep them; only the addresses are used
  (*depth)->Release();
  D3D11_TEXTURE2D_DESC d{};
  static_cast<ID3D11Texture2D*>(*colour)->GetDesc(size);
  static_cast<ID3D11Texture2D*>(*depth)->GetDesc(&d);
  return size->Width >= kMinWidth && size->SampleDesc.Count == 1 && size->ArraySize == 1 && size->Format == DXGI_FORMAT_R11G11B10_FLOAT &&
         (size->BindFlags & D3D11_BIND_SHADER_RESOURCE) && d.Format == DXGI_FORMAT_R32G8X24_TYPELESS &&
         (d.BindFlags & D3D11_BIND_SHADER_RESOURCE) && d.Width == size->Width && d.Height == size->Height;
}

void Open(const D3D11_TEXTURE2D_DESC& size, ID3D11Resource* colour, ID3D11Resource* depth) {
  const ULONGLONG now = GetTickCount64();
  if (r_scene.open && r_scene.shifted) Missed("the scene's end was not found");
  if (r_scene.open) r_lastDraws = r_scene.draws;
  const bool same = r_scene.w == size.Width && r_scene.h == size.Height;
  r_moved = false;
  r_scene = {};
  r_scene.open = true;
  r_scene.colour = colour;
  r_scene.depth = depth;
  r_scene.w = size.Width;
  r_scene.h = size.Height;
  r_scene.at = now;
  r_scene.shifted = g_wanted && same && r_lastDraws >= kMinDraws && now > r_restsUntil && (r_made || !r_tried);
  if (r_scene.shifted) {
    r_phase = r_phase % kPhases + 1;
    const float spread = kStrengths[g_strength].spread;
    r_scene.x = (Spread(r_phase, 2) - 0.5f) * spread;
    r_scene.y = (Spread(r_phase, 3) - 0.5f) * spread;
  }
}

void Whole() {
  r_viewWhole = r_views == 1 && r_view.TopLeftX == 0 && r_view.TopLeftY == 0 &&
                r_view.Width == static_cast<float>(r_scene.w) && r_view.Height == static_cast<float>(r_scene.h);
}

void Targets(UINT n, ID3D11RenderTargetView* const* rtv, ID3D11DepthStencilView* dsv) {
  r_inScene = r_inFour = r_past = r_onDepth = false;
  ID3D11Resource *colour = nullptr, *depth = nullptr;
  D3D11_TEXTURE2D_DESC size{};
  if (IsScene(n, rtv, dsv, &size, &colour, &depth)) {
    const UINT64 area = static_cast<UINT64>(size.Width) * size.Height;
    // The biggest is the one on the screen; a smaller one counts once the bigger has not come for a while.
    if (area >= r_biggest || GetTickCount64() - r_scene.at > 1000) {
      r_biggest = area;
      if (!r_scene.open || r_scene.colour != colour || r_scene.depth != depth || GetTickCount64() - r_scene.at > kStuckMs)
        Open(size, colour, depth);
      r_inScene = r_inFour = r_onDepth = true;
      Whole();
    }
    return;
  }
  if (!r_scene.open && !r_moved) return;
  if (dsv) {
    dsv->GetResource(&depth);
    depth->Release();
    r_onDepth = depth == r_scene.depth;
  }
  if (!r_scene.open) return;
  if (n && rtv && rtv[0]) {
    rtv[0]->GetResource(&colour);
    colour->Release();
  }
  r_inScene = (depth && depth == r_scene.depth) || (colour && colour == r_scene.colour);
  if (r_inScene) {
    Whole();
  } else if (colour) {
    // No copy came (on foot there is no HUD that needs one): bloom's first step, a quarter of the size, ends it too.
    D3D11_RENDER_TARGET_VIEW_DESC v{};
    rtv[0]->GetDesc(&v);
    if (v.Format == DXGI_FORMAT_R11G11B10_FLOAT && v.ViewDimension == D3D11_RTV_DIMENSION_TEXTURE2D) {
      static_cast<ID3D11Texture2D*>(colour)->GetDesc(&size);
      r_past = !dsv && size.Width == r_scene.w / 4 && size.Height == r_scene.h / 4;
    }
  }
}

// The camera of the draw at hand: from the constants its vertex shader reads, on the GPU. The sky's is the solid things'
// until it has its own.
bool CopyCamera(ID3D11DeviceContext* c, bool sky) {
  ID3D11Buffer* b = nullptr;
  UINT first = 0, rows = 0;  // a part of a larger buffer may be bound
  ID3D11DeviceContext1* c1 = nullptr;
  if (SUCCEEDED(c->QueryInterface(__uuidof(ID3D11DeviceContext1), reinterpret_cast<void**>(&c1))) && c1) {
    c1->VSGetConstantBuffers1(1, 1, &b, &first, &rows);
    c1->Release();
  } else {
    c->VSGetConstantBuffers(1, 1, &b);
  }
  if (!b) return false;
  D3D11_BUFFER_DESC d{};
  b->GetDesc(&d);
  const UINT from = (first + kCameraRow) * 16;
  bool ok = d.ByteWidth >= from + kCameraRows * 16;
  if (ok) {
    ID3D11Device* dev = nullptr;
    c->GetDevice(&dev);
    ok = dev && Make(dev);
    Rel(dev);
  }
  if (ok) {
    const D3D11_BOX box{from, 0, 0, from + kCameraRows * 16, 1, 1};
    g_overlayBusy = true;
    if (!sky) c->CopySubresourceRegion(r_cam[r_now].buf, 0, 0, 0, 0, b, 0, &box);
    if (sky || !r_scene.sky) c->CopySubresourceRegion(r_cam[r_now].buf, 0, kCameraRows * 16, 0, 0, b, 0, &box);
    g_overlayBusy = false;
  }
  b->Release();
  return ok;
}

void BeforeDraw(ID3D11DeviceContext* c, bool indexed, bool fullScreen) {
  if (!g_wanted) return PutAway(c);
  if (r_past) return End(c);
  if (r_inFour && indexed) {
    ++r_scene.draws;
    // What is near comes first, and on foot that is the gun in the hands, which may have a lens of its own: a later one is
    // the world's. So the 1st, 2nd, 4th, 8th ... draw's, each in the place of the one before.
    if (r_scene.shifted && (!r_scene.camera || !(r_scene.draws & (r_scene.draws - 1))))
      r_scene.camera = CopyCamera(c, false) || r_scene.camera;
  } else if (r_inScene && !r_inFour && !indexed && !fullScreen && r_scene.shifted && r_scene.camera && !r_scene.sky) {
    r_scene.sky = CopyCamera(c, true);  // the stars: the first thing drawn without indices once all that is solid is there
  }
  const bool aside = r_inScene && r_scene.shifted && r_viewWhole && !fullScreen;
  if (aside != r_aside) SetView(c, aside);
  if (r_moved && r_onDepth && !fullScreen) LeanOn(c);
}

// Whether a loaded DLL exports a name that starts with one of ED-UP's two (as src/server/edupChain.ts tells it).
bool ExportsEdup(HMODULE m) {
  const auto* base = reinterpret_cast<const uint8_t*>(m);
  const auto* dos = reinterpret_cast<const IMAGE_DOS_HEADER*>(base);
  if (dos->e_magic != IMAGE_DOS_SIGNATURE) return false;
  const auto* nt = reinterpret_cast<const IMAGE_NT_HEADERS64*>(base + dos->e_lfanew);
  const DWORD at = nt->OptionalHeader.DataDirectory[IMAGE_DIRECTORY_ENTRY_EXPORT].VirtualAddress;
  if (nt->Signature != IMAGE_NT_SIGNATURE || !at) return false;
  const auto* exports = reinterpret_cast<const IMAGE_EXPORT_DIRECTORY*>(base + at);
  const auto* names = reinterpret_cast<const DWORD*>(base + exports->AddressOfNames);
  for (DWORD i = 0; i < exports->NumberOfNames; ++i) {
    const auto* name = reinterpret_cast<const char*>(base + names[i]);
    if (!strncmp(name, "edvr", 4) || !strncmp(name, "edup", 4)) return true;
  }
  return false;
}

// Another mod in the game that has its own antialiasing: its name, or null. EDAA comes with ReShade, maybe after this one
// is on; ED-UP is the d3d11.dll that loads this one.
bool EdaaThere() { return GetModuleHandleW(L"EDAA.addon64") != nullptr; }
const char* Another() {
  if (EdaaThere()) return "EDAA";
  HMODULE all[1024];
  DWORD bytes = 0;
  if (!K32EnumProcessModules(GetCurrentProcess(), all, sizeof(all), &bytes)) return nullptr;
  const DWORD n = std::min<DWORD>(bytes / sizeof(HMODULE), 1024);
  for (DWORD i = 0; i < n; ++i) {
    wchar_t name[32] = L"";
    if (!K32GetModuleBaseNameW(GetCurrentProcess(), all[i], name, 32) || _wcsicmp(name, L"d3d11.dll")) continue;
    __try {
      if (ExportsEdup(all[i])) return "ED-UP";
    } __except (EXCEPTION_EXECUTE_HANDLER) {
    }
  }
  return nullptr;
}

// The game gets its state back. After three faults it stays off for the session: the next draw puts everything away; a
// fault in that, and it is left as it is.
void Fault(ID3D11DeviceContext* c, const char* where) {
  Log("antialiasing FAULT %s (%ld of %ld)", where, ++r_faults, kMaxFaults);
  __try {
    g_overlayBusy = true;
    if (r_kept.full) PutBack(c, r_kept);
    if (r_aside) SetView(c, false);
    if (r_leaning) LeanOff(c);
  } __except (EXCEPTION_EXECUTE_HANDLER) {
    r_kept = {};
  }
  g_overlayBusy = false;
  r_hasPast = false;
  if (r_faults >= kMaxFaults) g_wanted = false;
  if (r_faults > kMaxFaults) g_aaLive = false;
}

}  // namespace

void AaCheckFile(const std::wstring& dir) {
  static FILETIME seen{};
  if (g_wanted && EdaaThere()) {
    g_wanted = false;
    Log("antialiasing: off: EDAA is in the game and has its own");
  }
  const std::wstring path = dir + L"\\antialiasing.ini";
  WIN32_FILE_ATTRIBUTE_DATA a;
  const bool there = GetFileAttributesExW(path.c_str(), GetFileExInfoStandard, &a) != FALSE;
  if (there && CompareFileTime(&a.ftLastWriteTime, &seen) == 0) return;
  bool on = false;
  LONG strength = kNormal;
  if (there && !ReadIniFile(path, [&](const std::wstring& k, const std::wstring& v) {
        if (k == L"aa") on = v == L"1";
        if (k == L"strength" && (v == L"1" || v == L"2" || v == L"3")) strength = v[0] - L'1';
      }))
    return;  // held by whoever writes it: next time
  seen = there ? a.ftLastWriteTime : FILETIME{};
  if (strength != g_strength) {
    g_strength = strength;
    if (g_wanted && on) Log("antialiasing: %s", kStrengths[strength].name);
  }
  if (r_faults >= kMaxFaults || on == g_wanted) return;
  if (const char* other = on ? Another() : nullptr) {
    Log("antialiasing: %s is in the game and has its own: this one stays off", other);
    return;
  }
  g_wanted = on;
  if (on) g_aaLive = true;  // off: the render thread puts everything away and clears it
  Log("antialiasing: %s%s", on ? "on, " : "off", on ? kStrengths[strength].name : "");
}

void AaTargets(ID3D11DeviceContext* c, UINT n, ID3D11RenderTargetView* const* rtv, ID3D11DepthStencilView* dsv) {
  if (n == D3D11_KEEP_RENDER_TARGETS_AND_DEPTH_STENCIL) return;
  __try {
    Targets(n, rtv, dsv);
    if (r_aside && !r_inScene) SetView(c, false);
    if (r_leaning && !(r_moved && r_onDepth)) LeanOff(c);
  } __except (EXCEPTION_EXECUTE_HANDLER) {
    Fault(c, "at the targets");
  }
}

void AaViewports(UINT n, const D3D11_VIEWPORT* vp) {
  r_aside = false;
  r_views = vp ? n : 0;
  if (r_views) r_view = vp[0];
  Whole();
}

void AaBeforeDraw(ID3D11DeviceContext* c, bool indexed, bool fullScreen) {
  __try {
    BeforeDraw(c, indexed, fullScreen);
  } __except (EXCEPTION_EXECUTE_HANDLER) {
    Fault(c, "before a draw");
  }
}

void AaBeforeCopy(ID3D11DeviceContext* c, ID3D11Resource* src) {
  if (!r_scene.open || src != r_scene.colour) return;
  __try {
    End(c);
  } __except (EXCEPTION_EXECUTE_HANDLER) {
    Fault(c, "at the scene's end");
  }
}

void AaForgetDevice() {
  DropAll();
  r_scene = {};
  r_inScene = r_inFour = r_past = r_viewWhole = r_aside = r_moved = r_onDepth = false;
  r_views = 0;
}

void AaLogStats(bool log) {
  Clock& k = r_clock;
  if (log && (r_frames || r_unfit))
    Log("  antialiasing: %llu frames smoothed so far, %llu without a camera; %.2f ms each on the graphics card", r_frames, r_unfit,
        k.n ? k.sum / k.n : 0.0);
  r_unfit = 0;
  k.sum = 0;
  k.n = 0;
}

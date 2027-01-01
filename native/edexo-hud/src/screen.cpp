#include "screen.h"

#include <dxgi.h>

#include <cmath>

volatile bool g_screenWanted = false;

namespace {

/*
  A frame is told by its scene: this many draws with a depth buffer into targets of the screen's shape (a real one has
  hundreds). The swap chain's buffer alone does not tell: the game leaves it for the pictures of its HUD's elements and
  comes back, several times a frame.
*/
constexpr UINT kSceneDraws = 16;
constexpr double kSameShape = 0.03;

enum class Target { kOther, kScreenShaped, kSwapChain };

volatile bool g_anew = false;  // wanted again: what was bound in between is not known

// The game's render thread only.
const ID3D11RenderTargetView* r_view = nullptr;  // bound since ScreenTargets, so alive; only compared
Target r_target = Target::kOther;
bool r_depth = false;
UINT r_scene = 0;  // such draws since ours went in
UINT r_w = 0, r_h = 0;

void Anew() {
  g_anew = false;
  r_view = nullptr;
  r_target = Target::kOther;
  r_scene = 0;
}

bool OfSwapChain(ID3D11Texture2D* t) {
  IDXGIResource* r = nullptr;
  if (FAILED(t->QueryInterface(__uuidof(IDXGIResource), reinterpret_cast<void**>(&r))) || !r) return false;
  DXGI_USAGE use = 0;
  const bool ok = SUCCEEDED(r->GetUsage(&use)) && (use & DXGI_USAGE_BACK_BUFFER);
  r->Release();
  return ok;
}

Target KindOf(ID3D11RenderTargetView* v) {
  ID3D11Resource* res = nullptr;
  v->GetResource(&res);
  if (!res) return Target::kOther;
  ID3D11Texture2D* t = nullptr;
  Target kind = Target::kOther;
  if (SUCCEEDED(res->QueryInterface(__uuidof(ID3D11Texture2D), reinterpret_cast<void**>(&t))) && t) {
    D3D11_TEXTURE2D_DESC d;
    t->GetDesc(&d);
    if (OfSwapChain(t)) {
      kind = Target::kSwapChain;
      r_w = d.Width;
      r_h = d.Height;
    } else if (r_w && d.Width * 3 >= r_w &&  // drawn smaller and enlarged later: the game goes down to half
               std::fabs(static_cast<double>(d.Width) * r_h / (static_cast<double>(d.Height) * r_w) - 1) < kSameShape) {
      kind = Target::kScreenShaped;
    }
    t->Release();
  }
  res->Release();
  return kind;
}

// Mixed with what is there, as the elements of the game's HUD are; a last pass over the whole picture is not.
bool SeeThrough(ID3D11DeviceContext* ctx) {
  ID3D11BlendState* b = nullptr;
  FLOAT factor[4];
  UINT mask = 0;
  ctx->OMGetBlendState(&b, factor, &mask);
  if (!b) return false;
  D3D11_BLEND_DESC d;
  b->GetDesc(&d);
  b->Release();
  return d.RenderTarget[0].BlendEnable != FALSE;
}

}  // namespace

void ScreenWant(bool on) {
  if (on && !g_screenWanted) g_anew = true;
  g_screenWanted = on;
}

void ScreenTargets(UINT n, ID3D11RenderTargetView* const* rtv, const ID3D11DepthStencilView* dsv) {
  if (n == D3D11_KEEP_RENDER_TARGETS_AND_DEPTH_STENCIL) return;
  if (g_anew) Anew();
  ID3D11RenderTargetView* const first = n && rtv ? rtv[0] : nullptr;
  r_depth = dsv != nullptr;
  if (first == r_view) return;
  r_view = first;
  r_target = first ? KindOf(first) : Target::kOther;
}

bool ScreenNow(ID3D11DeviceContext* ctx, UINT* w, UINT* h) {
  if (g_anew) Anew();
  if (r_target == Target::kScreenShaped && r_depth) ++r_scene;
  if (r_target != Target::kSwapChain || r_scene < kSceneDraws || !SeeThrough(ctx)) return false;
  r_scene = 0;
  *w = r_w;
  *h = r_h;
  return true;
}

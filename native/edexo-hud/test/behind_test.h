// A HUD slot behind the game's own HUD (src/hudlayer.h), included by selftest.cpp inside its namespace, before
// PanelModeTest, which calls it with its packed panel. One frame, as the game draws its cockpit HUD, into a target of the
// game's format: a picture that is no panel, a panel of another surface (the comms window), a light that only adds, the
// panel the slot is placed through (the slot's picture comes right after it), the comms window again, then something into
// another target. The colours wanted are worked out here, layer by layer, and have to come out both ways: with each of the
// game's draws made twice, and with each made once. Then comes what may turn up in the middle of the game's HUD. The same
// frame then goes into a HUD layer of another mod's in front of the DLL, laid over the scene by that mod, as ED-UP does it:
// it has to look the same.
#pragma once

const char kPictureVs[] =  // the game's shader for the HUD's pictures, as far as the DLL can tell (its fingerprint)
    "float4 main(uint id : SV_VertexID) : SV_Position {\n"
    "  float2 p = float2((id << 1) & 2, id & 2);\n"
    "  return float4(p * float2(2, -2) + float2(-1, 1), 0.25, 1);\n"
    "}\n";
const char kLaterVs[] =  // what the game draws next, its HUD done
    "float4 main(uint id : SV_VertexID) : SV_Position {\n"
    "  float2 p = float2((id << 1) & 2, id & 2);\n"
    "  return float4(p * float2(2, -2) + float2(-1, 1), 0.5, 1);\n"
    "}\n";
const char kThroughGs[] =
    "struct P { float4 pos : SV_Position; };\n"
    "[maxvertexcount(3)] void main(triangle P p[3], inout TriangleStream<P> o) {\n"
    "  for (int i = 0; i < 3; ++i) o.Append(p[i]);\n"
    "}\n";
const char kColourPs[] =
    "Texture2D t2 : register(t2);\n"
    "cbuffer k : register(b3) { float4 colour; };\n"
    "float4 main(float4 pos : SV_Position) : SV_Target { return colour; }\n";
const char kFlatPanelPs[] =  // a panel all of one colour: its surface's first texel
    "Texture2D t2 : register(t2);\n"
    "float4 main(float4 pos : SV_Position) : SV_Target { return t2.Load(int3(0, 0, 0)); }\n";

uint64_t FingerprintOf(ID3DBlob* code) {  // FNV-1a 64, as the DLL takes it
  uint64_t fp = 1469598103934665603ull;
  const auto* b = static_cast<const unsigned char*>(code->GetBufferPointer());
  for (SIZE_T i = 0; i < code->GetBufferSize(); ++i) fp = (fp ^ b[i]) * 1099511628211ull;
  return fp;
}

struct Rgba {
  float r = 0, g = 0, b = 0, a = 0;  // colour already multiplied by the alpha
};
Rgba Over(const Rgba& below, const Rgba& top) {
  return {top.r + below.r * (1 - top.a), top.g + below.g * (1 - top.a), top.b + below.b * (1 - top.a), 1};
}

// A pixel of an R11G11B10_FLOAT target.
Rgba Hdr(UINT v) {
  auto part = [](UINT bits, int mantissa) {
    const UINT m = bits & ((1u << mantissa) - 1), e = bits >> mantissa;
    const float f = static_cast<float>(m) / static_cast<float>(1u << mantissa);
    return e ? ldexpf(1 + f, static_cast<int>(e) - 15) : ldexpf(f, -14);
  };
  return {part(v & 0x7FF, 6), part((v >> 11) & 0x7FF, 6), part(v >> 22, 5), 1};
}
// A pixel of an R16G16B16A16_FLOAT target, its alpha as it is.
Rgba Float16(ID3D11Device* dev, ID3D11DeviceContext* ctx, ID3D11Texture2D* tex, UINT x, UINT y) {
  D3D11_TEXTURE2D_DESC d;
  tex->GetDesc(&d);
  d.Width = d.Height = 1;
  d.Usage = D3D11_USAGE_STAGING;
  d.BindFlags = 0;
  d.CPUAccessFlags = D3D11_CPU_ACCESS_READ;
  ID3D11Texture2D* st = nullptr;
  if (FAILED(dev->CreateTexture2D(&d, nullptr, &st))) return {};
  const D3D11_BOX box{x, y, 0, x + 1, y + 1, 1};
  ctx->CopySubresourceRegion(st, 0, 0, 0, 0, tex, 0, &box);
  uint16_t v[4] = {};
  D3D11_MAPPED_SUBRESOURCE m{};
  if (SUCCEEDED(ctx->Map(st, 0, D3D11_MAP_READ, 0, &m))) {
    memcpy(v, m.pData, sizeof(v));
    ctx->Unmap(st, 0);
  }
  st->Release();
  auto part = [](UINT h) {
    const UINT e = (h >> 10) & 31, f = h & 1023;
    const float n = e ? ldexpf(1 + static_cast<float>(f) / 1024, static_cast<int>(e) - 15) : ldexpf(static_cast<float>(f) / 1024, -14);
    return h & 0x8000 ? -n : n;
  };
  return {part(v[0]), part(v[1]), part(v[2]), part(v[3])};
}

// A picture with nothing on it, all clear (a TIFF, the plainest file with an alpha): only its shadow can show.
void WriteClearTiff(const std::wstring& path, uint32_t w, uint32_t h) {
  constexpr uint16_t kShort = 3, kLong = 4;
  constexpr DWORD kBits = 134, kPixels = 144;
  const unsigned char head[10] = {'I', 'I', 42, 0, 8, 0, 0, 0, 10, 0};
  std::vector<unsigned char> b(kPixels + w * h * 4);
  memcpy(b.data(), head, sizeof(head));
  const struct {
    uint16_t tag, type;
    uint32_t count, value;
  } entries[10] = {{256, kLong, 1, w},      {257, kLong, 1, h},  {258, kShort, 4, kBits}, {259, kShort, 1, 1}, {262, kShort, 1, 2},
                   {273, kLong, 1, kPixels}, {277, kShort, 1, 4}, {278, kLong, 1, h},      {279, kLong, 1, w * h * 4}, {338, kShort, 1, 2}};
  static_assert(sizeof(entries) == 120);
  memcpy(b.data() + 10, entries, sizeof(entries));
  for (int i = 0; i < 4; ++i) b[kBits + i * 2] = 8;
  WriteFileBytes(path, b.data(), static_cast<DWORD>(b.size()));
}

bool Same(const Rgba& got, const Rgba& want) {
  return fabsf(got.r - want.r) < 0.02f && fabsf(got.g - want.g) < 0.02f && fabsf(got.b - want.b) < 0.02f;
}

// `pipeName`: for the part with two slots, whose pictures come from EDEXO.
void BehindTest(const PackedPanel& rig, const std::wstring& dir, const wchar_t* pipeName) {
  ID3D11Device* const dev = rig.dev;
  ID3D11DeviceContext* const ctx = rig.ctx;
  ID3DBlob* pvb = Compile(kPictureVs, "vs_5_0");
  ID3DBlob* lvb = Compile(kLaterVs, "vs_5_0");
  ID3DBlob* tgb = Compile(kThroughGs, "gs_5_0");
  ID3DBlob* cpb = Compile(kColourPs, "ps_5_0");
  ID3DBlob* fpb = Compile(kFlatPanelPs, "ps_5_0");
  ID3D11VertexShader *pictureVs = nullptr, *laterVs = nullptr;
  ID3D11GeometryShader* throughGs = nullptr;
  ID3D11PixelShader *colourPs = nullptr, *flatPs = nullptr;
  if (pvb) dev->CreateVertexShader(pvb->GetBufferPointer(), pvb->GetBufferSize(), nullptr, &pictureVs);
  if (lvb) dev->CreateVertexShader(lvb->GetBufferPointer(), lvb->GetBufferSize(), nullptr, &laterVs);
  if (tgb) dev->CreateGeometryShader(tgb->GetBufferPointer(), tgb->GetBufferSize(), nullptr, &throughGs);
  if (cpb) dev->CreatePixelShader(cpb->GetBufferPointer(), cpb->GetBufferSize(), nullptr, &colourPs);
  if (fpb) dev->CreatePixelShader(fpb->GetBufferPointer(), fpb->GetBufferSize(), nullptr, &flatPs);

  auto target = [&](DXGI_FORMAT f, UINT samples, UINT bind, ID3D11Texture2D** tex) {
    D3D11_TEXTURE2D_DESC d{};
    d.Width = d.Height = 256;
    d.MipLevels = d.ArraySize = 1;
    d.Format = f;
    d.SampleDesc.Count = samples;
    d.BindFlags = bind;
    dev->CreateTexture2D(&d, nullptr, tex);
  };
  ID3D11Texture2D *scene = nullptr, *elsewhere = nullptr, *multi = nullptr, *depth = nullptr, *comms = nullptr, *apart = nullptr;
  ID3D11RenderTargetView *sceneRtv = nullptr, *sceneAgain = nullptr, *elsewhereRtv = nullptr, *multiRtv = nullptr, *commsRtv = nullptr, *apartRtv = nullptr;
  ID3D11DepthStencilView* dsv = nullptr;
  target(DXGI_FORMAT_R11G11B10_FLOAT, 1, D3D11_BIND_RENDER_TARGET, &scene);
  target(DXGI_FORMAT_R11G11B10_FLOAT, 1, D3D11_BIND_RENDER_TARGET, &elsewhere);
  target(DXGI_FORMAT_R11G11B10_FLOAT, 4, D3D11_BIND_RENDER_TARGET, &multi);
  target(DXGI_FORMAT_R16G16B16A16_FLOAT, 1, D3D11_BIND_RENDER_TARGET, &apart);  // the other mod's layer
  target(DXGI_FORMAT_D24_UNORM_S8_UINT, 1, D3D11_BIND_DEPTH_STENCIL, &depth);
  if (scene) dev->CreateRenderTargetView(scene, nullptr, &sceneRtv);
  if (scene) dev->CreateRenderTargetView(scene, nullptr, &sceneAgain);
  if (elsewhere) dev->CreateRenderTargetView(elsewhere, nullptr, &elsewhereRtv);
  if (multi) dev->CreateRenderTargetView(multi, nullptr, &multiRtv);
  if (apart) dev->CreateRenderTargetView(apart, nullptr, &apartRtv);
  if (depth) dev->CreateDepthStencilView(depth, nullptr, &dsv);
  ID3D11ShaderResourceView* commsSrv = Texture(dev, 1024, 1534, true, &comms);
  if (comms) {
    D3D11_RENDER_TARGET_VIEW_DESC v{};
    v.Format = DXGI_FORMAT_R8G8B8A8_UNORM;
    v.ViewDimension = D3D11_RTV_DIMENSION_TEXTURE2D;
    dev->CreateRenderTargetView(comms, &v, &commsRtv);
  }

  auto blend = [&](D3D11_BLEND src, D3D11_BLEND dst, UINT8 mask, bool showsBelow = false) {
    D3D11_BLEND_DESC d{};
    auto& t = d.RenderTarget[0];
    t.BlendEnable = TRUE;
    t.SrcBlend = src;
    t.SrcBlendAlpha = showsBelow ? D3D11_BLEND_ZERO : src;
    t.DestBlend = t.DestBlendAlpha = dst;
    t.BlendOp = t.BlendOpAlpha = D3D11_BLEND_OP_ADD;
    t.RenderTargetWriteMask = mask;
    ID3D11BlendState* s = nullptr;
    dev->CreateBlendState(&d, &s);
    return s;
  };
  ID3D11BlendState* over = blend(D3D11_BLEND_ONE, D3D11_BLEND_INV_SRC_ALPHA, 7);  // the game's panels
  ID3D11BlendState* adds = blend(D3D11_BLEND_SRC_ALPHA, D3D11_BLEND_ONE, 15);     // its radar's lines
  // Both in the other mod's layer, whose alpha is how much of the scene still shows below it.
  ID3D11BlendState* overApart = blend(D3D11_BLEND_ONE, D3D11_BLEND_INV_SRC_ALPHA, 15, true);
  ID3D11BlendState* addsApart = blend(D3D11_BLEND_SRC_ALPHA, D3D11_BLEND_ONE, 15, true);
  // Once per pixel by the stencil: a draw made twice as it is would hide the game's own.
  ID3D11DepthStencilState *onceDs = nullptr, *plainDs = nullptr;
  {
    D3D11_DEPTH_STENCIL_DESC d{};
    d.StencilReadMask = d.StencilWriteMask = 0xFF;
    d.DepthFunc = D3D11_COMPARISON_ALWAYS;
    d.FrontFace = d.BackFace = {D3D11_STENCIL_OP_KEEP, D3D11_STENCIL_OP_KEEP, D3D11_STENCIL_OP_INCR_SAT, D3D11_COMPARISON_EQUAL};
    dev->CreateDepthStencilState(&d, &plainDs);
    d.StencilEnable = TRUE;
    dev->CreateDepthStencilState(&d, &onceDs);
  }
  const float light[4] = {0.10f, 0.0f, 0.20f, 0.5f}, picture[4] = {0.0f, 0.15f, 0.15f, 0.3f}, grey[4] = {0.3f, 0.3f, 0.3f, 1};
  ID3D11Buffer* lightCb = MakeBuffer(dev, D3D11_BIND_CONSTANT_BUFFER, light, 16);
  ID3D11Buffer* pictureCb = MakeBuffer(dev, D3D11_BIND_CONSTANT_BUFFER, picture, 16);
  const bool made = pictureVs && laterVs && throughGs && colourPs && flatPs && sceneRtv && sceneAgain && elsewhereRtv && multiRtv && apartRtv && dsv && commsRtv &&
                    over && adds && overApart && addsApart && onceDs && plainDs && lightCb && pictureCb;
  Check(made, "behind: the test's shaders, targets and states");
  if (!made) return;

  const float sceneColour[4] = {0.0f, 0.25f, 0.05f, 1}, commsColour[4] = {128 / 255.f, 128 / 255.f, 128 / 255.f, 128 / 255.f},
              panelColour[4] = {0, 0, 128 / 255.f, 128 / 255.f};
  auto bindQuad = [&](ID3D11ShaderResourceView* surface) {
    const UINT strides[2] = {8, 40}, offs[2] = {0, 0};
    ID3D11Buffer *const vb[2] = {rig.vb0, rig.vb1}, *const cb[2] = {rig.cb0, rig.cb1};
    ctx->IASetInputLayout(rig.il);
    ctx->IASetVertexBuffers(0, 2, vb, strides, offs);
    ctx->IASetIndexBuffer(rig.ib, DXGI_FORMAT_R16_UINT, 0);
    ctx->IASetPrimitiveTopology(D3D11_PRIMITIVE_TOPOLOGY_TRIANGLELIST);
    ctx->VSSetShader(rig.vs, nullptr, 0);
    ctx->VSSetConstantBuffers(0, 2, cb);
    ctx->VSSetShaderResources(33, 1, &rig.t33);
    ctx->PSSetShader(flatPs, nullptr, 0);
    ctx->PSSetShaderResources(2, 1, &surface);
  };
  auto quad = [&](ID3D11ShaderResourceView* surface) {
    bindQuad(surface);
    ctx->DrawIndexedInstanced(6, 1, 0, 3, 2);
  };
  auto full = [&](ID3D11Buffer* colour, bool later = false) {  // no surface bound: this shader is no panel's
    ID3D11ShaderResourceView* none = nullptr;
    ctx->PSSetShaderResources(2, 1, &none);
    ctx->IASetInputLayout(nullptr);
    ctx->IASetPrimitiveTopology(D3D11_PRIMITIVE_TOPOLOGY_TRIANGLELIST);
    ctx->VSSetShader(later ? laterVs : pictureVs, nullptr, 0);
    ctx->PSSetShader(colourPs, nullptr, 0);
    ctx->PSSetConstantBuffers(3, 1, &colour);
    ctx->Draw(3, 0);
  };
  bool stateKept = true;
  LARGE_INTEGER hudFrom{}, hudTo{};  // around the frame's HUD draws
  struct How {
    bool anchor = true;            // the panel the slot is placed through is drawn
    bool last = true;              // and the comms window after it
    int views = 1;                 // 2: all of it twice, in the target's left half and its right one, one for each eye
    bool layerStands = false;      // a slot is still to come after the panel: the state there is not the game's yet
    std::function<void()> middle;  // before the panel
    bool goesOn = false;           // after which the game sets nothing anew
  } how;
  // The state right after a draw of the panel with this surface is the game's own.
  auto look = [&](ID3D11ShaderResourceView* surface, ID3D11RenderTargetView* rtv, ID3D11DepthStencilView* ds, ID3D11BlendState* lay) {
    ID3D11RenderTargetView* r = nullptr;
    ID3D11DepthStencilView* d = nullptr;
    ID3D11BlendState* b = nullptr;
    ID3D11DepthStencilState* z = nullptr;
    ID3D11ShaderResourceView* t[2] = {};
    float f[4];
    UINT m = 0, ref = 9;
    ctx->OMGetRenderTargets(1, &r, &d);
    ctx->OMGetBlendState(&b, f, &m);
    ctx->OMGetDepthStencilState(&z, &ref);
    ctx->PSGetShaderResources(1, 2, t);
    if (r != rtv || d != ds || b != lay || z != plainDs || ref != 0 || m != 0xFFFFFFFF || t[0] || t[1] != surface)
      stateKept = false;
    for (IUnknown* u : std::initializer_list<IUnknown*>{r, d, b, z, t[0], t[1]})
      if (u) u->Release();
  };
  auto frame = [&](ID3D11RenderTargetView* rtv, bool elsewhereToo) {
    ID3D11DepthStencilView* const ds = rtv == multiRtv ? nullptr : dsv;
    ID3D11BlendState *const lay = rtv == apartRtv ? overApart : over, *const lit = rtv == apartRtv ? addsApart : adds;
    const float allShows[4] = {0, 0, 0, 1};
    ctx->ClearRenderTargetView(rtv, rtv == apartRtv ? allShows : sceneColour);
    ctx->ClearDepthStencilView(dsv, D3D11_CLEAR_DEPTH | D3D11_CLEAR_STENCIL, 1, 0);
    ctx->ClearRenderTargetView(rig.panelClear, panelColour);
    ctx->ClearRenderTargetView(commsRtv, commsColour);
    ctx->OMSetRenderTargets(1, &rtv, ds);
    QueryPerformanceCounter(&hudFrom);
    for (int view = 0; view < how.views; ++view) {
      const float wide = 256.0f / static_cast<float>(how.views);
      const D3D11_VIEWPORT vp{wide * static_cast<float>(view), 0, wide, 256, 0, 1};
      ctx->RSSetViewports(1, &vp);
      ctx->RSSetState(rig.noCull);
      ctx->OMSetDepthStencilState(plainDs, 0);
      ctx->OMSetBlendState(lay, nullptr, 0xFFFFFFFF);
      full(pictureCb);
      ctx->OMSetDepthStencilState(onceDs, 0);
      quad(commsSrv);
      ctx->OMSetDepthStencilState(plainDs, 0);
      ctx->OMSetBlendState(lit, nullptr, 0xFFFFFFFF);
      full(lightCb);
      ctx->OMSetBlendState(lay, nullptr, 0xFFFFFFFF);
      if (how.middle) {
        how.middle();
      }
      if (how.middle && !how.goesOn) {
        ctx->RSSetViewports(1, &vp);  // it may leave nothing as it was
        ctx->RSSetState(rig.noCull);
        ctx->OMSetRenderTargets(1, &rtv, ds);
        ctx->OMSetDepthStencilState(plainDs, 0);
        ctx->OMSetBlendState(lay, nullptr, 0xFFFFFFFF);
      }
      if (how.anchor) quad(rig.panel);
      QueryPerformanceCounter(&hudTo);
      if (how.anchor && !how.layerStands) look(rig.panel, rtv, ds, lay);
      if (how.last) quad(commsSrv);
      if (how.last && how.layerStands) look(commsSrv, rtv, ds, lay);
    }
    if (elsewhereToo) {
      ctx->OMSetRenderTargets(1, &elsewhereRtv, nullptr);
      full(lightCb, true);
    }
    ctx->Flush();
  };

  // What the frame should show. The 8-bit surfaces are read as sRGB, the red picture too (opacity 0.5, no shadow).
  const float half = powf((128 / 255.f + 0.055f) / 1.055f, 2.4f), alpha = 128 / 255.f;
  const Rgba s0{sceneColour[0], sceneColour[1], sceneColour[2], 1}, first{picture[0], picture[1], picture[2], picture[3]},
      comm{half, half, half, alpha}, lamp{light[0] * light[3], light[1] * light[3], light[2] * light[3], 0}, blue{0, 0, half, alpha},
      full_{0.5f, 0, 0, 0.5f};
  Rgba red = full_;  // the slot's picture, as bright as it should be
  enum { kScene, kPanel, kScenePicture, kPanelPicture };
  bool shadowOnly = false;  // the clear picture with a full shadow: black, soft over the 10 pixels at the slot's edge
  auto want = [&](int at, bool behind) {
    const bool panels = at == kPanel || at == kPanelPicture, picked = at == kScenePicture || at == kPanelPicture;
    const Rgba ours = shadowOnly ? Rgba{0, 0, 0, at == kScenePicture ? 0.81f : 0.76f} : red;
    Rgba c = s0;
    if (picked && behind) c = Over(c, ours);
    c = Over(c, first);
    if (panels) c = Over(c, comm);
    c = Over(c, lamp);
    if (panels) c = Over(c, blue);
    if (picked && !behind) c = Over(c, ours);
    if (panels) c = Over(c, comm);
    return c;
  };
  // The panel: x 134..198, y 96..160. The slot at u -0.25..0.25, v 0.25..0.75: x 118..150, y 112..144.
  const UINT spots[4][2] = {{60, 60}, {180, 128}, {126, 128}, {142, 128}};
  ID3D11RenderTargetView* into = sceneRtv;  // or apartRtv
  auto shown = [&](UINT x, UINT y) {
    if (into == sceneRtv) return Hdr(Pixel(dev, ctx, scene, x, y));
    const Rgba l = Float16(dev, ctx, apart, x, y);  // what the other mod makes of it: the layer over the scene
    return Rgba{l.r + s0.r * l.a, l.g + s0.g * l.a, l.b + s0.b * l.a, 1};
  };
  auto matches = [&](bool behind, bool say) {
    bool all = true;
    for (int i = 0; i < 4; ++i) {
      const Rgba got = shown(spots[i][0], spots[i][1]), w = want(i, behind);
      if (say)
        std::printf("%sbehind %d, spot %d: %.3f %.3f %.3f, wanted %.3f %.3f %.3f\n", into == sceneRtv ? "" : "another mod's layer, ",
                    behind, i, got.r, got.g, got.b, w.r, w.g, w.b);
      all = all && Same(got, w);
    }
    return all;
  };
  const std::string ini =
      "overlay = 1\r\nplace = panel\r\nsurface = 2200x1800\r\nrect = -0.25 0.25 0.5 0.5\r\nimage = test.bmp\r\n"
      "opacity = 0.5\r\nshadow = 0\r\n";
  auto write = [&](const std::string& more) {
    const std::string text = ini + more;
    WriteFileBytes(dir + L"\\edexo_hud.ini", text.data(), static_cast<DWORD>(text.size()));
  };
  auto settle = [&](const std::string& more, bool behind) {
    write(more);
    for (ULONGLONG t1 = GetTickCount64(); GetTickCount64() - t1 < kWaitMs; Sleep(20)) {
      frame(into, true);
      if (matches(behind, false)) break;
    }
    frame(into, true);
    return matches(behind, true);
  };
  // How often the game's draws are made, by the triangles that reach the card: 9 of the game's own (6 of them up to the
  // panel), 2 for the slot, and 6 again, or 2 that lay the layer over the scene. The slot's measurement now and then adds some.
  ID3D11Query* counter = nullptr;
  const D3D11_QUERY_DESC cd{D3D11_QUERY_PIPELINE_STATISTICS, 0};
  dev->CreateQuery(&cd, &counter);
  enum { kFront = 11, kOnce = 13, kTwice = 17 };
  auto triangles = [&] {
    UINT64 least = ~0ull;
    for (int i = 0; i < 5; ++i) {
      D3D11_QUERY_DATA_PIPELINE_STATISTICS d{};
      ctx->Begin(counter);
      frame(into, true);
      ctx->End(counter);
      while (ctx->GetData(counter, &d, sizeof(d), 0) == S_FALSE) Sleep(0);
      least = (std::min)(least, d.IAPrimitives);
    }
    return static_cast<int>(least);
  };
  // The DLL has read these settings: the colours are the same either way, how often it draws is not.
  auto settleAt = [&](const std::string& more, bool behind, int count) {
    if (!settle(more, behind)) return false;
    for (const ULONGLONG t1 = GetTickCount64(); GetTickCount64() - t1 < kWaitMs; Sleep(5))
      if (triangles() == count) return true;
    return false;
  };
  // The frames it takes for them to be made once, as many as it says in hudlayer.cpp.
  auto proven = [&](int frames) {
    for (int i = 0; i < frames; ++i) frame(into, true);
    return triangles() == kOnce;
  };
  // From the start again after something that does not go with it.
  auto anew = [&] {
    return settleAt("", false, kFront) && settle("behind = 1\r\n", true) && proven(130);
  };

  const std::string twice = "behind = 1\r\nlayer = twice\r\n";
  const bool front = settle("", false);
  Check(front, "behind = 0: the picture over the panels drawn before it, under the ones after it, as always");
  Check(triangles() == kFront, "behind = 0: none of the game's draws is made again");
  Check(settleAt(twice, true, kTwice), "behind = 1: every panel, picture and light of the game's HUD over it, the scene under it");
  for (int i = 0; i < 200; ++i) frame(sceneRtv, true);
  Check(matches(true, false), "behind = 1: the same right after another frame (nothing left over in the layer)");
  Check(triangles() == kTwice, "behind = 1: each of the game's draws up to the slot's made twice, for as long as the settings say so");
  for (int i = 0; i < 3; ++i) {
    frame(sceneRtv, false);
    Sleep(150);
  }
  frame(sceneRtv, true);
  Check(matches(true, false), "behind = 1: the same when no other target ended the frame before");
  Check(stateKept, "behind = 1: the game's target, depth, blending and textures are as they were");

  // Each made once. What the frame shows in the middle of the HUD, and from there to its end, where the slot is not.
  auto middleOf = [&](bool panels) {
    Rgba c = Over(s0, first);
    if (panels) c = Over(c, comm);
    return Over(c, lamp);
  };
  auto endOf = [&](Rgba c, bool panels) { return panels ? Over(Over(c, blue), comm) : c; };
  auto right = [&](const char* what, const Rgba& onScene, const Rgba& onPanel) {
    bool all = true;
    for (const int at : {kScene, kPanel}) {
      const Rgba got = shown(spots[at][0], spots[at][1]), w = at == kPanel ? onPanel : onScene;
      if (!Same(got, w)) {
        std::printf("once: %s, spot %d: %.3f %.3f %.3f, wanted %.3f %.3f %.3f\n", what, at, got.r, got.g, got.b, w.r, w.g, w.b);
        all = false;
      }
    }
    return all;
  };
  const Rgba endScene = endOf(middleOf(false), false), endPanel = endOf(middleOf(true), true);
  Check(settleAt("", false, kFront) && settle("behind = 1\r\n", true) && triangles() == kTwice,
        "once: not before enough frames would have done");
  Check(proven(130), "once: then each of the game's draws is made once, and the layer laid over the scene");
  Check(matches(true, true), "once: the same colours");
  stateKept = true;
  for (int i = 0; i < 6; ++i) frame(sceneRtv, true);
  Check(matches(true, false), "once: the same right after another frame (nothing left over in the layer)");
  Check(stateKept, "once: the game's target, depth, blending and textures are as they were");
  StateTest(
      dev, ctx,
      [&] {
        ctx->OMSetRenderTargets(1, &elsewhereRtv, nullptr);
        ctx->ClearDepthStencilView(dsv, D3D11_CLEAR_DEPTH | D3D11_CLEAR_STENCIL, 1, 0);
        const D3D11_VIEWPORT vps[2] = {{0, 0, 256, 256, 0, 1}, {1, 2, 3, 4, 0, 0.5f}};
        ctx->RSSetViewports(2, vps);
        ctx->RSSetState(rig.noCull);
        ctx->OMSetRenderTargets(1, &sceneRtv, dsv);
        bindQuad(rig.panel);
        ctx->PSSetShaderResources(0, 1, &commsSrv);
      },
      [&] { ctx->DrawIndexedInstanced(6, 1, 0, 3, 2); }, true);
  Check(proven(130) && matches(true, false), "once: and on from there, all of its state cleared");
  {
    // Draws that write no colour, only a mask for others, and ones with a geometry shader do not stand in the way.
    ID3D11BlendState* maskOnly = blend(D3D11_BLEND_ONE, D3D11_BLEND_ZERO, 0);
    how.middle = [&] {
      ctx->OMSetBlendState(maskOnly, nullptr, 0xFFFFFFFF);
      full(lightCb);
      ctx->OMSetBlendState(adds, nullptr, 0xFFFFFFFF);
      ctx->GSSetShader(throughGs, nullptr, 0);
      full(lightCb);
      ctx->GSSetShader(nullptr, nullptr, 0);
    };
    settleAt("", false, kFront + 2);
    settle("behind = 1\r\n", true);
    const Rgba more = Over(middleOf(false), lamp), morePanel = endOf(Over(middleOf(true), lamp), true);
    frame(sceneRtv, true);
    const bool first_ = right("a mask, a geometry shader, twice", more, morePanel);
    for (int i = 0; i < 130; ++i) frame(sceneRtv, true);
    const int n = triangles();
    Check(first_ && right("a mask, a geometry shader, once", more, morePanel) && n == kOnce + 2,
          "once: with draws that write no colour and draws with a geometry shader among them");
    how = {};
    maskOnly->Release();
  }
  {
    // The game draws the rest only if something was seen, and nothing was: what is in the layer already still has to show.
    ID3D11Predicate* seen = nullptr;
    const D3D11_QUERY_DESC pd{D3D11_QUERY_OCCLUSION_PREDICATE, 0};
    dev->CreatePredicate(&pd, &seen);
    ctx->Begin(seen);
    ctx->End(seen);
    BOOL any = TRUE;
    while (ctx->GetData(seen, &any, sizeof(any), 0) == S_FALSE) Sleep(0);
    const bool before = proven(130);
    how.middle = [&] { ctx->SetPredication(seen, FALSE); };
    frame(sceneRtv, true);
    ID3D11Predicate* still = nullptr;
    BOOL value = TRUE;
    ctx->GetPredication(&still, &value);
    ctx->SetPredication(nullptr, FALSE);
    how = {};
    Check(before && !any && still == seen && !value && right("nothing seen", middleOf(false), middleOf(true)),
          "once: the game's draws switched off in the middle by what was seen");
    if (still) still->Release();
    seen->Release();
    frame(sceneRtv, true);
  }
  {
    how.anchor = false;
    bool all = true;
    for (int i = 0; i < 20; ++i) {
      frame(sceneRtv, true);
      all = all && right("no panel", middleOf(false), Over(middleOf(true), comm));
    }
    Check(all, "once: all of the game's HUD is there when the slot's panel is not");
    how.anchor = true;
    frame(sceneRtv, true);
    Check(right("the panel is back", endScene, endPanel), "once: and in the frame in which it comes back");
    frame(sceneRtv, true);
    Check(matches(true, false) && triangles() == kOnce, "once: the slot behind it again from the next frame on");
  }
  {
    // Another mod between the game and the DLL looks at what is bound and puts it back.
    how.goesOn = true;
    how.middle = [&] {
      ID3D11RenderTargetView* r[D3D11_SIMULTANEOUS_RENDER_TARGET_COUNT] = {};
      ID3D11DepthStencilView* d = nullptr;
      ID3D11BlendState* b = nullptr;
      float f[4];
      UINT m = 0;
      ctx->OMGetRenderTargets(D3D11_SIMULTANEOUS_RENDER_TARGET_COUNT, r, &d);
      ctx->OMGetBlendState(&b, f, &m);
      ctx->OMSetRenderTargets(1, &elsewhereRtv, nullptr);
      ctx->OMSetRenderTargets(D3D11_SIMULTANEOUS_RENDER_TARGET_COUNT, r, d);
      ctx->OMSetBlendState(b, f, m);
      for (auto* v : r)
        if (v) v->Release();
      if (d) d->Release();
      if (b) b->Release();
    };
    frame(sceneRtv, true);
    Check(right("put back after another target", endScene, endPanel), "once: what another mod finds bound and puts back after a target of its own");
    how = {};
    Check(proven(130) && matches(true, false), "once: and on from that");
    how.middle = [&] {
      ID3D11RenderTargetView* r[D3D11_SIMULTANEOUS_RENDER_TARGET_COUNT] = {};
      ID3D11DepthStencilView* d = nullptr;
      ctx->OMGetRenderTargets(D3D11_SIMULTANEOUS_RENDER_TARGET_COUNT, r, &d);
      ctx->OMSetRenderTargets(D3D11_SIMULTANEOUS_RENDER_TARGET_COUNT, r, d);
      for (auto* v : r)
        if (v) v->Release();
      if (d) d->Release();
    };
    for (int i = 0; i < 3; ++i) frame(sceneRtv, true);
    Check(matches(true, true) && triangles() == kOnce, "once: the same target set again in the middle by another mod");
    how = {};
    how.middle = [&] { ctx->OMSetRenderTargets(1, &sceneAgain, dsv); };
    for (int i = 0; i < 3; ++i) frame(sceneRtv, true);
    Check(matches(true, false) && triangles() == kOnce, "once: and by the game, through another view of it too");
    how = {};
  }
  {
    // Two views of the cockpit in one target: the slot is behind the HUD in both.
    for (const bool once : {true, false}) {
      if (!once) settleAt(twice, true, kTwice);
      how.views = 2;
      for (int i = 0; i < 3; ++i) frame(sceneRtv, true);
      bool all = true;
      for (int view = 0; view < 2; ++view)
        for (int i = 0; i < 4; ++i) {
          const Rgba got = Hdr(Pixel(dev, ctx, scene, spots[i][0] / 2 + 128 * static_cast<UINT>(view), spots[i][1])), w = want(i, true);
          if (Same(got, w)) continue;
          std::printf("two views, view %d, spot %d: %.3f %.3f %.3f, wanted %.3f %.3f %.3f\n", view, i, got.r, got.g, got.b, w.r, w.g, w.b);
          all = false;
        }
      // 17 of the game's own and 4 for the slot; again: 14, all up to the second view's slot, or the 2 of the layer.
      const int n = triangles();
      if (n != 21 + (once ? 2 : 14)) std::printf("two views: %d triangles\n", n);
      Check(all && n == 21 + (once ? 2 : 14),
            once ? "once: two views in one target, the slot in both" : "behind = 1: two views in one target, the slot in both");
      how.views = 1;
      for (int i = 0; i < 3; ++i) frame(sceneRtv, true);
      Check(matches(true, false), once ? "once: one view again" : "behind = 1: one view again");
    }
  }
  settleAt("behind = 1\r\n", true, kOnce);
  stateKept = true;  // between the two views the layer stood in the target's place
  {
    // Things that end the game's HUD where nobody expects it: all of it that is in the layer has to be over the scene.
    const float wiped[4] = {0.2f, 0.1f, 0.4f, 1};
    ID3D11DeviceContext* later = nullptr;
    ID3D11CommandList* list = nullptr;
    if (SUCCEEDED(dev->CreateDeferredContext(0, &later))) {
      later->ClearRenderTargetView(sceneRtv, wiped);
      later->FinishCommandList(FALSE, &list);
    }
    const Rgba wipe{wiped[0], wiped[1], wiped[2], 1}, solid{light[0], light[1], light[2], 1};
    const struct {
      const char* what;
      std::function<void()> middle;
      Rgba onScene, onPanel;
    } ends[] = {
        {"once: the game clears all of its state in the middle", [&] { ctx->ClearState(); }, endScene, endPanel},
        {"once: it draws with no blending after that",
         [&] {
           ctx->ClearState();
           const D3D11_VIEWPORT vp{0, 0, 256, 256, 0, 1};
           ctx->RSSetViewports(1, &vp);
           ctx->RSSetState(rig.noCull);
           ctx->OMSetRenderTargets(1, &sceneRtv, nullptr);
           full(lightCb);
         },
         solid, endOf(solid, true)},
        {"once: it runs a recorded list in the middle, which clears the target", [&] { ctx->ExecuteCommandList(list, FALSE); }, wipe,
         endOf(wipe, true)},
        {"once: it clears the target in the middle", [&] { ctx->ClearRenderTargetView(sceneRtv, wiped); }, wipe, endOf(wipe, true)},
        {"once: it takes long in the middle", [] { Sleep(130); }, endScene, endPanel},
    };
    Check(list != nullptr, "once: the test's recorded list");
    for (const auto& e : ends) {
      const bool before = proven(130);
      how.middle = e.middle;
      frame(sceneRtv, true);
      const bool fine = right(e.what, e.onScene, e.onPanel);
      how.middle = nullptr;
      frame(sceneRtv, true);
      Check(before && fine && matches(true, false), e.what);
    }
    if (list) list->Release();
    if (later) later->Release();
    Check(proven(130), "once: again after each of them");
    for (int i = 0; i < 3; ++i) {
      frame(sceneRtv, false);
      Sleep(150);
    }
    frame(sceneRtv, true);
    Check(matches(true, false) && triangles() == kTwice, "once: no longer when no other target ends the frame");
  }
  {
    // Things a layer in the target's place cannot take: the target is put back before them, and each draw is made twice
    // again, for four times as long as the first time.
    ID3D11Buffer* beside = nullptr;
    ID3D11UnorderedAccessView* uav = nullptr;
    D3D11_BUFFER_DESC bd{};
    bd.ByteWidth = 16;
    bd.BindFlags = D3D11_BIND_UNORDERED_ACCESS;
    D3D11_UNORDERED_ACCESS_VIEW_DESC ud{};
    ud.Format = DXGI_FORMAT_R32_UINT;
    ud.ViewDimension = D3D11_UAV_DIMENSION_BUFFER;
    ud.Buffer.NumElements = 4;
    // Three corners once: a draw whose numbers the card reads from a buffer.
    const UINT three[4] = {3, 1, 0, 0};
    ID3D11Buffer* numbers = nullptr;
    D3D11_BUFFER_DESC nd{};
    nd.ByteWidth = sizeof(three);
    nd.MiscFlags = D3D11_RESOURCE_MISC_DRAWINDIRECT_ARGS;
    const D3D11_SUBRESOURCE_DATA nums{three, 0, 0};
    dev->CreateBuffer(&nd, &nums, &numbers);
    if (SUCCEEDED(dev->CreateBuffer(&bd, nullptr, &beside))) dev->CreateUnorderedAccessView(beside, &ud, &uav);
    const Rgba solid{light[0], light[1], light[2], 1}, moreScene = Over(middleOf(false), lamp), morePanel = Over(middleOf(true), lamp);
    auto lit = [&] {
      ctx->OMSetBlendState(adds, nullptr, 0xFFFFFFFF);
      full(lightCb);
    };
    auto copied = [&] {  // what the game took from the target in the middle of its HUD
      const Rgba a = Hdr(Pixel(dev, ctx, elsewhere, spots[kScene][0], spots[kScene][1])),
                 b = Hdr(Pixel(dev, ctx, elsewhere, spots[kPanel][0], spots[kPanel][1]));
      return Same(a, middleOf(false)) && Same(b, middleOf(true));
    };
    const D3D11_BOX whole{0, 0, 0, 256, 256, 1};
    const struct {
      const char* what;
      std::function<void()> middle;
      Rgba onScene, onPanel;
      bool copy;
    } odd[] = {
        {"once: a draw with no blending in the middle",
         [&] {
           ctx->OMSetBlendState(nullptr, nullptr, 0xFFFFFFFF);
           full(lightCb);
         },
         solid, endOf(solid, true), false},
        {"once: a draw with no blending in the middle, its numbers in a buffer",
         [&] {
           full(lightCb);  // everything bound, and one light more
           ctx->OMSetBlendState(nullptr, nullptr, 0xFFFFFFFF);
           ctx->DrawInstancedIndirect(numbers, 0);
         },
         solid, endOf(solid, true), false},
        {"once: the target copied in the middle", [&] { ctx->CopyResource(elsewhere, scene); }, endScene, endPanel, true},
        {"once: a part of it copied in the middle", [&] { ctx->CopySubresourceRegion(elsewhere, 0, 0, 0, 0, scene, 0, &whole); },
         endScene, endPanel, true},
        {"once: a buffer set beside the target in the middle",
         [&] {
           ctx->OMSetRenderTargetsAndUnorderedAccessViews(D3D11_KEEP_RENDER_TARGETS_AND_DEPTH_STENCIL, nullptr, nullptr, 1, 1, &uav, nullptr);
           lit();
         },
         moreScene, endOf(morePanel, true), false},
        {"once: another mod puts back the target it found with a buffer beside it",
         [&] {
           ID3D11RenderTargetView* r = nullptr;
           ID3D11DepthStencilView* d = nullptr;
           ctx->OMGetRenderTargets(1, &r, &d);
           ctx->OMSetRenderTargetsAndUnorderedAccessViews(1, &r, d, 1, 1, &uav, nullptr);
           lit();
           if (r) r->Release();
           if (d) d->Release();
         },
         moreScene, endOf(morePanel, true), false},
        {"once: a second target beside the first",
         [&] {
           ID3D11RenderTargetView* const two[2] = {sceneRtv, elsewhereRtv};
           ctx->OMSetRenderTargets(2, two, dsv);
           lit();
         },
         moreScene, endOf(morePanel, true), false},
    };
    Check(uav && numbers, "once: the test's buffers");
    for (const auto& o : odd) {
      const bool before = anew();
      how.middle = o.middle;
      frame(sceneRtv, false);
      const bool fine = right(o.what, o.onScene, o.onPanel) && (!o.copy || copied());
      how.middle = nullptr;
      frame(sceneRtv, true);
      frame(sceneRtv, true);
      const bool after = matches(true, false) && triangles() == kTwice;
      if (!before || !fine || !after) std::printf("%s: before %d, then %d, after %d\n", o.what, before, fine, after);
      Check(before && fine && after, o.what);
    }
    Check(!proven(130) && !proven(200) && proven(200), "once: again after four times as many frames");
    Check(stateKept, "once: after all of that, too, the game's state is as it was after each panel");
    if (uav) uav->Release();
    if (numbers) numbers->Release();
    if (beside) beside->Release();
  }
  {
    // The outline of the slot being edited stays in front, to be seen: its dash at the top edge, under the last panel.
    write("behind = 1\r\nedit = 1\r\n");
    const Rgba green = Over({powf(0.15f, 2.2f), 1, powf(0.3f, 2.2f), 1}, comm);
    Rgba got;
    for (ULONGLONG t1 = GetTickCount64(); GetTickCount64() - t1 < kWaitMs && !Same(got, green); Sleep(20)) {
      frame(sceneRtv, true);
      got = Hdr(Pixel(dev, ctx, scene, 142, 114));
    }
    std::printf("behind: the outline %.3f %.3f %.3f, wanted %.3f %.3f %.3f\n", got.r, got.g, got.b, green.r, green.g, green.b);
    Check(Same(got, green), "behind = 1: the outline of the edited slot stays in front");
    Check(triangles() == kTwice, "behind = 1: each draw made twice while a slot is edited");
  }
  {
    // Two slots with EDEXO's pictures, the second placed through the comms window, which is drawn before the first one's
    // panel and again after it.
    SlotPipe sp;
    sp.done = CreateEventW(nullptr, TRUE, FALSE, nullptr);
    sp.away = CreateEventW(nullptr, FALSE, FALSE, nullptr);
    sp.pipe = CreateNamedPipeW(pipeName, PIPE_ACCESS_DUPLEX, PIPE_TYPE_BYTE | PIPE_WAIT, 1, 1 << 20, 1 << 16, 0, nullptr);
    HANDLE th = CreateThread(nullptr, 0, &SlotPipeServer, &sp, 0, nullptr);
    const Rgba green{0, 1, 0, 1}, redSlot{1, 0, 0, 1};
    // Slot 1: x 118..150, y 112..128. Slot 2: x 211..237, y 128..141.
    const UINT at[3][2] = {{126, 120}, {142, 120}, {224, 134}};
    for (const bool behind : {true, false})
      for (const bool last : {true, false})
        for (const bool once : {false, true}) {
          const std::string two = std::string("overlay = 1\r\nimage = live\r\nplace = panel\r\nslotmode = 1\r\nsurface = 2200x1800\r\n") +
                                  "rect = -0.25 0.25 0.5 1.0\r\nshadow = 0\r\nbehind = 1\r\nslot2.surface = 1024x1534\r\n" +
                                  "slot2.rect = 1.2 0.5 0.4 1.0\r\nslot2.shadow = 0\r\nslot2.behind = " + (behind ? "1" : "0") +
                                  (once ? "\r\n" : "\r\nlayer = twice\r\n");
          WriteFileBytes(dir + L"\\edexo_hud.ini", two.data(), static_cast<DWORD>(two.size()));
          how.last = last;
          how.layerStands = once && behind && last;
          const Rgba wants[3] = {Over(Over(green, first), lamp),
                                 [&] {
                                   Rgba c = Over(Over(Over(Over(green, first), comm), lamp), blue);
                                   return last ? Over(c, comm) : c;
                                 }(),
                                 behind ? Over(Over(redSlot, first), lamp) : last ? redSlot : Over(redSlot, lamp)};
          auto all = [&](bool say) {
            bool ok = true;
            for (int i = 0; i < 3; ++i) {
              const Rgba got = Hdr(Pixel(dev, ctx, scene, at[i][0], at[i][1]));
              if (Same(got, wants[i])) continue;
              ok = false;
              if (say)
                std::printf("two slots, spot %d: %.3f %.3f %.3f, wanted %.3f %.3f %.3f\n", i, got.r, got.g, got.b, wants[i].r, wants[i].g,
                            wants[i].b);
            }
            return ok;
          };
          const int slots = last ? 6 : 4, game = last ? 9 : 7, again = behind && last ? 8 : 6;
          int n = 0;
          for (const ULONGLONG t1 = GetTickCount64(); GetTickCount64() - t1 < kWaitMs; Sleep(5)) {
            for (int i = 0; i < 20; ++i) frame(sceneRtv, true);
            if (!all(false)) continue;
            n = triangles();
            if (n == game + slots + (once ? 2 : again)) break;
          }
          stateKept = true;
          frame(sceneRtv, true);
          char what[160];
          sprintf_s(what, "two slots, the second %s the HUD, %s, each draw made %s", behind ? "behind" : "in front of",
                    last ? "its panel drawn again after the first one's" : "its panel drawn first only", once ? "once" : "twice");
          const bool fine = all(true) && stateKept && n == game + slots + (once ? 2 : again);
          if (!fine) std::printf("%s: %d triangles, the state kept: %d\n", what, n, stateKept);
          Check(fine, what);
        }
    how = {};
    SetEvent(sp.done);
    if (th) {
      WaitForSingleObject(th, 5000);
      CloseHandle(th);
    }
    CloseHandle(sp.pipe);
    CloseHandle(sp.done);
    CloseHandle(sp.away);
    settle("behind = 1\r\n", true);
    stateKept = true;
  }
  {
    auto cost = [&](const std::string& more, bool behind, int count) {
      settleAt(more, behind, count);
      LARGE_INTEGER f;
      QueryPerformanceFrequency(&f);
      std::vector<double> us;
      for (int i = 0; i < 300; ++i) {
        frame(sceneRtv, true);
        us.push_back(static_cast<double>(hudTo.QuadPart - hudFrom.QuadPart) * 1e6 / static_cast<double>(f.QuadPart));
        if (i % 4 == 0) Sleep(1);  // the graphics card never far behind: its queue is not what is measured
      }
      std::nth_element(us.begin(), us.begin() + 150, us.end());
      return us[150];
    };
    const double off = cost("", false, kFront), again = cost(twice, true, kTwice), on = cost("behind = 1\r\n", true, kOnce);
    const bool once = triangles() == kOnce;
    std::printf("behind: 4 HUD draws and the slot's take %.1f us in front, %.1f behind with each made twice, %.1f with each made once\n",
                off, again, on);
    Check(again - off < 200, "behind = 1: costs the render thread little");
    Check(once && on - off < 200, "once: too");
  }
  for (int i = 0; i < 3; ++i) frame(multiRtv, true);  // no layer for a multisampled target: in front, one line in the log
  Check(settle("", false), "behind = 0 again: as before");

  // The picture and its shadow over the scene, and over the same scene in another mod's layer. `behind = 1` uses the
  // blending for premultiplied colours, `behind = 0` the one for a file's.
  WriteClearTiff(dir + L"\\clear.tif", 8, 8);
  const std::string shadow = "image = clear.tif\r\nopacity = 1\r\nshadow = 1\r\n";
  shadowOnly = true;
  Check(settle(shadow, false), "shadow: it darkens the scene and the panels it lies on");
  // What EDEXO sends for a slot with nothing in it (electron/hudCockpit.cjs, CLEAR): nothing of it shows, at its edges either.
  WriteClearTiff(dir + L"\\line.tif", 4096, 1);
  write("image = line.tif\r\nopacity = 1\r\nshadow = 1\r\n");
  auto dark = [&] {
    int n = 0;
    for (UINT y = 100; y < 156; ++y) n += !Same(shown(126, y), want(kScene, false)) + !Same(shown(142, y), want(kPanel, false));
    return n;
  };
  for (const ULONGLONG t1 = GetTickCount64(); GetTickCount64() - t1 < kWaitMs && dark(); Sleep(20)) frame(into, true);
  std::printf("shadow: a clear picture one pixel high: %d of 112 pixels darker\n", dark());
  Check(!dark(), "shadow: none behind a clear picture one pixel high");
  into = apartRtv;
  Check(settle(shadow, false), "another mod's layer: the shadow darkens the scene below it");
  Check(settle(shadow + "behind = 1\r\n", true), "another mod's layer: the shadow behind the game's HUD");
  shadowOnly = false;
  Check(settle("", false), "another mod's layer: the picture covers what it covers without it");
  Check(settle("behind = 1\r\n", true), "another mod's layer: the picture behind the game's HUD");
  Check(!proven(130) && matches(true, false) && triangles() == kTwice, "another mod's layer: each of the game's draws made twice, always");
  Check(stateKept, "another mod's layer: its target, depth, blending and textures are as they were");
  into = sceneRtv;
  Check(settle("", false), "the game's own target again: as before");

  // As bright as the game's own HUD: from the constants its draw of the panel left bound (overlay.hlsl, Brightness).
  {
    float shared[335][4] = {}, panel[12][4] = {};
    shared[82][3] = -1;
    shared[88][3] = 1;
    shared[84][2] = 0.5f;
    shared[61][1] = 2;
    shared[90][1] = 0.3f;
    panel[0][0] = 4;
    panel[8][0] = 0.25f;
    panel[8][1] = 1;
    panel[8][2] = 0.5f;
    ID3D11Buffer* bound[2] = {};
    auto hand = [&] {  // the game hands them over anew
      ID3D11Buffer* const next[2] = {MakeBuffer(dev, D3D11_BIND_CONSTANT_BUFFER, shared, sizeof(shared)),
                                     MakeBuffer(dev, D3D11_BIND_CONSTANT_BUFFER, panel, sizeof(panel))};
      ctx->PSSetConstantBuffers(1, 2, next);
      for (int i = 0; i < 2; ++i) {
        if (bound[i]) bound[i]->Release();
        bound[i] = next[i];
      }
    };
    auto bright = [&](float b) { red = {full_.r * b, 0, 0, full_.a}; };
    const std::string same = "gamelight = 1\r\nbrightness = 0.25\r\n";
    hand();
    bright(1.2f);
    Check(settle(same, false), "the game's brightness: the panel's gain and tint, the one set, both for the exposure");
    Check(settle(same + "behind = 1\r\n", true), "the game's brightness: behind its HUD too");
    Check(settle(same, false), "the game's brightness: in front again");
    auto next = [&](float b) {  // in the very next frame
      hand();
      bright(b);
      frame(sceneRtv, true);
      return matches(false, true);
    };
    shared[84][2] = 0.1f;
    Check(next(0.24f), "the game's brightness: turned down, in the same frame");
    shared[84][2] = 0.5f;
    shared[61][1] = 1.5f;
    Check(next(0.9f), "the game's brightness: another exposure, in the same frame");
    shared[90][1] = 0.6f;
    Check(next(1.8f), "the game's brightness: the other part of the exposure, in the same frame");
    shared[61][1] = 0;
    Check(next(0.25f), "the game's brightness: none there is no brightness: the one of the settings");
    shared[61][1] = 1.5f;
    shared[82][3] = 0;
    Check(next(0.25f), "the game's brightness: constants that are not the known ones: the one of the settings");
    shared[82][3] = -1;
    Check(next(1.8f), "the game's brightness: known again");
    ID3D11Buffer* const nothing[2] = {};
    ctx->PSSetConstantBuffers(1, 2, nothing);
    bright(0.25f);
    frame(sceneRtv, true);
    Check(matches(false, true), "the game's brightness: nothing bound: the one of the settings");
    hand();
    Check(settle("brightness = 0.25\r\n", false), "gamelight = 0: the brightness of the settings, whatever the game's is");
    Check(settle(same + "colour = screen\r\n", false), "the game's brightness: not in a target taken for screen colours");
    ctx->PSSetConstantBuffers(1, 2, nothing);
    for (auto* b : bound) b->Release();
    red = full_;
  }
  Check(settle("", false), "without the game's brightness: as before");

  ID3D11ShaderResourceView* none = nullptr;
  ID3D11Buffer* noCb = nullptr;
  ctx->PSSetShaderResources(2, 1, &none);
  ctx->PSSetConstantBuffers(3, 1, &noCb);
  ctx->OMSetRenderTargets(0, nullptr, nullptr);
  ctx->OMSetBlendState(nullptr, nullptr, 0xFFFFFFFF);
  ctx->OMSetDepthStencilState(nullptr, 0);
  for (IUnknown* u : std::initializer_list<IUnknown*>{
           counter, pvb, lvb, tgb, cpb, fpb, pictureVs, laterVs, throughGs, colourPs, flatPs, sceneRtv, sceneAgain, elsewhereRtv, multiRtv, apartRtv, commsRtv, dsv, commsSrv, scene,
           elsewhere, multi, apart, comms, depth, over, adds, overApart, addsApart, onceDs, plainDs, lightCb, pictureCb})
    u->Release();
}

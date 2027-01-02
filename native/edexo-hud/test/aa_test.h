// The antialiasing (src/aa.cpp) on frames built as the game builds its own: four targets and a reversed depth, the
// camera in the vertex shaders' b1 from row 269 on, the cockpit's stencil bit, light added to the fourth target, that
// one copied, then the HUD over it, then bloom's first step. Each frame is held against the same view drawn 16 times a
// fraction of a pixel aside and averaged: what a smooth picture of it is. Included by selftest.cpp inside its namespace.
#pragma once

const char* kSceneVs =
    "cbuffer O : register(b0) { float4 mid; float4 half_; float4 colour; float4 turn; };\n"
    "cbuffer F : register(b1) { float4 frame[335]; };\n"
    "struct Out { float4 pos : SV_Position; nointerpolation float3 c : COLOR; };\n"
    "Out main(uint id : SV_VertexID) {\n"
    "  float3 v = float3(id & 1, (id >> 1) & 1, (id >> 2) & 1) * 2 - 1;\n"
    "  v *= half_.xyz;\n"
    "  v = float3(v.x * turn.x - v.y * turn.y, v.x * turn.y + v.y * turn.x, v.z);\n"
    "  v = float3(v.x * turn.z + v.z * turn.w, v.y, v.z * turn.z - v.x * turn.w);\n"
    "  float3 p = mid.xyz + v - frame[274].xyz;\n"
    "  Out o;\n"
    "  o.pos = p.x * frame[269] + p.y * frame[270] + p.z * frame[271] + frame[272];\n"
    "  o.c = colour.rgb;\n"
    "  return o;\n"
    "}\n";
const char* kScenePs =
    "struct O { float4 a : SV_Target0; float4 b : SV_Target1; float4 c : SV_Target2; float4 d : SV_Target3; };\n"
    "O main(float4 pos : SV_Position, nointerpolation float3 c : COLOR) {\n"
    "  O o; o.a = o.b = o.c = 0.5; o.d = float4(c, 1); return o;\n"
    "}\n";
const char* kGlowPs =
    "float4 main(float4 pos : SV_Position, nointerpolation float3 c : COLOR) : SV_Target { return float4(c * 0.2, 1); }\n";
const char* kStarVs =  // as the game draws its stars: a quad each, all in one go, far away
    "cbuffer O : register(b0) { float4 mid; float4 half_; float4 colour; float4 turn; };\n"
    "cbuffer F : register(b1) { float4 frame[335]; };\n"
    "struct Out { float4 pos : SV_Position; nointerpolation float3 c : COLOR; };\n"
    "float Roll(uint n) {\n"
    "  n = n * 747796405 + 2891336453;\n"
    "  n = ((n >> ((n >> 28) + 4)) ^ n) * 277803737;\n"
    "  return (((n >> 22) ^ n) >> 8) / 16777216.0;\n"
    "}\n"
    "Out main(uint id : SV_VertexID, uint i : SV_InstanceID) {\n"
    "  static const uint corner[6] = { 0, 2, 1, 1, 2, 3 };\n"
    "  uint k = corner[id % 6];\n"
    "  float3 p = float3(Roll(i * 4) * 3 - 1.5, Roll(i * 4 + 1) * 1.2 - 0.1, 1) * 9000;\n"
    "  Out o;\n"
    "  o.pos = p.x * frame[269] + p.y * frame[270] + p.z * frame[271] + frame[272];\n"
    "  o.pos.xy += (float2(k & 1, k >> 1) * 2 - 1) * (0.8 + 0.8 * Roll(i * 4 + 2)) / float2(640, 360) * o.pos.w;\n"
    "  float glare = Roll(i * 4 + 3);\n"
    "  o.c = colour.rgb * (1 + 14 * glare * glare) * float3(0.4, 0.6, 1);\n"
    "  return o;\n"
    "}\n";
const char* kFullVs =
    "float4 main(uint id : SV_VertexID) : SV_Position {\n"
    "  float2 p = float2((id << 1) & 2, id & 2);\n"
    "  return float4(p * float2(2, -2) + float2(-1, 1), 0, 1);\n"
    "}\n";
const char* kHudQuadVs =  // a small piece of the screen, by index
    "float4 main(uint id : SV_VertexID) : SV_Position {\n"
    "  return float4(-0.9 + 0.3 * (id & 1), 0.9 - 0.3 * (id >> 1), 1, 1);\n"
    "}\n";
const char* kHudPs = "float4 main(float4 p : SV_Position) : SV_Target { return (uint(p.x) & 1) ? float4(3, 1, 0, 1) : float4(0, 0, 1, 1); }\n";
const char* kBloomPs =
    "Texture2D<float4> t : register(t0);\n"
    "float4 main(float4 p : SV_Position) : SV_Target { return t.Load(int3(p.xy * 4, 0)); }\n";

struct SceneRig {
  static constexpr UINT kW = 640, kH = 360;
  using Picture = std::vector<float>;  // kW x kH x 3
  struct View {
    double x = 0, y = 0, z = 0, yaw = 0, pitch = 0;
  };
  struct Look {
    bool copies = true;   // the game's copy of the scene, before its HUD
    bool map = false;     // few things in it
    double bar = 1e9;     // where the moving bar is (x); far away: none
    float asideX = 0, asideY = 0;  // the test's own shift, for the reference
    bool state = false;   // ask whether the copy leaves all state alone
    const View* ship = nullptr;  // the cockpit's own way, when the pilot looks about in it
    float light = 1;      // of everything in it
    bool elsewhere = false;  // the camera is not where the game has it
    bool part = false;    // the constants are a part of a larger buffer
    // On foot: a sky of stars, and a gun in the hands. The game draws what is near first, and the gun is not marked.
    // kWall: the same thing as near as that, but it stands there.
    enum Gun { kNoGun, kSameLens, kOwnLens, kOwnSpace, kWall } gun = kNoGun;
    // kOddStars: with a lens of their own, not drawn as the game does it. kNoCamera: something else in their place, whose
    // constants hold no camera.
    enum Stars { kNoStars, kStars, kOddStars, kNoCamera } stars = kNoStars;
    double sway = 0;      // the gun's own way in the hands
    bool plants = false;  // some of what is there gets a second layer after the copy: a plant's glow on the plant
  };

  ID3D11Device* dev = nullptr;
  ID3D11DeviceContext* ctx = nullptr;
  ID3D11DeviceContext1* ctx1 = nullptr;
  ID3D11VertexShader *vs = nullptr, *vsElsewhere = nullptr, *star = nullptr, *full = nullptr, *hudVs = nullptr;
  ID3D11PixelShader *ps = nullptr, *glow = nullptr, *hudPs = nullptr, *bloomPs = nullptr;
  ID3D11Texture2D *four[4] = {}, *depth = nullptr, *copy = nullptr, *quarter = nullptr, *staging = nullptr;
  ID3D11RenderTargetView *rtv[4] = {}, *quarterRtv = nullptr;
  ID3D11DepthStencilView* dsv = nullptr;
  ID3D11ShaderResourceView* sceneSrv = nullptr;
  ID3D11Buffer *object = nullptr, *frame = nullptr, *large = nullptr, *ib = nullptr;
  float light = 1;
  ID3D11DepthStencilState *solid = nullptr, *none = nullptr, *read = nullptr;
  ID3D11BlendState* add = nullptr;
  ID3D11RasterizerState* rs = nullptr;
  std::string changed;

  explicit SceneRig(HMODULE hud) {
    auto create = reinterpret_cast<PFN_D3D11_CREATE_DEVICE>(GetProcAddress(hud, "D3D11CreateDevice"));
    if (FAILED(create(nullptr, D3D_DRIVER_TYPE_HARDWARE, nullptr, 0, nullptr, 0, D3D11_SDK_VERSION, &dev, nullptr, &ctx)))
      return;
    auto vertex = [&](const char* src, ID3D11VertexShader** out) {
      if (ID3DBlob* b = Compile(src, "vs_5_0")) {
        dev->CreateVertexShader(b->GetBufferPointer(), b->GetBufferSize(), nullptr, out);
        b->Release();
      }
    };
    auto pixel = [&](const char* src, ID3D11PixelShader** out) {
      if (ID3DBlob* b = Compile(src, "ps_5_0")) {
        dev->CreatePixelShader(b->GetBufferPointer(), b->GetBufferSize(), nullptr, out);
        b->Release();
      }
    };
    ctx->QueryInterface(__uuidof(ID3D11DeviceContext1), reinterpret_cast<void**>(&ctx1));
    vertex(kSceneVs, &vs);
    std::string b2 = kSceneVs;
    b2.replace(b2.find("register(b1)"), 12, "register(b2)");
    vertex(b2.c_str(), &vsElsewhere);
    vertex(kStarVs, &star);
    vertex(kFullVs, &full);
    vertex(kHudQuadVs, &hudVs);
    pixel(kScenePs, &ps);
    pixel(kGlowPs, &glow);
    pixel(kHudPs, &hudPs);
    pixel(kBloomPs, &bloomPs);
    auto texture = [&](UINT w, UINT h, DXGI_FORMAT f, UINT bind, D3D11_USAGE usage, UINT cpu, ID3D11Texture2D** out) {
      D3D11_TEXTURE2D_DESC d{};
      d.Width = w;
      d.Height = h;
      d.MipLevels = d.ArraySize = 1;
      d.Format = f;
      d.SampleDesc.Count = 1;
      d.BindFlags = bind;
      d.Usage = usage;
      d.CPUAccessFlags = cpu;
      dev->CreateTexture2D(&d, nullptr, out);
    };
    constexpr UINT kBind = D3D11_BIND_SHADER_RESOURCE | D3D11_BIND_RENDER_TARGET;
    const DXGI_FORMAT formats[4] = {DXGI_FORMAT_R10G10B10A2_TYPELESS, DXGI_FORMAT_R8G8B8A8_TYPELESS,
                                    DXGI_FORMAT_R8G8B8A8_TYPELESS, DXGI_FORMAT_R11G11B10_FLOAT};
    const DXGI_FORMAT views[4] = {DXGI_FORMAT_R10G10B10A2_UNORM, DXGI_FORMAT_R8G8B8A8_UNORM, DXGI_FORMAT_R8G8B8A8_UNORM,
                                  DXGI_FORMAT_R11G11B10_FLOAT};
    for (int i = 0; i < 4; ++i) {
      texture(kW, kH, formats[i], kBind, D3D11_USAGE_DEFAULT, 0, &four[i]);
      D3D11_RENDER_TARGET_VIEW_DESC v{};
      v.Format = views[i];
      v.ViewDimension = D3D11_RTV_DIMENSION_TEXTURE2D;
      dev->CreateRenderTargetView(four[i], &v, &rtv[i]);
    }
    texture(kW, kH, DXGI_FORMAT_R32G8X24_TYPELESS, D3D11_BIND_SHADER_RESOURCE | D3D11_BIND_DEPTH_STENCIL,
            D3D11_USAGE_DEFAULT, 0, &depth);
    D3D11_DEPTH_STENCIL_VIEW_DESC dv{};
    dv.Format = DXGI_FORMAT_D32_FLOAT_S8X24_UINT;
    dv.ViewDimension = D3D11_DSV_DIMENSION_TEXTURE2D;
    dev->CreateDepthStencilView(depth, &dv, &dsv);
    texture(kW, kH, DXGI_FORMAT_R11G11B10_FLOAT, kBind, D3D11_USAGE_DEFAULT, 0, &copy);
    texture(kW / 4, kH / 4, DXGI_FORMAT_R11G11B10_FLOAT, kBind, D3D11_USAGE_DEFAULT, 0, &quarter);
    dev->CreateRenderTargetView(quarter, nullptr, &quarterRtv);
    texture(kW, kH, DXGI_FORMAT_R11G11B10_FLOAT, 0, D3D11_USAGE_STAGING, D3D11_CPU_ACCESS_READ, &staging);
    dev->CreateShaderResourceView(four[3], nullptr, &sceneSrv);
    const std::vector<float> empty(335 * 4, 0.0f);
    object = MakeBuffer(dev, D3D11_BIND_CONSTANT_BUFFER, empty.data(), 64);
    frame = MakeBuffer(dev, D3D11_BIND_CONSTANT_BUFFER, empty.data(), 335 * 16);
    const std::vector<float> emptyLarge((256 + 336) * 4, 0.0f);
    large = MakeBuffer(dev, D3D11_BIND_CONSTANT_BUFFER, emptyLarge.data(), (256 + 336) * 16);
    const uint16_t box[36] = {0, 2, 1, 1, 2, 3, 4, 5, 6, 5, 7, 6, 0, 1, 4, 1, 5, 4, 2, 6, 3, 3, 6, 7, 0, 4, 2, 2, 4, 6, 1, 3, 5, 3, 7, 5};
    ib = MakeBuffer(dev, D3D11_BIND_INDEX_BUFFER, box, sizeof(box));
    D3D11_DEPTH_STENCIL_DESC d{};
    d.DepthEnable = TRUE;
    d.DepthWriteMask = D3D11_DEPTH_WRITE_MASK_ALL;
    d.DepthFunc = D3D11_COMPARISON_GREATER_EQUAL;
    d.StencilEnable = TRUE;
    d.StencilReadMask = d.StencilWriteMask = 0xFF;
    d.FrontFace = d.BackFace = {D3D11_STENCIL_OP_KEEP, D3D11_STENCIL_OP_KEEP, D3D11_STENCIL_OP_REPLACE, D3D11_COMPARISON_ALWAYS};
    dev->CreateDepthStencilState(&d, &solid);
    d.StencilEnable = FALSE;
    d.DepthWriteMask = D3D11_DEPTH_WRITE_MASK_ZERO;
    dev->CreateDepthStencilState(&d, &read);
    d.DepthEnable = FALSE;
    dev->CreateDepthStencilState(&d, &none);
    D3D11_BLEND_DESC b{};
    b.RenderTarget[0] = {TRUE, D3D11_BLEND_ONE, D3D11_BLEND_ONE, D3D11_BLEND_OP_ADD, D3D11_BLEND_ONE, D3D11_BLEND_ONE,
                         D3D11_BLEND_OP_ADD, D3D11_COLOR_WRITE_ENABLE_ALL};
    dev->CreateBlendState(&b, &add);
    D3D11_RASTERIZER_DESC r{};
    r.FillMode = D3D11_FILL_SOLID;
    r.CullMode = D3D11_CULL_NONE;
    r.DepthClipEnable = TRUE;
    dev->CreateRasterizerState(&r, &rs);
  }
  SceneRig(const SceneRig&) = delete;
  SceneRig& operator=(const SceneRig&) = delete;
  ~SceneRig() {
    if (ctx) ctx->ClearState();
    for (IUnknown* o : std::initializer_list<IUnknown*>{
             ctx1, vs, vsElsewhere, star, large, full, hudVs, ps, glow, hudPs, bloomPs, four[0], four[1], four[2], four[3], depth, copy, quarter, staging,
             rtv[0], rtv[1], rtv[2], rtv[3], quarterRtv, dsv, sceneSrv, object, frame, ib, solid, none, read, add, rs, ctx, dev})
      if (o) o->Release();
  }
  bool Ready() const {
    return dev && ctx1 && vs && vsElsewhere && star && large && full && hudVs && ps && glow && hudPs && bloomPs && rtv[3] && quarterRtv && dsv && sceneSrv &&
           staging && copy && object && frame && ib && solid && none && read && add && rs;
  }

  // The camera as the game keeps it: x right, y up, z ahead; a reversed depth without a far end, near 0.025.
  void SetCamera(const View& v, double lens = 0.5) {
    const double cy = std::cos(v.yaw), sy = std::sin(v.yaw), cp = std::cos(v.pitch), sp = std::sin(v.pitch);
    const double right[3] = {cy, 0, -sy}, ahead[3] = {sy * cp, sp, cy * cp};
    const double up[3] = {-sy * sp, cp, -cy * sp};
    const double tall = 1.0 / std::tan(lens), wide = tall * kH / kW;
    std::vector<float> f(335 * 4, 0.0f);
    for (int i = 0; i < 3; ++i) {
      float* row = f.data() + (269 + i) * 4;
      row[0] = static_cast<float>(right[i] * wide);
      row[1] = static_cast<float>(up[i] * tall);
      row[3] = static_cast<float>(ahead[i]);
      f[273 * 4 + i] = static_cast<float>(ahead[i]);
    }
    f[272 * 4 + 2] = 0.025f;
    f[274 * 4] = static_cast<float>(v.x);
    f[274 * 4 + 1] = static_cast<float>(v.y);
    f[274 * 4 + 2] = static_cast<float>(v.z);
    ctx->UpdateSubresource(frame, 0, nullptr, f.data(), 0, 0);
    f.insert(f.begin(), 256 * 4, 0.0f);
    f.resize((256 + 336) * 4);
    ctx->UpdateSubresource(large, 0, nullptr, f.data(), 0, 0);
  }

  // `turn`: about the way ahead; `face`: about the upright, so that its sides lean away to the left and the right.
  void Box(double x, double y, double z, double hx, double hy, double hz, float r, float g, float b, double turn = 0, double face = 0) {
    const float c[16] = {static_cast<float>(x), static_cast<float>(y), static_cast<float>(z), 0,
                         static_cast<float>(hx), static_cast<float>(hy), static_cast<float>(hz), 0, r * light, g * light, b * light, 1,
                         static_cast<float>(std::cos(turn)), static_cast<float>(std::sin(turn)),
                         static_cast<float>(std::cos(face)), static_cast<float>(std::sin(face))};
    ctx->UpdateSubresource(object, 0, nullptr, c, 0, 0);
    ctx->DrawIndexedInstanced(36, 1, 0, 0, 0);
  }

  // Stems with an edge toward the viewer and thorns before them: the same each time, or nothing would fit on them.
  void Plants(float r, float g, float b) {
    for (int i = 0; i < 6; ++i) {
      const double x = -5 + i * 2.0, z = 9 + (i % 3) * 1.5;
      Box(x, -0.6, z, 0.4, 1.5, 0.4, r, g, b, 0.12 * (i - 2), 0.5 + 0.12 * i);
      for (int k = 0; k < 4; ++k) Box(x + 0.25 * (k % 2), -1.6 + 0.6 * k, z - 0.6, 0.03, 0.12, 0.1, r, g, b, 0.5, 0.3 * k);
    }
  }

  // A gun held in front of the pilot, thin things and small ones on it.
  void Gun(const View& v, const Look& look) {
    const View held = look.gun == Look::kOwnSpace ? View{} : look.gun == Look::kWall ? View{v.x, v.y, v.z, 0.1, 0.05} : v;
    if (look.gun != Look::kWall) SetCamera(held, look.gun == Look::kSameLens ? 0.5 : 0.38);
    const double cy = std::cos(held.yaw), sy = std::sin(held.yaw), cp = std::cos(held.pitch), sp = std::sin(held.pitch);
    const auto part = [&](double a, double b, double d, double hx, double hy, float r, float g, float bl, double turn) {
      a += look.sway;
      Box(held.x + a * cy - b * sy * sp + d * sy * cp, held.y + b * cp + d * sp, held.z - a * sy - b * cy * sp + d * cy * cp, hx, hy,
          0.001, r, g, bl, turn);
    };
    part(0.2, -0.1, 0.7, 0.09, 0.12, 0.7f, 0.35f, 0.05f, 0.3);
    for (int i = 0; i < 6; ++i) part(0.13 + i * 0.025, -0.1 + i * 0.012, 0.65, 0.0015 + 0.0006 * i, 0.09, 0.02f, 0.02f, 0.02f, 0.3);
    for (int i = 0; i < 8; ++i) part(0.12 + (i % 4) * 0.04, -0.16 + (i / 4) * 0.09, 0.64, 0.004, 0.004, 2, 2, 2.4f, 0.1 * i);
    part(0.06, -0.02, 0.66, 0.002, 0.07, 1.5f, 0.1f, 0.05f, -0.7);
    SetCamera(v);
  }

  void Draw(const View& v, const Look& look) {
    SetCamera(v);
    light = look.light;
    const float black[4] = {};
    ctx->ClearState();
    ctx->ClearDepthStencilView(dsv, D3D11_CLEAR_DEPTH | D3D11_CLEAR_STENCIL, 0, 0);
    ctx->RSSetState(rs);
    ctx->IASetPrimitiveTopology(D3D11_PRIMITIVE_TOPOLOGY_TRIANGLELIST);
    ctx->IASetIndexBuffer(ib, DXGI_FORMAT_R16_UINT, 0);
    ID3D11Buffer* const cbs[3] = {object, look.elsewhere ? nullptr : frame, look.elsewhere ? frame : nullptr};
    ctx->VSSetConstantBuffers(0, 3, cbs);
    const UINT first = 256, rows = 336;
    if (look.part) ctx1->VSSetConstantBuffers1(1, 1, &large, &first, &rows);
    ctx->OMSetRenderTargets(4, rtv, dsv);
    const D3D11_VIEWPORT vp{look.asideX, look.asideY, static_cast<float>(kW), static_cast<float>(kH), 0, 1};
    ctx->RSSetViewports(1, &vp);
    ctx->VSSetShader(full, nullptr, 0);
    ctx->PSSetShader(nullptr, nullptr, 0);
    ctx->OMSetDepthStencilState(none, 8);
    ctx->DrawInstanced(3, 1, 0, 0);
    for (auto* t : rtv) ctx->ClearRenderTargetView(t, black);

    ctx->VSSetShader(look.elsewhere ? vsElsewhere : vs, nullptr, 0);
    ctx->PSSetShader(ps, nullptr, 0);
    ctx->OMSetDepthStencilState(solid, 0x05);
    if (look.gun) Gun(v, look);
    Box(0, -3, 60, 60, 0.5, 60, 0.05f, 0.06f, 0.08f);
    if (!look.map) {
      // a station's worth of thin things: masts, wires across them, lamps, a slanted truss
      for (int i = 0; i < 12; ++i) Box(-11 + i * 2.0, 1, 16 + (i % 4) * 5, 0.015 + 0.004 * i, 4, 0.02, 0.6f, 0.6f, 0.65f, 0.05 * i);
      for (int i = 0; i < 8; ++i) Box(0, -2 + i * 0.8, 24, 14, 0.012, 0.012, 0.9f, 0.7f, 0.4f, 0.03);
      for (int i = 0; i < 6; ++i) Box(-6 + i * 2.4, 2.5, 20, 0.05, 0.05, 0.05, 30, 28, 20);
      for (int i = 0; i < 6; ++i) Box(3 + i * 0.7, 0, 14, 0.03, 3, 0.03, 0.4f, 0.5f, 0.7f, 0.6);
      Box(-4, 0.5, 18, 1.5, 1.5, 1.5, 0.3f, 0.32f, 0.3f, 0.3);
      if (look.bar < 1e8) Box(look.bar, 0, 12, 0.4, 1.2, 0.1, 2, 0.2f, 0.2f);
      if (look.plants) Plants(0.05f, 0.15f, 0.2f);
      // the cockpit: fixed to the camera
      ctx->OMSetDepthStencilState(solid, 0x95);
      const View& s = look.ship ? *look.ship : v;
      const double cy = std::cos(s.yaw), sy = std::sin(s.yaw), cp = std::cos(s.pitch), sp = std::sin(s.pitch);
      for (int i = 0; i < 3; ++i) {
        const double a = -0.7 + i * 0.7, b = -0.45 + 0.02 * i, d = 1.2;
        Box(v.x + a * cy - b * sy * sp + d * sy * cp, v.y + b * cp + d * sp, v.z - a * sy - b * cy * sp + d * cy * cp, 0.02,
            0.3, 0.02, 0.12f, 0.1f, 0.08f, 0.35 * (i - 1));
      }
    }
    // light over the whole of it, then what glows
    ctx->OMSetRenderTargets(1, &rtv[3], dsv);
    const float factor[4] = {};
    ctx->OMSetBlendState(add, factor, ~0u);
    ctx->OMSetDepthStencilState(read, 4);
    ctx->PSSetShader(glow, nullptr, 0);
    if (!look.map) Box(2, 1, 22, 1.2, 0.03, 0.03, 0, 4, 6, 0.4);
    if (look.stars) {
      const float bright[16] = {0, 0, 0, 0, 0, 0, 0, 0, 20 * light, 20 * light, 20 * light, 1};
      ctx->UpdateSubresource(object, 0, nullptr, bright, 0, 0);
      ctx->VSSetShader(star, nullptr, 0);
      if (look.stars == Look::kNoCamera) {
        D3D11_BUFFER_DESC d{};
        frame->GetDesc(&d);
        ctx->UpdateSubresource(frame, 0, nullptr, std::vector<uint8_t>(d.ByteWidth).data(), 0, 0);
      }
      if (look.stars != Look::kOddStars) {
        ctx->DrawInstanced(6, 700, 0, 0);
      } else {
        SetCamera(v, 0.62);
        ctx->DrawIndexedInstanced(6, 700, 0, 0, 0);
      }
    }

    if (look.copies) {
      const StateMap before = look.state ? StateOf(ctx) : StateMap{};
      ctx->CopySubresourceRegion(copy, 0, 0, 0, 0, four[3], 0, nullptr);
      if (look.state) {
        const StateMap after = StateOf(ctx);
        for (const auto& [name, was] : before)
          if (after.at(name) != was && name != "viewports") changed += name + "; ";
        // its own shift is taken back with it: the game's viewport is there for the HUD
        std::vector<uint8_t> own(sizeof(vp));
        memcpy(own.data(), &vp, sizeof(vp));
        if (after.at("viewports") != own) changed += "viewports; ";
      }
      if (look.plants) {
        ctx->VSSetShader(vs, nullptr, 0);
        Plants(0.5f, 2, 2.5f);
      }
      ctx->OMSetBlendState(nullptr, factor, ~0u);
      ctx->OMSetDepthStencilState(none, 4);
      ctx->VSSetShader(hudVs, nullptr, 0);
      ctx->PSSetShader(hudPs, nullptr, 0);
      ctx->DrawIndexedInstanced(6, 1, 0, 0, 0);
    }
    ctx->OMSetRenderTargets(1, &quarterRtv, nullptr);
    ID3D11RasterizerState* now = nullptr;
    ctx->RSGetState(&now);
    if (now != rs) changed += "rasterizer after the scene; ";
    if (now) now->Release();
    const D3D11_VIEWPORT fourth{0, 0, kW / 4.0f, kH / 4.0f, 0, 1};
    ctx->RSSetViewports(1, &fourth);
    ctx->OMSetBlendState(nullptr, factor, ~0u);
    ctx->VSSetShader(full, nullptr, 0);
    ctx->PSSetShader(bloomPs, nullptr, 0);
    ctx->PSSetShaderResources(0, 1, &sceneSrv);
    ctx->DrawInstanced(3, 1, 0, 0);
  }

  static float Small(UINT v, int mantissa) {  // an unsigned 11 or 10 bit float
    const UINT e = v >> mantissa, m = v & ((1u << mantissa) - 1);
    if (e == 31) return m ? NAN : INFINITY;
    const float part = static_cast<float>(m) / static_cast<float>(1u << mantissa);
    return e ? std::ldexp(1.0f + part, static_cast<int>(e) - 15) : std::ldexp(part, -14);
  }
  Picture Read() {
    Picture out(kW * kH * 3);
    ctx->CopyResource(staging, four[3]);
    D3D11_MAPPED_SUBRESOURCE m{};
    if (FAILED(ctx->Map(staging, 0, D3D11_MAP_READ, 0, &m))) return out;
    for (UINT y = 0; y < kH; ++y) {
      const auto* row = reinterpret_cast<const UINT*>(static_cast<const uint8_t*>(m.pData) + static_cast<size_t>(y) * m.RowPitch);
      for (UINT x = 0; x < kW; ++x) {
        float* px = out.data() + (static_cast<size_t>(y) * kW + x) * 3;
        px[0] = Small(row[x] & 0x7FF, 6);
        px[1] = Small((row[x] >> 11) & 0x7FF, 6);
        px[2] = Small(row[x] >> 22, 5);
      }
    }
    ctx->Unmap(staging, 0);
    return out;
  }
  Picture Shot(const View& v, const Look& look = {}) {
    Draw(v, look);
    return Read();
  }
  // As the eye gets it after the game's exposure (about): what is compared.
  static float Seen(float c) { return c / (0.3f + c); }
  static void ToSeen(Picture& p, float light = 1) {
    for (float& c : p) c = Seen(c / light);
  }
  Picture Smooth(const View& v, Look look = {}) {
    Picture sum(kW * kH * 3, 0.0f);
    for (int i = 0; i < 16; ++i) {
      look.asideX = (static_cast<float>(i % 4) + 0.5f) / 4 - 0.5f;
      look.asideY = (static_cast<float>(i / 4) + 0.5f) / 4 - 0.5f;
      const Picture one = Shot(v, look);
      for (size_t k = 0; k < sum.size(); ++k) sum[k] += Seen(one[k] / look.light) / 16;
    }
    return sum;
  }
};

// How far two pictures are apart (root mean square), the HUD's corner left out.
double Apart(const SceneRig::Picture& a, const SceneRig::Picture& b) {
  double sum = 0;
  size_t n = 0;
  for (UINT y = 0; y < SceneRig::kH; ++y)
    for (UINT x = 0; x < SceneRig::kW; ++x) {
      if (x < 200 && y < 80) continue;
      for (int c = 0; c < 3; ++c) {
        const size_t k = (static_cast<size_t>(y) * SceneRig::kW + x) * 3 + c;
        sum += (static_cast<double>(a[k]) - b[k]) * (static_cast<double>(a[k]) - b[k]);
        ++n;
      }
    }
  return std::sqrt(sum / static_cast<double>(n));
}

// What crawls: how much the difference to the smooth picture changes from one frame to the next.
double Crawl(const SceneRig::Picture& a, const SceneRig::Picture& aTrue, const SceneRig::Picture& b,
             const SceneRig::Picture& bTrue) {
  SceneRig::Picture x(a.size()), y(a.size());
  for (size_t k = 0; k < a.size(); ++k) {
    x[k] = a[k] - aTrue[k];
    y[k] = b[k] - bTrue[k];
  }
  return Apart(x, y);
}

// What is left where the true picture is black all around: a trail behind something.
double Left(const SceneRig::Picture& a, const SceneRig::Picture& truth) {
  constexpr int kW = SceneRig::kW, kH = SceneRig::kH;
  double sum = 0;
  size_t n = 0;
  for (int y = 82; y < kH - 2; ++y)
    for (int x = 2; x < kW - 2; ++x) {
      bool black = true;
      for (int k = 0; black && k < 25; ++k) {
        const float* t = truth.data() + (static_cast<size_t>(y - 2 + k / 5) * kW + x - 2 + k % 5) * 3;
        black = t[0] + t[1] + t[2] < 1e-4f;
      }
      if (!black) continue;
      const float* p = a.data() + (static_cast<size_t>(y) * kW + x) * 3;
      sum += p[0] * p[0] + p[1] * p[1] + p[2] * p[2];
      ++n;
    }
  return n ? std::sqrt(sum / static_cast<double>(n)) : 0;
}

// How far a picture is from the true one inside its faces (where 5 x 5 pixels of that are alike), at the worst: the share
// of such pixels that are another colour there. An edge that is a little aside does not count.
double Patches(const SceneRig::Picture& a, const SceneRig::Picture& truth) {
  constexpr int kW = SceneRig::kW, kH = SceneRig::kH;
  size_t n = 0, other = 0;
  for (int y = 82; y < kH - 2; ++y)
    for (int x = 2; x < kW - 2; ++x) {
      const size_t at = (static_cast<size_t>(y) * kW + x) * 3;
      if (truth[at + 1] < 0.1f) continue;
      bool alike = true, same = true;
      for (int k = 0; alike && k < 25; ++k)
        for (int c = 0; c < 3; ++c)
          alike = alike && std::abs(truth[(static_cast<size_t>(y - 2 + k / 5) * kW + x - 2 + k % 5) * 3 + c] - truth[at + c]) < 0.01f;
      if (!alike) continue;
      for (int c = 0; c < 3; ++c) same = same && std::abs(a[at + c] - truth[at + c]) < 0.05f;
      ++n;
      other += !same;
    }
  return n ? static_cast<double>(other) / static_cast<double>(n) : 1;
}

enum Strength { kLight = 1, kNormal, kStrong };

void AaSwitch(const std::wstring& dir, bool on, Strength strength = kNormal) {
  std::string text = on ? "aa = 1\r\n" : "aa = 0\r\n";
  if (strength != kNormal) text += "strength = " + std::to_string(strength) + "\r\n";
  WriteFileBytes(dir + L"\\antialiasing.ini", text.data(), static_cast<DWORD>(text.size()));
  Sleep(1200);  // read every 300 ms
}

#ifdef AA_PICTURES
void SavePicture(const char* name, const SceneRig::Picture& p) {
  std::ofstream f(std::string(AA_PICTURES) + name + ".rgb", std::ios::binary);
  for (float c : p) {
    const auto b = static_cast<unsigned char>(std::clamp(std::pow(c, 0.6f) * 255.0f, 0.0f, 255.0f));
    f.write(reinterpret_cast<const char*>(&b), 1);
  }
}
#endif

struct Judged {
  double raw = 0, smooth = 0, rawCrawl = 0, crawl = 0, left = 0, patches = 0;
  SceneRig::Picture last;
};

// How much a pixel is another than the one beside it: a crisp picture has more of it.
double Crisp(const SceneRig::Picture& p) {
  SceneRig::Picture beside(p.begin() + 3, p.end());
  beside.insert(beside.end(), p.end() - 3, p.end());
  return Apart(p, beside);
}

// The same way through the scene three times: (`ship` gives the cockpit's own) as the game draws it, smoothed, and truly smooth.
template <typename Path>
Judged Judge(SceneRig& rig, const std::wstring& dir, const char* name, int warm, int frames, Path path,
             const SceneRig::View* ship = nullptr, std::initializer_list<Strength> strengths = {kNormal}, Judged* each = nullptr,
             SceneRig::Look look = {}) {
  look.ship = ship;
  using Pictures = std::vector<SceneRig::Picture>;
  Pictures raw, smooth, truth;
  for (int i = 0; i < frames; ++i) {
    raw.push_back(rig.Shot(path(warm + i), look));
    SceneRig::ToSeen(raw.back());
    truth.push_back(rig.Smooth(path(warm + i), look));
  }
  Judged j;
  for (const Strength strength : strengths) {
    AaSwitch(dir, true, strength);
    smooth.clear();
    for (int i = 0; i < warm + frames; ++i) {
      SceneRig::Picture p = rig.Shot(path(i), look);
      if (i < warm) continue;
      SceneRig::ToSeen(p);
      smooth.push_back(std::move(p));
    }
    j = {};
    for (int i = 0; i < frames; ++i) {
      j.raw += Apart(raw[i], truth[i]) / frames;
      j.smooth += Apart(smooth[i], truth[i]) / frames;
      j.left += Left(smooth[i], truth[i]) / frames;
      j.patches = (std::max)(j.patches, Patches(smooth[i], truth[i]));
      if (i) {
        j.rawCrawl += Crawl(raw[i], truth[i], raw[i - 1], truth[i - 1]) / (frames - 1);
        j.crawl += Crawl(smooth[i], truth[i], smooth[i - 1], truth[i - 1]) / (frames - 1);
      }
    }
    j.last = smooth.back();
    if (each) each[strength - 1] = j;
    std::printf("antialiasing, %s, strength %d: off by %.4f as the game draws it, %.4f smoothed; crawling %.4f and %.4f; trails %.4f\n",
                name, strength, j.raw, j.smooth, j.rawCrawl, j.crawl, j.left);
  }
  AaSwitch(dir, false);
#ifdef AA_PICTURES
  SavePicture((std::string(name) + "-raw").c_str(), raw.back());
  SavePicture((std::string(name) + "-aa").c_str(), smooth.back());
  SavePicture((std::string(name) + "-true").c_str(), truth.back());
#endif
  return j;
}

void AaTest(HMODULE hud, const std::wstring& dir) {
  AaSwitch(dir, false);
  SceneRig rig(hud);
  Check(rig.Ready(), "antialiasing: the test's scene");
  if (!rig.Ready()) return;
  using View = SceneRig::View;
  using Look = SceneRig::Look;
  constexpr double kPixel = 1.0 / (640 / 2 * 1.8305);  // a turn of about one pixel (the lens' width over 640 pixels)

  const View stand{0.3, 0.2, 0, 0.02, 0.01};
  const SceneRig::Picture before = rig.Shot(stand);

  Judged each[3];
  Judge(rig, dir, "still", 64, 5, [&](int) { return stand; }, nullptr, {kLight, kNormal, kStrong}, each);
  const Judged still = each[kNormal - 1];
  Check(each[2].crawl < still.crawl * 0.8 && still.crawl < each[0].crawl * 0.8, "antialiasing: the stronger, the steadier");
  // And each is another picture to the eye: off and on are about 0.04 apart.
  const double oneTwo = Apart(each[0].last, each[1].last), twoThree = Apart(each[1].last, each[2].last);
  const double crisp[3] = {Crisp(each[0].last), Crisp(each[1].last), Crisp(each[2].last)};
  std::printf("antialiasing: the strengths are %.4f and %.4f apart; crisp %.4f, %.4f, %.4f\n", oneTwo, twoThree, crisp[0], crisp[1], crisp[2]);
  Check(oneTwo > still.raw * 0.3 && twoThree > still.raw * 0.3, "antialiasing: a still view looks another at each strength");
  Check(crisp[1] < crisp[0] * 0.9 && crisp[2] < crisp[1] * 0.85, "antialiasing: the stronger, the softer");
  Check(still.smooth < still.raw * 0.35, "antialiasing: a still view is near the smooth picture");
  Check(still.crawl < still.raw * 0.1, "antialiasing: and stands still");
  const Judged slow = Judge(rig, dir, "slow", 40, 5, [&](int i) {
    return View{0.3 + 0.004 * i, 0.2, 0.01 * i, 0.02 + 0.3 * kPixel * i, 0.01 + 0.11 * kPixel * i};
  });
  Check(slow.smooth < slow.raw * 0.6 && slow.crawl < slow.rawCrawl * 0.5, "antialiasing: a slow turn: near it, crawls less than half");
  Judge(rig, dir, "a turn", 40, 4, [&](int i) {
    return View{0.3 + 0.02 * i, 0.2, 0.06 * i, -0.05 + 1.7 * kPixel * i, 0.01 + 0.6 * kPixel * i};
  }, nullptr, {kLight, kNormal, kStrong}, each);
  Check(each[kNormal - 1].smooth < each[kNormal - 1].raw * 0.68 && each[1].left < 0.002 && each[2].left < 0.002,
        "antialiasing: a turn: near it, and nothing trails");
  Judge(rig, dir, "fast", 40, 4, [&](int i) {
    return View{0.3 + 0.05 * i, 0.2, 0.2 * i, -0.1 + 5.3 * kPixel * i, 0.01 + 1.7 * kPixel * i};
  }, nullptr, {kNormal, kStrong}, each);
  const Judged fast = each[kNormal - 1];
  Check(fast.smooth < fast.raw * 0.95 && fast.crawl < fast.rawCrawl * 0.85, "antialiasing: a fast turn: no worse, crawls less");
  Check(each[1].left < 0.01 && each[2].left < 0.012, "antialiasing: what comes out from behind something near has no trail of it");

  const View ship{0.3, 0.2, 0, 0.02 + 0.4 * kPixel * 42, 0.01};
  const Judged about = Judge(rig, dir, "looking about", 40, 5, [&](int i) {
    return View{0.3, 0.2, 0, 0.02 + 0.4 * kPixel * i, 0.01};
  }, &ship);
  Check(about.smooth < about.raw * 0.65 && about.crawl < about.rawCrawl * 0.5,
        "antialiasing: looking about in the cockpit: near it, crawls less than half");

  // On foot, turning: neither the gun in the hands nor the stars behind it leave a row of copies. The gun has a lens of
  // its own and comes first; then the stars have one, and are drawn in another way than the game's.
  Look walk;
  walk.copies = false;
  walk.gun = Look::kOwnLens;
  walk.stars = Look::kStars;
  Judge(rig, dir, "on foot", 40, 3, [&](int i) {
    return View{0.3, 0.2, 0, -0.1 + 3 * kPixel * i, 0.05 + 0.6 * kPixel * i};
  }, nullptr, {kNormal, kStrong}, each, walk);
  Check(each[1].left < 0.001 && each[2].left < 0.001, "antialiasing: on foot nothing trails, not the gun and not the stars");
  Check(each[1].smooth < each[1].raw * 0.75, "antialiasing: and it is near the smooth picture");
  walk.gun = Look::kSameLens;
  walk.stars = Look::kOddStars;
  Judge(rig, dir, "stars of another lens", 40, 3, [&](int i) {
    return View{0.3, 0.2, 0, -0.1 + 3 * kPixel * i, 0.55 + 0.6 * kPixel * i};
  }, nullptr, {kNormal, kStrong}, each, walk);
  Check(each[1].left < 0.001 && each[2].left < 0.001, "antialiasing: nor do stars it looks for in the wrong place");
  Look odd;
  odd.stars = Look::kNoCamera;
  const Judged without = Judge(rig, dir, "no camera with the sky", 40, 5, [&](int) { return stand; }, nullptr, {kNormal}, each, odd);
  Check(without.smooth < without.raw * 0.35, "antialiasing: something without a camera where the stars come: smoothed all the same");

  // A second layer on what is there already, drawn after the copy, where nothing is moved aside any more: whole on every face.
  Look planted;
  planted.plants = true;
  Judge(rig, dir, "a second layer", 40, 8, [&](int i) {
    return View{0.3 + 0.01 * i, 0.2, 0, 0.02 + 0.3 * kPixel * i, 0.01};
  }, nullptr, {kLight, kNormal, kStrong}, each, planted);
  const double patches = (std::max)({each[0].patches, each[1].patches, each[2].patches});
  std::printf("antialiasing: of a second layer's faces %.2f %% are another colour at the worst\n", patches * 100);
  Check(patches < 0.01, "antialiasing: a second layer, drawn after it, is whole on every face");

  // The HUD's corner is drawn after it: the same to the last bit. The rest of the state is as the game had it.
  AaSwitch(dir, true);
  for (int i = 0; i < 20; ++i) rig.Shot(stand);
  Look asked;
  asked.state = true;
  const SceneRig::Picture on = rig.Shot(stand, asked);
  std::printf("antialiasing: the game's state changed: %s\n", rig.changed.empty() ? "nothing" : rig.changed.c_str());
  Check(rig.changed.empty(), "antialiasing: the game's state is as it was after it");
  bool hudSame = true;
  for (UINT y = 20; y < 70; ++y)
    for (UINT x = 34; x < 126; ++x)
      for (int c = 0; c < 3; ++c) hudSame = hudSame && on[(y * 640 + x) * 3 + c] == before[(y * 640 + x) * 3 + c];
  Check(hudSame, "antialiasing: the HUD is drawn over it, untouched");
  Check(Apart(on, before) > 0.001, "antialiasing: the scene is another than without it");

  // Another place at once: nothing of the old one is left in it.
  const View other{6, 1.5, 4, -0.5, 0.05};
  SceneRig::Picture cut = rig.Shot(other), otherTruth;
  SceneRig::ToSeen(cut);
  // A bar that moves on its own: where it was, the scene is back.
  Look moving;
  SceneRig::Picture passed;
  for (int i = 0; i < 40; ++i) {
    moving.bar = -4 + 0.12 * i;
    passed = rig.Shot(stand, moving);
  }
  SceneRig::ToSeen(passed);
  // On foot no copy comes: bloom's first step ends the scene.
  Look onFoot;
  onFoot.copies = false;
  SceneRig::Picture foot;
  for (int i = 0; i < 40; ++i) foot = rig.Shot(stand, onFoot);
  SceneRig::ToSeen(foot);
  // Its constants as a part of a larger buffer: the camera is read from there.
  Look inPart;
  inPart.part = true;
  SceneRig::Picture parted;
  for (int i = 0; i < 40; ++i) parted = rig.Shot(View{0.3, 0.2, 0, 0.02 + 0.3 * kPixel * i, 0.01}, inPart);
  SceneRig::ToSeen(parted);
  // Out of the dark (black for a while) into a dim scene.
  Look black, dim;
  black.light = 0;
  dim.light = 0.02f;
  for (int i = 0; i < 6; ++i) rig.Shot(stand, black);
  SceneRig::Picture dimmed;
  for (int i = 0; i < 40; ++i) dimmed = rig.Shot(stand, dim);
  SceneRig::ToSeen(dimmed, dim.light);
  // A map: left alone.
  Look map;
  map.map = true;
  SceneRig::Picture mapOn;
  for (int i = 0; i < 6; ++i) mapOn = rig.Shot(stand, map);
  // The camera is not where it was (a new version of the game): it rests, and the frames are the game's own.
  Look lost;
  lost.elsewhere = true;
  for (int i = 0; i < 12; ++i) rig.Shot(stand, lost);
  bool own = true;
  for (int i = 0; i < 6; ++i) own = own && rig.Shot(stand, lost) == before;
  Check(own, "antialiasing: without the game's camera the frames are left as the game draws them");
  // EDAA comes into the game while it is on (any DLL under its name), and is there when it is switched on.
  const std::wstring edaa = dir + L"\\EDAA.addon64";
  wchar_t any[MAX_PATH];
  GetSystemDirectoryW(any, MAX_PATH);
  const bool copied = CopyFileW((std::wstring(any) + L"\\version.dll").c_str(), edaa.c_str(), FALSE) != FALSE;
  HMODULE edaaDll = copied ? LoadLibraryW(edaa.c_str()) : nullptr;
  Sleep(700);
  rig.Shot(stand);
  Check(edaaDll && rig.Shot(stand) == before, "antialiasing: goes off when EDAA comes into the game");
  AaSwitch(dir, false);
  AaSwitch(dir, true);
  rig.Shot(stand);
  Check(edaaDll && rig.Shot(stand) == before, "antialiasing: and stays off beside it");
  if (edaaDll) FreeLibrary(edaaDll);
  AaSwitch(dir, false);
  AaSwitch(dir, true);
  for (int i = 0; i < 20; ++i) rig.Shot(stand);
  Check(rig.Shot(stand) != before, "antialiasing: without EDAA it comes on again");
  // The bar again at each strength: what it leaves behind.
  double trail[3];
  for (const Strength s : {kLight, kNormal, kStrong}) {
    AaSwitch(dir, true, s);
    for (int i = 0; i < 40; ++i) {
      moving.bar = -4 + 0.12 * i;
      passed = rig.Shot(stand, moving);
    }
    SceneRig::ToSeen(passed);
    AaSwitch(dir, false);
    trail[s - 1] = Left(passed, rig.Smooth(stand, moving));
  }
  std::printf("antialiasing: a bar passing leaves %.4f, %.4f, %.4f\n", trail[0], trail[1], trail[2]);
  Check((std::max)({trail[0], trail[1], trail[2]}) < 0.006, "antialiasing: nor has what a passing thing uncovers");

  const SceneRig::Picture after = rig.Shot(stand);
  Check(after == before, "antialiasing: switched off, the game's picture is the same to the last bit");
  Check(mapOn == rig.Shot(stand, map), "antialiasing: a map is left alone");
  otherTruth = rig.Smooth(other);
  // Its first frame there is a single one, drawn aside: as far off as such a one can be, and no further.
  double alone = 0;
  for (int i = 0; i < 4; ++i) {
    Look aside;
    aside.asideX = i & 1 ? 0.45f : -0.45f;
    aside.asideY = i & 2 ? 0.45f : -0.45f;
    SceneRig::Picture one = rig.Shot(other, aside);
    SceneRig::ToSeen(one);
    alone = (std::max)(alone, Apart(one, otherTruth));
  }
  std::printf("antialiasing: another place: off by %.4f, a single frame up to %.4f\n", Apart(cut, otherTruth), alone);
  Check(Apart(cut, otherTruth) < alone, "antialiasing: another place at once: nothing left of the old one");
  const View partView{0.3, 0.2, 0, 0.02 + 0.3 * kPixel * 39, 0.01};
  const SceneRig::Picture partTruth = rig.Smooth(partView);
  SceneRig::Picture partRaw = rig.Shot(partView);
  SceneRig::ToSeen(partRaw);
  std::printf("antialiasing: the camera in a larger buffer: off by %.4f, without it %.4f\n", Apart(parted, partTruth), Apart(partRaw, partTruth));
  Check(Apart(parted, partTruth) < Apart(partRaw, partTruth) * 0.65, "antialiasing: finds the camera in a part of a larger buffer");
  const SceneRig::Picture dimTruth = rig.Smooth(stand, dim);
  SceneRig::Picture dimRaw = rig.Shot(stand, dim);
  SceneRig::ToSeen(dimRaw, dim.light);
  std::printf("antialiasing: a dim scene after the dark: off by %.4f, without it %.4f\n", Apart(dimmed, dimTruth), Apart(dimRaw, dimTruth));
  Check(Apart(dimmed, dimTruth) < Apart(dimRaw, dimTruth) * 0.4, "antialiasing: a dim scene after the dark is near the smooth picture");
  SceneRig::Picture passedRaw = rig.Shot(stand, moving);
  SceneRig::ToSeen(passedRaw);
  const SceneRig::Picture passedTruth = rig.Smooth(stand, moving);
  std::printf("antialiasing: a bar passing: off by %.4f, without it %.4f\n", Apart(passed, passedTruth), Apart(passedRaw, passedTruth));
  Check(Apart(passed, passedTruth) < Apart(passedRaw, passedTruth) * 0.8, "antialiasing: something moving on its own leaves no trail");
  const SceneRig::Picture footTruth = rig.Smooth(stand, onFoot);
  SceneRig::Picture footRaw = rig.Shot(stand, onFoot);
  SceneRig::ToSeen(footRaw);
  Check(Apart(foot, footTruth) < Apart(footRaw, footTruth) * 0.4, "antialiasing: a scene without a copy is smoothed too");
#ifdef AA_PICTURES
  SavePicture("bar-aa", passed);
  SavePicture("bar-true", passedTruth);
  SavePicture("cut-aa", cut);
  SavePicture("cut-true", otherTruth);
#endif
}

// A HUD slot on the screen, as on foot (src/screen.h), on a swap chain of its own: a scene with a depth buffer in a
// smaller target, then the suit's HUD element by element, each drawn into a picture first and from there over the
// finished frame. Included by selftest.cpp inside its namespace, after giants_test.h.
#pragma once

const char kFlatPs[] =
    "cbuffer C : register(b0) { float4 c; };\n"
    "float4 main(float4 pos : SV_Position) : SV_Target { return c; }\n";
const char kPanelAgainVs[] =
    "float4 main(uint id : SV_VertexID) : SV_Position {\n"
    "  return float4(float2((id << 1) & 2, id & 2) * 2 - 1, 0.25, 1);\n"
    "}\n";

struct ScreenRig {
  ID3D11Device* dev;
  ID3D11DeviceContext* ctx;
  ID3D11VertexShader* vs;  // a full-screen triangle
  ID3D11RasterizerState* rs;
};

void ScreenTest(const ScreenRig& rig, const std::wstring& dir) {
  const auto [dev, ctx, vs, rs] = rig;
  constexpr UINT W = 320, H = 180;
  HWND wnd = CreateWindowExW(0, L"edexo-hud-selftest", L"edexo-hud screen", WS_OVERLAPPEDWINDOW, 0, 0, 64, 64, nullptr, nullptr, GetModuleHandleW(nullptr), nullptr);  // never shown
  IDXGIDevice* dx = nullptr;
  IDXGIAdapter* card = nullptr;
  IDXGIFactory* factory = nullptr;
  IDXGISwapChain* swap = nullptr;
  dev->QueryInterface(IID_PPV_ARGS(&dx));
  if (dx) dx->GetAdapter(&card);
  if (card) card->GetParent(IID_PPV_ARGS(&factory));
  DXGI_SWAP_CHAIN_DESC sd{};
  sd.BufferDesc.Width = W;
  sd.BufferDesc.Height = H;
  sd.BufferDesc.Format = DXGI_FORMAT_R8G8B8A8_UNORM;
  sd.SampleDesc.Count = 1;
  sd.BufferUsage = DXGI_USAGE_RENDER_TARGET_OUTPUT;
  sd.BufferCount = 2;
  sd.OutputWindow = wnd;
  sd.Windowed = TRUE;
  sd.SwapEffect = DXGI_SWAP_EFFECT_FLIP_DISCARD;
  if (factory) factory->CreateSwapChain(dev, &sd, &swap);
  ID3D11Texture2D* bb = nullptr;
  ID3D11RenderTargetView* bbv = nullptr;
  if (swap) swap->GetBuffer(0, IID_PPV_ARGS(&bb));
  if (bb) dev->CreateRenderTargetView(bb, nullptr, &bbv);

  auto target = [&](UINT w, UINT h, DXGI_FORMAT f, UINT bind) {
    D3D11_TEXTURE2D_DESC d{};
    d.Width = w, d.Height = h;
    d.MipLevels = d.ArraySize = 1;
    d.Format = f;
    d.SampleDesc.Count = 1;
    d.BindFlags = bind;
    ID3D11Texture2D* t = nullptr;
    dev->CreateTexture2D(&d, nullptr, &t);
    return t;
  };
  ID3D11Texture2D* const scene = target(W * 85 / 100, H * 85 / 100, DXGI_FORMAT_R11G11B10_FLOAT, D3D11_BIND_RENDER_TARGET);
  ID3D11Texture2D* const depth = target(W * 85 / 100, H * 85 / 100, DXGI_FORMAT_D32_FLOAT, D3D11_BIND_DEPTH_STENCIL);
  ID3D11Texture2D* const element = target(128, 128, DXGI_FORMAT_R8G8B8A8_UNORM, D3D11_BIND_RENDER_TARGET);
  ID3D11RenderTargetView *sceneV = nullptr, *elementV = nullptr;
  ID3D11DepthStencilView* depthV = nullptr;
  if (scene) dev->CreateRenderTargetView(scene, nullptr, &sceneV);
  if (element) dev->CreateRenderTargetView(element, nullptr, &elementV);
  if (depth) dev->CreateDepthStencilView(depth, nullptr, &depthV);
  ID3DBlob *flat = Compile(kFlatPs, "ps_5_0"), *again = Compile(kPanelAgainVs, "vs_5_0");
  ID3D11PixelShader* ps = nullptr;
  ID3D11VertexShader* panelVs = nullptr;
  if (flat) dev->CreatePixelShader(flat->GetBufferPointer(), flat->GetBufferSize(), nullptr, &ps);
  if (again) dev->CreateVertexShader(again->GetBufferPointer(), again->GetBufferSize(), nullptr, &panelVs);
  D3D11_BUFFER_DESC cd{};
  cd.ByteWidth = 16;
  cd.BindFlags = D3D11_BIND_CONSTANT_BUFFER;
  ID3D11Buffer* colour = nullptr;
  dev->CreateBuffer(&cd, nullptr, &colour);
  D3D11_BLEND_DESC bd{};
  auto& over = bd.RenderTarget[0];
  over.BlendEnable = TRUE;
  over.SrcBlend = over.SrcBlendAlpha = D3D11_BLEND_SRC_ALPHA;
  over.DestBlend = over.DestBlendAlpha = D3D11_BLEND_INV_SRC_ALPHA;
  over.BlendOp = over.BlendOpAlpha = D3D11_BLEND_OP_ADD;
  over.RenderTargetWriteMask = D3D11_COLOR_WRITE_ENABLE_ALL;
  ID3D11BlendState* blend = nullptr;
  dev->CreateBlendState(&bd, &blend);
  ID3D11ShaderResourceView* const surface = Texture(dev, 2200, 1800, true);
  Check(bbv && sceneV && elementV && depthV && ps && panelVs && colour && blend && surface, "screen: the test's swap chain, targets and shaders");
  if (!bbv || !sceneV || !elementV || !depthV || !ps || !panelVs || !colour || !blend || !surface) return;

  // One picture of the game's: grey, a white corner drawn by a last pass that mixes nothing (0, 160), then the suit's HUD:
  // a white element in the HUD's own top left corner, and after one more element's picture a blue one at the left edge.
  struct Kind {
    UINT draws = 20;
    bool depth = true, hud = true;
  };
  auto paint = [&](float r, float g, float b) {
    const float c[4] = {r, g, b, 1};
    ctx->UpdateSubresource(colour, 0, nullptr, c, 0, 0);
  };
  auto at = [&](UINT x, UINT y, UINT w, UINT h) {
    const D3D11_VIEWPORT vp{static_cast<float>(x), static_cast<float>(y), static_cast<float>(w), static_cast<float>(h), 0, 1};
    ctx->RSSetViewports(1, &vp);
  };
  UINT boxX = 256, boxY = 18;
  auto frame = [&](Kind kind) {
    ctx->RSSetState(rs);
    ctx->IASetInputLayout(nullptr);
    ctx->IASetPrimitiveTopology(D3D11_PRIMITIVE_TOPOLOGY_TRIANGLELIST);
    ctx->VSSetShader(vs, nullptr, 0);
    ctx->PSSetShader(ps, nullptr, 0);
    ctx->PSSetConstantBuffers(0, 1, &colour);
    ctx->OMSetBlendState(nullptr, nullptr, 0xFFFFFFFF);
    ctx->OMSetRenderTargets(1, &sceneV, kind.depth ? depthV : nullptr);
    at(0, 0, W * 85 / 100, H * 85 / 100);
    for (UINT i = 0; i < kind.draws; ++i) ctx->Draw(3, 0);
    const float grey[4] = {64 / 255.0f, 64 / 255.0f, 64 / 255.0f, 1};
    ctx->ClearRenderTargetView(bbv, grey);
    ctx->OMSetRenderTargets(1, &bbv, nullptr);
    at(0, 160, 20, 20);
    paint(1, 1, 1);
    ctx->Draw(3, 0);
    if (!kind.hud) return;
    auto shown = [&](UINT x, UINT y, float r, float g, float b) {
      ctx->OMSetRenderTargets(1, &elementV, nullptr);
      ctx->OMSetBlendState(blend, nullptr, 0xFFFFFFFF);
      at(0, 0, 128, 128);
      ctx->Draw(3, 0);
      ctx->OMSetRenderTargets(1, &bbv, nullptr);
      at(x, y, 16, 16);
      paint(r, g, b);
      ctx->Draw(3, 0);
    };
    shown(boxX, boxY, 1, 1, 1);
    shown(0, 0, 0, 0, 1);
  };
  auto px = [&](UINT x, UINT y) { return Pixel(dev, ctx, bb, x, y); };
  auto write = [&](const std::string& lines) {
    const std::string text = "overlay = 1\r\nplace = panel\r\nshadow = 0\r\nsurface = screen\r\n" + lines;
    WriteFileBytes(dir + L"\\edexo_hud.ini", text.data(), static_cast<DWORD>(text.size()));
  };
  auto until = [&](UINT x, UINT y, UINT want) {
    for (const ULONGLONG from = GetTickCount64(); GetTickCount64() - from < kWaitMs; Sleep(5)) {
      frame({});
      const bool there = Near(px(x, y), want);
      swap->Present(0, 0);
      if (there) return true;
    }
    return false;
  };
  constexpr UINT kGrey = 0xFF404040, kRed = 0xFF0000FF, kWhite = 0xFFFFFFFF;

  // A fifth of the width: 64 pixels, flush with the right edge, from y 18 (x 256..320, y 18..82).
  write("rect = 1 0.1 0.2 1\r\nimage = test.bmp\r\n");
  const bool came = until(290, 50, kRed);
  frame({});
  std::printf("screen: ours %08X %08X, left of it %08X, below %08X, the game's over it %08X, beside that %08X, its others %08X %08X\n", px(290, 50), px(317, 79),
              px(252, 50), px(290, 86), px(264, 26), px(276, 26), px(8, 8), px(10, 170));
  Check(came && Near(px(290, 50), kRed) && Near(px(317, 79), kRed), "screen: the slot is on the finished picture, flush with the right edge");
  Check(Near(px(252, 50), kGrey) && Near(px(290, 86), kGrey), "screen: only where it is set, in the picture's own shape");
  Check(Near(px(264, 26), kWhite) && Near(px(276, 26), kRed), "screen: behind the suit's HUD, which is drawn as if ours was not there");
  Check(Near(px(8, 8), 0xFFFF0000) && Near(px(10, 170), kWhite), "screen: the game's other draws are where they were");

  int without = 0;
  for (int i = 0; i < 40; ++i) {
    frame({});
    if (!Near(px(290, 50), kRed)) ++without;
    swap->Present(0, 0);
  }
  Check(!without, "screen: in every frame");

  frame({0});
  const UINT noScene = px(290, 50);
  for (int i = 0; i < 3; ++i) frame({20, false});
  const UINT noDepth = px(290, 50);
  frame({20, true, false});
  const UINT noHud = px(290, 50);
  frame({0});
  const UINT late = px(290, 50);
  std::printf("screen: no scene before it %08X, no depth %08X, none of the suit's HUD %08X, and that later %08X\n", noScene, noDepth, noHud, late);
  Check(Near(noScene, kGrey) && Near(noDepth, kGrey), "screen: not where no scene was drawn before");
  Check(Near(noHud, kGrey) && Near(late, kRed), "screen: waits for the first of the suit's HUD, past a pass that mixes nothing");

  // Half clear: 160 once, 207 drawn twice.
  write("rect = 1 0.1 0.2 1\r\nopacity = 0.5\r\nimage = test.bmp\r\n");
  Check(until(290, 50, 0xFF2020A0), "screen: once a frame, though the game comes back to its buffer for every element");

  write("rect = 0.5 0.5 0.3 0.2\r\nimage = test.bmp\r\n");  // 96 wide, 36 of 96 high: x 112..208, y 90..126
  Check(until(160, 108, kRed) && (frame({}), Near(px(160, 129), kGrey)) && Near(px(109, 108), kGrey) && Near(px(204, 108), kRed),
        "screen: in the middle, cut at its height limit");

  // Its width to the pixel in the file EDEXO reads, and for a change of two pixels too.
  auto said = [&](const char* width) {
    for (const ULONGLONG from = GetTickCount64(); GetTickCount64() - from < kWaitMs; Sleep(50)) {
      frame({});
      swap->Present(0, 0);
      std::ifstream f(dir + L"\\edexo_hud.seen");
      std::stringstream all;
      all << f.rdbuf();
      if (all.str().find(width) != std::string::npos) return true;
    }
    return false;
  };
  Check(said("slot1 = 96\n"), "screen: EDEXO is told how wide it is");
  write("rect = 0.5 0.5 0.306 1\r\nimage = test.bmp\r\n");
  Check(said("slot1 = 98\n") && said("slot1.tall = 918\n"), "screen: to the pixel, and how tall it can be");

  // 64 columns on a place 65 wide: drawn as they are, each its own pixel.
  WriteStripesBmp(dir + L"\\stripes.bmp");
  write("rect = 1 0.1 0.2031 1\r\nimage = stripes.bmp\r\n");
  until(300, 50, kWhite);
  frame({});
  int blurred = 0;
  for (UINT x = 280; x < 310; ++x) {
    const UINT c = px(x, 50);
    if (!Near(c, kWhite) && !Near(c, 0xFF000000)) ++blurred;
  }
  std::printf("screen: columns %08X %08X %08X, %d of 30 between the two\n", px(300, 50), px(301, 50), px(302, 50), blurred);
  Check(!blurred && !Near(px(300, 50), px(301, 50)), "screen: a picture as wide as its place, all but a little, stays sharp");

  write("rect = 1 0.1 0.2 1\r\nimage = test.bmp\r\n");
  until(290, 50, kRed);

  // A screen of 16:10: the pictures a pass over all of it reads have a panel's shape, and are none.
  {
    ID3D11ShaderResourceView *const wide = Texture(dev, 1280, 800, true), *const no = nullptr;
    ID3D11VertexShader* passVs = nullptr;
    ID3DBlob* pass = Compile(kPanelAgainVs, "vs_5_0");
    if (pass) dev->CreateVertexShader(pass->GetBufferPointer(), pass->GetBufferSize(), nullptr, &passVs);
    bool all = wide && passVs;
    for (int i = 0; all && i < 5; ++i) {
      ctx->OMSetRenderTargets(1, &sceneV, nullptr);
      ctx->IASetInputLayout(nullptr);
      ctx->VSSetShader(passVs, nullptr, 0);
      ctx->PSSetShaderResources(2, 1, &wide);
      ctx->Draw(3, 0);
      ctx->PSSetShaderResources(2, 1, &no);
      frame({});
      all = Near(px(290, 50), kRed);
    }
    Check(all, "screen: on a 16:10 screen too, where the game's own pictures are shaped like a panel");
    for (IUnknown* u : std::initializer_list<IUnknown*>{pass, passVs, wide})
      if (u) u->Release();
  }

  // In the cockpit its panels are drawn: nothing on the screen then.
  ctx->VSSetShader(panelVs, nullptr, 0);
  LikeAPanel(dev, ctx);
  ctx->PSSetShaderResources(2, 1, &surface);
  ctx->OMSetRenderTargets(1, &sceneV, depthV);
  ctx->Draw(3, 0);
  ID3D11ShaderResourceView* none = nullptr;
  ctx->PSSetShaderResources(2, 1, &none);
  frame({});
  const UINT cockpit = px(290, 50);
  Sleep(600);
  frame({});
  std::printf("screen: with a cockpit panel drawn %08X, half a second after the last %08X\n", cockpit, px(290, 50));
  Check(Near(cockpit, kGrey) && Near(px(290, 50), kRed), "screen: not while the cockpit's panels are drawn");

  const std::string cockpitIni = "overlay = 1\r\nplace = panel\r\nshadow = 0\r\nsurface = 2200x1800\r\nrect = 1 0.1 0.2 1\r\nimage = test.bmp\r\n";
  WriteFileBytes(dir + L"\\edexo_hud.ini", cockpitIni.data(), static_cast<DWORD>(cockpitIni.size()));
  Check(until(290, 50, kGrey), "screen: gone with a slot set on a cockpit panel");

  // Two slots from EDEXO: green at the left edge, red in the middle with the outline; then out of the way and back.
  {
    wchar_t pipeName[96] = {};
    GetEnvironmentVariableW(L"EDEXO_HUD_PIPE", pipeName, 96);
    SlotPipe sp;
    sp.done = CreateEventW(nullptr, TRUE, FALSE, nullptr);
    for (HANDLE* e : {&sp.away, &sp.back, &sp.size, &sp.sweep, &sp.part, &sp.many}) *e = CreateEventW(nullptr, FALSE, FALSE, nullptr);
    sp.pipe = CreateNamedPipeW(pipeName, PIPE_ACCESS_DUPLEX, PIPE_TYPE_BYTE | PIPE_WAIT, 1, 1 << 20, 1 << 16, 0, nullptr);
    HANDLE th = CreateThread(nullptr, 0, &SlotPipeServer, &sp, 0, nullptr);
    boxX = 300, boxY = 150;
    write("rect = 0 0.5 0.2 1\r\nimage = live\r\nslotmode = 1\r\nedit = 2\r\nslot2.surface = screen\r\nslot2.shadow = 0\r\nslot2.rect = 0.5 0.5 0.2 1\r\n");
    const bool both = until(32, 106, 0xFF00FF00) && until(160, 106, kRed);
    frame({});
    int dashes = 0;
    for (UINT x = 140; x < 180; ++x) dashes += Near(px(x, 91), 0xFF4DFF26) ? 1 : 0;
    std::printf("screen: two slots %08X %08X, %d of 40 pixels of the edge in the outline's green\n", px(32, 106), px(160, 106), dashes);
    Check(both, "screen: two slots, each at its own place");
    Check(dashes >= 16 && dashes <= 24, "screen: the slot being edited has its outline");
    SetEvent(sp.away);
    Check(until(32, 106, kGrey) && until(160, 106, kGrey), "screen: out of the way when EDEXO says so");
    SetEvent(sp.back);
    Check(until(32, 106, 0xFF00FF00), "screen: and back");
    SetEvent(sp.done);
    if (th) WaitForSingleObject(th, kWaitMs), CloseHandle(th);
    for (HANDLE e : {sp.done, sp.away, sp.back, sp.size, sp.sweep, sp.part, sp.many}) CloseHandle(e);
    CloseHandle(sp.pipe);
  }

  const char back[] = "overlay = 1\r\nsurface = 2200x1800\r\nrect = 0.25 0.25 0.5 0.5\r\nimage = test.bmp\r\n";
  WriteFileBytes(dir + L"\\edexo_hud.ini", back, sizeof(back) - 1);
  ctx->ClearState();
  for (IUnknown* u : std::initializer_list<IUnknown*>{surface, blend, colour, panelVs, ps, depthV, elementV, sceneV, element, depth, scene, bbv, bb}) u->Release();
  if (flat) flat->Release();
  if (again) again->Release();
  ctx->Flush();
  for (IUnknown* u : std::initializer_list<IUnknown*>{swap, factory, card, dx}) u->Release();
  DestroyWindow(wnd);
}

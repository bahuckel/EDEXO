// The game's HUD handed to EDEXO's reader (src/hudread.h), with the test in EDEXO's place at the pipe. Included by
// selftest.cpp inside its namespace, after behind_test.h.
#pragma once

struct ReadPicture {
  UINT kind = 0, x = 0, y = 0, w = 0, h = 0, screenW = 0, screenH = 0, ageUs = 0, bytes = 0;
  std::vector<unsigned char> px;  // kind 0: one byte a pixel, kind 1: three
  const unsigned char* At(UINT px_, UINT py) const { return &px[(static_cast<size_t>(py - y) * w + (px_ - x)) * (kind ? 3 : 1)]; }
};

// EDEXO's end: asks for both kinds every `everyMs` and keeps the last picture of each.
struct ReadEnd {
  HANDLE pipe = INVALID_HANDLE_VALUE, thread = nullptr;
  volatile LONG everyMs = 20, asked = 0, hello = 0, bad = 0, stop = 0;
  volatile LONG got[2] = {}, oldestMs = 0;
  SRWLOCK lock = SRWLOCK_INIT;
  ReadPicture last[2];

  static bool All(HANDLE h, void* to, DWORD n) {
    auto* p = static_cast<unsigned char*>(to);
    while (n) {
      DWORD had = 0;
      if (!ReadFile(h, p, n, &had, nullptr) || !had) return false;
      p += had;
      n -= had;
    }
    return true;
  }
  // The runs undone; false: they do not make up the picture.
  static bool Unpack(const std::vector<unsigned char>& in, ReadPicture& p) {
    const size_t each = p.kind ? 3 : 1, full = static_cast<size_t>(p.w) * p.h;
    p.px.assign(full * each, 0);
    size_t at = 0;
    for (size_t i = 0; i + 4 <= in.size();) {
      const size_t dark = in[i] | in[i + 1] << 8, lit = in[i + 2] | in[i + 3] << 8;
      i += 4;
      at += dark;
      if (at + lit > full || i + lit * each > in.size()) return false;
      memcpy(p.px.data() + at * each, in.data() + i, lit * each);
      at += lit;
      i += lit * each;
    }
    return at == full;
  }
  static DWORD WINAPI Run(void* self) {
    auto& e = *static_cast<ReadEnd*>(self);
    if (!ConnectNamedPipe(e.pipe, nullptr) && GetLastError() != ERROR_PIPE_CONNECTED) return 0;
    UINT hi[2] = {};
    if (!All(e.pipe, hi, sizeof(hi)) || hi[0] != 0x52445845 || hi[1] != 1) InterlockedIncrement(&e.bad);
    InterlockedIncrement(&e.hello);
    while (!e.stop) {
      if (const LONG now = e.everyMs; now != e.asked) {
        struct {
          UINT magic = 0x51445845, version = 1;
          struct {
            UINT every;
            INT box[4];
          } want[2];
        } ask;
        ask.want[0] = {static_cast<UINT>(now), {-2500, 0, 5000, 7500}};  // of a square screen of 256: x 64..256, y 0..192
        ask.want[1] = {static_cast<UINT>(now), {-20000, 2500, 20000, 20000}};  // wider than it is: all of it across, y 64..256
        DWORD wrote = 0;
        WriteFile(e.pipe, &ask, sizeof(ask), &wrote, nullptr);
        InterlockedExchange(&e.asked, now);
      }
      DWORD there = 0;
      if (!PeekNamedPipe(e.pipe, nullptr, 0, nullptr, &there, nullptr)) break;
      if (!there) {
        Sleep(2);
        continue;
      }
      UINT h[12];
      if (!All(e.pipe, h, sizeof(h))) break;
      std::vector<unsigned char> in(h[3]);
      if (h[0] != 0x50445845 || h[1] != 1 || h[2] > 1 || h[3] > 1 << 24 || !All(e.pipe, in.data(), h[3])) {
        InterlockedIncrement(&e.bad);
        break;
      }
      ReadPicture p;
      p.kind = h[2], p.bytes = h[3], p.x = h[4], p.y = h[5], p.w = h[6], p.h = h[7], p.screenW = h[8], p.screenH = h[9], p.ageUs = h[10];
      if (!Unpack(in, p)) InterlockedIncrement(&e.bad);
      if (static_cast<LONG>(p.ageUs / 1000) > e.oldestMs) InterlockedExchange(&e.oldestMs, static_cast<LONG>(p.ageUs / 1000));
      AcquireSRWLockExclusive(&e.lock);
      std::swap(e.last[p.kind], p);
      ReleaseSRWLockExclusive(&e.lock);
      InterlockedIncrement(&e.got[h[2]]);
    }
    return 0;
  }
  ReadEnd() {
    wchar_t name[96] = {};
    GetEnvironmentVariableW(L"EDEXO_HUD_READ_PIPE", name, 96);
    pipe = CreateNamedPipeW(name, PIPE_ACCESS_DUPLEX, PIPE_TYPE_BYTE | PIPE_WAIT, 1, 1 << 16, 1 << 20, 0, nullptr);
    thread = CreateThread(nullptr, 0, &Run, this, 0, nullptr);
  }
  ~ReadEnd() {
    InterlockedExchange(&stop, 1);
    CancelSynchronousIo(thread);
    if (thread) WaitForSingleObject(thread, kWaitMs), CloseHandle(thread);
    DisconnectNamedPipe(pipe);
    CloseHandle(pipe);
  }
  ReadEnd(const ReadEnd&) = delete;
  ReadEnd& operator=(const ReadEnd&) = delete;
};

int CurveOf(float light) {  // src/hudread.hlsl
  const float t = light / (1 + light), s = t <= 0.0031308f ? 12.92f * t : 1.055f * powf(t, 1 / 2.4f) - 0.055f;
  return static_cast<int>(s * 255 + 0.5f);
}

void ReadTest(ID3D11Device* dev, ID3D11DeviceContext* ctx, ID3D11RasterizerState* noCull) {
  ID3DBlob *pvb = Compile(kPictureVs, "vs_5_0"), *lvb = Compile(kLaterVs, "vs_5_0"), *cpb = Compile(kColourPs, "ps_5_0");
  ID3D11VertexShader *hudVs = nullptr, *laterVs = nullptr;
  ID3D11PixelShader* ps = nullptr;
  if (pvb) dev->CreateVertexShader(pvb->GetBufferPointer(), pvb->GetBufferSize(), nullptr, &hudVs);
  if (lvb) dev->CreateVertexShader(lvb->GetBufferPointer(), lvb->GetBufferSize(), nullptr, &laterVs);
  if (cpb) dev->CreatePixelShader(cpb->GetBufferPointer(), cpb->GetBufferSize(), nullptr, &ps);
  ID3D11Texture2D* tex[2] = {};
  ID3D11RenderTargetView* rtv[2] = {};
  for (int i = 0; i < 2; ++i) {
    D3D11_TEXTURE2D_DESC d{};
    d.Width = d.Height = 256;
    d.MipLevels = d.ArraySize = 1;
    d.Format = DXGI_FORMAT_R11G11B10_FLOAT;
    d.SampleDesc.Count = 1;
    d.BindFlags = D3D11_BIND_RENDER_TARGET;
    if (SUCCEEDED(dev->CreateTexture2D(&d, nullptr, &tex[i]))) dev->CreateRenderTargetView(tex[i], nullptr, &rtv[i]);
  }
  D3D11_BLEND_DESC bd{};
  auto& t = bd.RenderTarget[0];
  t.BlendEnable = TRUE;
  t.SrcBlend = t.SrcBlendAlpha = t.DestBlend = t.DestBlendAlpha = D3D11_BLEND_ONE;
  t.BlendOp = t.BlendOpAlpha = D3D11_BLEND_OP_ADD;
  t.RenderTargetWriteMask = 15;
  ID3D11BlendState* adds = nullptr;
  dev->CreateBlendState(&bd, &adds);
  const float figure[4] = {2.0f, 1.0f, 0.0f, 1}, later[4] = {0.5f, 0.5f, 0.5f, 1}, sky[4] = {0.25f, 0.5f, 1.0f, 1}, none[4] = {};
  ID3D11Buffer *figureCb = MakeBuffer(dev, D3D11_BIND_CONSTANT_BUFFER, figure, 16), *laterCb = MakeBuffer(dev, D3D11_BIND_CONSTANT_BUFFER, later, 16);
  const bool made = hudVs && laterVs && ps && rtv[0] && rtv[1] && adds && figureCb && laterCb;
  Check(made, "read: the test's shaders and targets");
  if (!made) return;

  bool kept = true;
  // The sky, a figure of the HUD's 32 wide at (`x`, 100) and a smaller one below it, then something in another target.
  auto frame = [&](UINT x) {
    ctx->ClearRenderTargetView(rtv[0], sky);
    ctx->ClearRenderTargetView(rtv[1], none);
    ctx->OMSetRenderTargets(1, &rtv[0], nullptr);
    ctx->OMSetBlendState(adds, nullptr, 0xFFFFFFFF);
    ctx->IASetInputLayout(nullptr);
    ctx->IASetPrimitiveTopology(D3D11_PRIMITIVE_TOPOLOGY_TRIANGLELIST);
    ctx->RSSetState(noCull);
    ctx->VSSetShader(hudVs, nullptr, 0);
    ctx->PSSetShader(ps, nullptr, 0);
    ctx->PSSetConstantBuffers(3, 1, &figureCb);
    const D3D11_VIEWPORT one{static_cast<float>(x), 100, 32, 16, 0, 1}, two{static_cast<float>(x), 130, 2, 2, 0, 1}, last{10, 10, 40, 40, 0, 1};
    ctx->RSSetViewports(1, &one);
    ctx->Draw(3, 0);
    ctx->RSSetViewports(1, &two);
    ctx->Draw(3, 0);
    ctx->RSSetViewports(1, &last);
    ctx->OMSetRenderTargets(1, &rtv[1], nullptr);
    // What the game has set is still set: looked at before it sets anything else.
    ID3D11PixelShader* p = nullptr;
    ID3D11VertexShader* v = nullptr;
    ID3D11BlendState* b = nullptr;
    ID3D11RasterizerState* r = nullptr;
    ID3D11RenderTargetView* to = nullptr;
    D3D11_VIEWPORT got{};
    D3D11_PRIMITIVE_TOPOLOGY topo{};
    UINT n = 1, mask = 0;
    float f[4];
    ctx->PSGetShader(&p, nullptr, nullptr);
    ctx->VSGetShader(&v, nullptr, nullptr);
    ctx->OMGetBlendState(&b, f, &mask);
    ctx->RSGetState(&r);
    ctx->OMGetRenderTargets(1, &to, nullptr);
    ctx->RSGetViewports(&n, &got);
    ctx->IAGetPrimitiveTopology(&topo);
    kept = kept && p == ps && v == hudVs && b == adds && r == noCull && to == rtv[1] && n == 1 && got.TopLeftX == 10 && got.Width == 40 &&
           topo == D3D11_PRIMITIVE_TOPOLOGY_TRIANGLELIST && mask == 0xFFFFFFFF;
    for (IUnknown* u : std::initializer_list<IUnknown*>{p, v, b, r, to})
      if (u) u->Release();
    ctx->VSSetShader(laterVs, nullptr, 0);
    ctx->PSSetConstantBuffers(3, 1, &laterCb);
    ctx->Draw(3, 0);
    ctx->Flush();
  };
  auto until = [&](auto done, UINT x) {
    for (const ULONGLONG from = GetTickCount64(); GetTickCount64() - from < kWaitMs; Sleep(4)) {
      frame(x);
      if (done()) return true;
    }
    return false;
  };
  auto near1 = [](int got, float light) { return abs(got - CurveOf(light)) <= 1; };
  {
    ReadEnd edexo;
    const bool came = until([&] { return edexo.got[0] > 3 && edexo.got[1] > 3; }, 120);
    AcquireSRWLockExclusive(&edexo.lock);
    const ReadPicture hud = edexo.last[0], all = edexo.last[1];
    ReleaseSRWLockExclusive(&edexo.lock);
    std::printf("read: %ld and %ld pictures; %u,%u %ux%u of %ux%u and %u,%u %ux%u; %u and %u bytes; %u us old\n", edexo.got[0], edexo.got[1], hud.x,
                hud.y, hud.w, hud.h, hud.screenW, hud.screenH, all.x, all.y, all.w, all.h, hud.bytes, all.bytes, hud.ageUs);
    Check(came && !edexo.bad, "read: EDEXO gets both pictures, whole");
    const bool parts = hud.x == 64 && hud.y == 0 && hud.w == 192 && hud.h == 192 && all.x == 0 && all.y == 64 && all.w == 256 && all.h == 192 &&
                       hud.screenW == 256 && hud.screenH == 256;
    Check(parts, "read: of the parts asked for, which end at the screen's edges");
    if (came && parts) {
      size_t lit = 0;
      for (unsigned char c : hud.px) lit += c != 0;
      std::printf("read: the figure %u (%d), its edge %u, the small one %u, beside it %u, %zu lit; as it is %u %u %u, the sky %u %u %u\n", *hud.At(130, 108),
                  CurveOf(2), *hud.At(151, 115), *hud.At(121, 131), *hud.At(160, 108), lit, all.At(130, 108)[0], all.At(130, 108)[1], all.At(130, 108)[2],
                  all.At(30, 200)[0], all.At(30, 200)[1], all.At(30, 200)[2]);
      Check(near1(*hud.At(130, 108), 2) && near1(*hud.At(151, 115), 2) && near1(*hud.At(121, 131), 2) && lit == 32 * 16 + 4,
            "read: the HUD alone: its figures as strong as they were drawn, and nothing else");
      Check(near1(all.At(130, 108)[0], 2.25f) && near1(all.At(130, 108)[1], 1.5f) && near1(all.At(130, 108)[2], 1) && near1(all.At(30, 200)[0], 0.25f) &&
                near1(all.At(30, 200)[1], 0.5f) && near1(all.At(30, 200)[2], 1),
            "read: the picture as it is, in its colours");
    }
    Check(kept, "read: the game's state is as it set it");
    const Rgba drawn = Hdr(Pixel(dev, ctx, tex[1], 20, 20)), beside = Hdr(Pixel(dev, ctx, tex[1], 60, 60)), scene = Hdr(Pixel(dev, ctx, tex[0], 130, 108));
    Check(Same(drawn, {0.5f, 0.5f, 0.5f, 1}) && Same(beside, {0, 0, 0, 1}) && fabsf(scene.r - 2.25f) < 0.05f, "read: and its own draws are where they were");
    Check(until([&] {
            AcquireSRWLockShared(&edexo.lock);
            const bool moved = *edexo.last[0].At(200, 108) != 0 && *edexo.last[0].At(130, 108) == 0;
            ReleaseSRWLockShared(&edexo.lock);
            return moved;
          }, 190), "read: always the newest");

    // Ten a second asked for, 300 frames a second drawn: no more than asked.
    InterlockedExchange(&edexo.everyMs, 100);
    until([&] { return edexo.asked == 100; }, 120);
    Sleep(150);
    for (int i = 0; i < 5; ++i) frame(120), Sleep(10);
    const LONG was = edexo.got[0];
    for (const ULONGLONG from = GetTickCount64(); GetTickCount64() - from < 1000; Sleep(2)) frame(120);
    const LONG inOne = edexo.got[0] - was;
    std::printf("read: %ld in a second, 10 asked for\n", inOne);
    Check(inOne >= 7 && inOne <= 12, "read: as often as asked, no more");

    InterlockedExchange(&edexo.everyMs, 0);
    until([&] { return edexo.asked == 0; }, 120);
    Sleep(150);
    for (int i = 0; i < 20; ++i) frame(120), Sleep(5);
    const LONG rest = edexo.got[0] + edexo.got[1];
    for (int i = 0; i < 60; ++i) frame(120), Sleep(5);
    Check(edexo.got[0] + edexo.got[1] == rest, "read: nothing when nothing is asked for");
    InterlockedExchange(&edexo.everyMs, 20);
    const LONG before = edexo.got[0];
    Check(until([&] { return edexo.got[0] > before + 2; }, 120), "read: and again when it is");
  }
  for (int i = 0; i < 20; ++i) frame(120), Sleep(5);
  // Closed with pictures on their way, and opened again: the first it gets is not one from before.
  bool good = true;
  LONG oldest = 0;
  for (int i = 0; i < 4; ++i) {
    {
      ReadEnd again;
      good = until([&] { return again.got[0] > 2; }, 120) && !again.bad && good;
      oldest = (std::max)(oldest, static_cast<LONG>(again.oldestMs));
      frame(120);
    }
    for (int k = 0; k < 3; ++k) frame(120);
    Sleep(600);
  }
  std::printf("read: opened again: the oldest picture %ld ms\n", oldest);
  Check(good, "read: EDEXO closed and opened again");
  Check(oldest < 500, "read: and no picture is from before");
  Check(kept, "read: the game's state is as it set it, all along");
  ctx->ClearState();
  for (IUnknown* u : std::initializer_list<IUnknown*>{laterCb, figureCb, adds, rtv[0], rtv[1], tex[0], tex[1], ps, laterVs, hudVs, cpb, lvb, pvb}) u->Release();
}

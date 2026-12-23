// The gas giant scanner's checks (src/giants.h), included by selftest.cpp inside its namespace, after its helpers. Draws
// as the game draws a planet's picture: one triangle over a small square, three targets, the palette at t0, the body's
// number and shape in the first and third row of the constants at slot 2.
#pragma once

const char kGiantPs[] =
    "Texture2D t0 : register(t0);\n"
    "cbuffer k : register(b2) { float4 c[8]; };\n"
    "struct Out { float depth : SV_Target0; float4 a : SV_Target1; float4 b : SV_Target2; };\n"
    "Out main(float4 pos : SV_Position) {\n"
    "  Out o;\n"
    "  o.depth = c[2].x;\n"
    "  o.a = t0.Load(int3(pos.x * 8, 0, 0));\n"
    "  o.b = o.a.bgra;\n"
    "  return o;\n"
    "}\n";

struct GiantRig {
  ID3D11Device* dev;
  ID3D11DeviceContext* ctx;
  ID3D11VertexShader* vs;     // a full-screen triangle
  ID3D11PixelShader* other;   // a shader that makes no planet's picture
  ID3D11RasterizerState* rs;
};

std::vector<std::string> Lines(const std::wstring& path) {
  std::ifstream f(path, std::ios::binary);
  std::vector<std::string> out;
  for (std::string l; std::getline(f, l);) out.push_back(l);
  return out;
}

constexpr UINT kPx = 32;  // the picture's side

void GiantsTest(const GiantRig& rig, const std::wstring& dir) {
  const auto [dev, ctx, vs, other, rs] = rig;
  const std::wstring file = dir + L"\\giant_scans.tsv";
  auto settings = [&](const char* text) {
    WriteFileBytes(dir + L"\\edexo_hud.ini", text, static_cast<DWORD>(strlen(text)));
    Sleep(800);  // the worker reads it within 300 ms
  };
  ID3D11Texture2D* target[3] = {};
  ID3D11RenderTargetView* rtv[3] = {};
  for (int i = 0; i < 3; ++i) {
    D3D11_TEXTURE2D_DESC d{};
    d.Width = d.Height = kPx;
    d.MipLevels = d.ArraySize = 1;
    d.Format = i ? DXGI_FORMAT_R8G8B8A8_UNORM : DXGI_FORMAT_R32_FLOAT;
    d.SampleDesc.Count = 1;
    d.BindFlags = D3D11_BIND_RENDER_TARGET;
    if (SUCCEEDED(dev->CreateTexture2D(&d, nullptr, &target[i]))) dev->CreateRenderTargetView(target[i], nullptr, &rtv[i]);
  }
  // Palette n: red = the entry, green and blue n; `rows` rows of it.
  auto palette = [&](int n, UINT rows) {
    std::vector<uint32_t> px(256 * static_cast<size_t>(rows));
    for (size_t i = 0; i < px.size(); ++i)
      px[i] = 0xFF000000u | static_cast<uint32_t>(n) << 16 | static_cast<uint32_t>(n) << 8 | static_cast<uint32_t>(i & 255);
    D3D11_TEXTURE2D_DESC d{};
    d.Width = 256;
    d.Height = rows;
    d.MipLevels = d.ArraySize = 1;
    d.Format = DXGI_FORMAT_R8G8B8A8_UNORM;
    d.SampleDesc.Count = 1;
    d.BindFlags = D3D11_BIND_SHADER_RESOURCE;
    const D3D11_SUBRESOURCE_DATA init{px.data(), 1024, 0};
    ID3D11Texture2D* t = nullptr;
    ID3D11ShaderResourceView* v = nullptr;
    if (SUCCEEDED(dev->CreateTexture2D(&d, &init, &t))) {
      dev->CreateShaderResourceView(t, nullptr, &v);
      t->Release();
    }
    return v;
  };
  ID3D11ShaderResourceView* giant[4] = {palette(10, 1), palette(20, 1), palette(30, 1), palette(40, 1)};
  ID3D11ShaderResourceView* rocky = palette(50, 4);
  float rows[8][4] = {};
  rows[2][0] = kPx / 4.0f;
  rows[2][1] = rows[2][3] = 1.0202f;
  rows[2][2] = 0.9798f;
  // Two bodies: the same constants but for their number.
  const uint32_t number[2] = {0x0A1B2C3Du, 0xF0000001u};
  ID3D11Buffer* body[2] = {};
  for (int i = 0; i < 2; ++i) {
    memcpy(&rows[0][0], &number[i], 4);
    body[i] = MakeBuffer(dev, D3D11_BIND_CONSTANT_BUFFER, rows, sizeof(rows));
  }
  ID3D11Buffer* cb = body[0];
  ID3DBlob* psb = Compile(kGiantPs, "ps_5_0");
  ID3D11PixelShader* ps = nullptr;
  if (psb) dev->CreatePixelShader(psb->GetBufferPointer(), psb->GetBufferSize(), nullptr, &ps);
  Check(rtv[0] && rtv[1] && rtv[2] && giant[3] && rocky && cb && body[1] && ps, "gas giants: the test's targets, palettes and shader");
  if (!ps || !rtv[2] || !cb || !body[1]) return;

  auto bind = [&](ID3D11ShaderResourceView* pal, float width, float height = kPx) {
    const D3D11_VIEWPORT vp{0, 0, width, height, 0, 1};
    ctx->OMSetRenderTargets(3, rtv, nullptr);
    ctx->RSSetViewports(1, &vp);
    ctx->RSSetState(rs);
    ctx->IASetPrimitiveTopology(D3D11_PRIMITIVE_TOPOLOGY_TRIANGLELIST);
    ctx->IASetInputLayout(nullptr);
    ctx->VSSetShader(vs, nullptr, 0);
    ctx->PSSetShader(ps, nullptr, 0);
    ctx->PSSetShaderResources(0, 1, &pal);
    ctx->PSSetConstantBuffers(2, 1, &cb);
  };
  auto draw = [&](ID3D11ShaderResourceView* pal, float width = kPx, float height = kPx) {
    bind(pal, width, height);
    ctx->DrawInstanced(3, 1, 0, 0);
  };
  // The game's other draws, during which the copies come back; ends when the file has `want` lines, or after `ms`.
  auto others = [&](size_t want, DWORD ms) {
    const ULONGLONG t0 = GetTickCount64();
    do {
      ctx->PSSetShader(other, nullptr, 0);
      for (int i = 0; i < 300; ++i) ctx->Draw(3, 0);
      ctx->Flush();
      Sleep(20);
    } while (GetTickCount64() - t0 < ms && Lines(file).size() < want);
    return Lines(file);
  };

  DeleteFileW(file.c_str());
  settings("overlay = 0\r\n");
  draw(giant[0]);
  Check(others(1, 1000).empty(), "gas giants off (no line in the settings): nothing is read or written");

  settings("overlay = 0\r\ngiants = 1\r\n");
  for (int i = 0; i < 40; ++i) draw(giant[3], 6, 6);  // a map far zoomed out: too small to read, and no reason to give up
  for (int i = 0; i < 5; ++i) draw(giant[0]);
  const UINT drawn = Pixel(dev, ctx, target[1], 10, 16);
  draw(rocky);
  draw(giant[1], kPx / 2.0f);  // not a square
  others(2, kWaitMs);
  std::vector<std::string> l = others(3, 700);  // nothing more comes
  std::string hex;
  for (int i = 0; i < 256; ++i) {
    char b[8];
    snprintf(b, sizeof(b), "%02x0a0a", i);
    hex += b;
  }
  const size_t tab = l.size() == 2 ? l[1].find('\t') : std::string::npos;
  Check(l.size() == 2 && l[0].rfind("edexo_hud gas giants\t20", 0) == 0,
        "gas giants on: a planet drawn five times is one line; one with four rows and one not square are none");
  Check(tab != std::string::npos && tab == 24 && l[1][23] == 'Z' && l[1].substr(tab + 1) == "0A1B2C3D\t" + hex,
        "gas giants: the time, the body's number, and its 256 colours as they were");
  Check(drawn == 0xFF0A0A54u, "gas giants: the game's own picture is drawn as before");
  draw(giant[1]);
  Check(others(3, kWaitMs).size() == 3, "gas giants: the next one is the next line");
  cb = body[1];
  draw(giant[1]);
  l = others(4, kWaitMs);
  Check(l.size() == 4 && l[3].substr(25, 9) == "F0000001\t", "gas giants: another body with the same colours is a line of its own");
  cb = body[0];

  // What it costs the game's thread: the same draws with the scanner on and off.
  auto cost = [&](bool planet) {
    double best = 1e9;
    LARGE_INTEGER f, a, b;
    QueryPerformanceFrequency(&f);
    for (int round = 0; round < 40; ++round) {
      bind(giant[1], kPx);
      if (!planet) {
        ctx->OMSetRenderTargets(1, &rtv[1], nullptr);
        ctx->PSSetShader(other, nullptr, 0);
      }
      QueryPerformanceCounter(&a);
      for (int i = 0; i < 50; ++i) ctx->DrawInstanced(3, 1, 0, 0);
      QueryPerformanceCounter(&b);
      ctx->PSSetShader(other, nullptr, 0);
      for (int i = 0; i < 300; ++i) ctx->Draw(3, 0);
      ctx->Flush();
      Sleep(5);
      const double us = static_cast<double>(b.QuadPart - a.QuadPart) * 1e6 / static_cast<double>(f.QuadPart) / 50;
      if (us < best) best = us;
    }
    return best;
  };
  const double planetOn = cost(true), otherOn = cost(false);
  settings("overlay = 0\r\ngiants = 0\r\n");
  const double planetOff = cost(true), otherOff = cost(false);
  std::printf("      gas giants: a planet's draw %.2f us (off %.2f), any other one-triangle draw %.3f us (off %.3f)\n",
              planetOn, planetOff, otherOn, otherOff);
  Check(planetOn - planetOff < 30 && otherOn - otherOff < 1, "gas giants: no draw is held up (no wait for the GPU)");
  draw(giant[2]);
  Check(others(5, 1000).size() == 4, "gas giants switched off: nothing more is written");

  ID3D11ShaderResourceView* none = nullptr;
  ID3D11Buffer* noBuffer = nullptr;
  ctx->PSSetShaderResources(0, 1, &none);
  ctx->PSSetConstantBuffers(2, 1, &noBuffer);
  ctx->OMSetRenderTargets(0, nullptr, nullptr);
  for (auto* v : giant)
    if (v) v->Release();
  rocky->Release();
  for (auto* b : body) b->Release();
  ps->Release();
  psb->Release();
  for (int i = 0; i < 3; ++i) {
    rtv[i]->Release();
    target[i]->Release();
  }
}

// The game's own HUD in another colour (src/guicolour.h), on constants laid out as the game's: 335 rows, the matrix in
// rows 85 to 87 with the rows around it that tell it apart, applied by a pixel shader as the game's HUD shaders do.
// Included by selftest.cpp inside its namespace, after giants_test.h.
#pragma once

const char kHudColourPs[] =
    "cbuffer F : register(b1) { float4 f[90]; };\n"
    "float4 main(float4 pos : SV_Position) : SV_Target {\n"
    "  float3 c = float3(1, 0.5, 0.25);\n"  // a HUD pixel before its colour
    "  return float4(c.r * f[85].xyz + c.g * f[86].xyz + c.b * f[87].xyz, 1);\n"
    "}\n";

struct ColourRig {
  ID3D11Device* dev;
  ID3D11DeviceContext* ctx;
  ID3D11VertexShader* vs;  // a full-screen triangle
  ID3D11RasterizerState* rs;
};

void ColourTest(const ColourRig& rig, const std::wstring& dir) {
  const auto [dev, ctx, vs, rs] = rig;
  constexpr UINT kRowsAll = 335;
  using Rows = std::vector<float>;
  auto frame = [&](std::initializer_list<float> matrix) {
    Rows f(kRowsAll * 4, 0.5f);
    auto row = [&f](UINT i, float x, float y, float z, float w) { f[i * 4] = x, f[i * 4 + 1] = y, f[i * 4 + 2] = z, f[i * 4 + 3] = w; };
    row(82, 0, 0, 0, -1);
    const float* m = matrix.begin();
    for (UINT i = 0; i < 3; ++i) row(85 + i, m[i * 3], m[i * 3 + 1], m[i * 3 + 2], 0);
    row(88, 0, 0, 0, 1);
    row(89, 0, 0, 0, 0);
    return f;
  };
  const std::initializer_list<float> kPlain = {1, 0, 0, 0, 1, 0, 0, 0, 1};
  auto buffer = [&](bool dynamic, UINT bytes) {
    D3D11_BUFFER_DESC d{};
    d.ByteWidth = bytes;
    d.Usage = dynamic ? D3D11_USAGE_DYNAMIC : D3D11_USAGE_DEFAULT;
    d.BindFlags = D3D11_BIND_CONSTANT_BUFFER;
    d.CPUAccessFlags = dynamic ? D3D11_CPU_ACCESS_WRITE : 0;
    ID3D11Buffer* b = nullptr;
    dev->CreateBuffer(&d, nullptr, &b);
    return b;
  };
  ID3D11Buffer *mapped = buffer(true, kRowsAll * 16), *second = buffer(true, kRowsAll * 16), *updated = buffer(false, kRowsAll * 16),
               *little = buffer(true, 512);
  ID3DBlob* blob = Compile(kHudColourPs, "ps_5_0");
  ID3D11PixelShader* ps = nullptr;
  if (blob) dev->CreatePixelShader(blob->GetBufferPointer(), blob->GetBufferSize(), nullptr, &ps);
  D3D11_TEXTURE2D_DESC d{};
  d.Width = d.Height = 1;
  d.MipLevels = d.ArraySize = 1;
  d.Format = DXGI_FORMAT_R32G32B32A32_FLOAT;
  d.SampleDesc.Count = 1;
  d.BindFlags = D3D11_BIND_RENDER_TARGET;
  ID3D11Texture2D *tex = nullptr, *back = nullptr;
  ID3D11RenderTargetView* rtv = nullptr;
  if (SUCCEEDED(dev->CreateTexture2D(&d, nullptr, &tex))) dev->CreateRenderTargetView(tex, nullptr, &rtv);
  d.Usage = D3D11_USAGE_STAGING;
  d.BindFlags = 0;
  d.CPUAccessFlags = D3D11_CPU_ACCESS_READ;
  dev->CreateTexture2D(&d, nullptr, &back);
  Check(mapped && second && updated && little && ps && rtv && back, "game HUD colour: the test's constants, shader and target");
  if (!mapped || !second || !updated || !little || !ps || !rtv || !back) return;

  auto map = [&](ID3D11Buffer* b, const Rows& f, UINT bytes) {
    D3D11_MAPPED_SUBRESOURCE m{};
    if (SUCCEEDED(ctx->Map(b, 0, D3D11_MAP_WRITE_DISCARD, 0, &m))) memcpy(m.pData, f.data(), bytes);
  };
  // The pixel drawn with these constants bound.
  auto drawn = [&](ID3D11Buffer* b, float r, float g, float bl) {
    ctx->ClearState();
    const D3D11_VIEWPORT vp{0, 0, 1, 1, 0, 1};
    ctx->RSSetViewports(1, &vp);
    ctx->RSSetState(rs);
    ctx->IASetPrimitiveTopology(D3D11_PRIMITIVE_TOPOLOGY_TRIANGLELIST);
    ctx->VSSetShader(vs, nullptr, 0);
    ctx->PSSetShader(ps, nullptr, 0);
    ctx->PSSetConstantBuffers(1, 1, &b);
    ctx->OMSetRenderTargets(1, &rtv, nullptr);
    ctx->Draw(3, 0);
    ctx->CopyResource(back, tex);
    D3D11_MAPPED_SUBRESOURCE m{};
    if (FAILED(ctx->Map(back, 0, D3D11_MAP_READ, 0, &m))) return false;
    const float* p = static_cast<const float*>(m.pData);
    auto close = [](float is, float want) { return std::fabs(is - want) < 0.002f; };
    const bool ok = close(p[0], r) && close(p[1], g) && close(p[2], bl);
    if (!ok) std::printf("  got %.3f %.3f %.3f, want %.3f %.3f %.3f\n", p[0], p[1], p[2], r, g, bl);
    ctx->Unmap(back, 0);
    return ok;
  };
  auto view = [&](const Rows& f) {  // the game's own way: written anew for a view
    map(mapped, f, kRowsAll * 16);
    ctx->Unmap(mapped, 0);
  };
  auto settings = [&](const char* text, DWORD wait) {
    const std::wstring ini = dir + L"\\game_colour.ini", tmp = ini + L".tmp";
    WriteFileBytes(tmp, text, static_cast<DWORD>(strlen(text)));
    // as EDEXO writes it: again for a moment while the DLL has a look at it
    for (int i = 0; i < 20 && !MoveFileExW(tmp.c_str(), ini.c_str(), MOVEFILE_REPLACE_EXISTING); ++i) Sleep(2);
    Sleep(wait);
  };
  auto told = [&](const char* line) {
    Sleep(800);
    std::ifstream f(dir + L"\\game_colour.seen", std::ios::binary);
    std::stringstream s;
    s << f.rdbuf();
    return s.str().find(std::string(line) + "\r\n") != std::string::npos;
  };

  const Rows plain = frame(kPlain);
  view(plain);
  Check(drawn(mapped, 1, 0.5f, 0.25f), "game HUD colour, no file: the game's own");
  settings("; EDEXO\r\ncolour = 1\r\nmatrix = 0 0 1 0 1 0 1 0 0\r\n", 800);
  view(plain);
  Check(drawn(mapped, 0.25f, 0.5f, 1), "game HUD colour on: the constants the game maps have it (red and blue swapped)");
  ctx->UpdateSubresource(updated, 0, nullptr, plain.data(), 0, 0);
  Check(drawn(updated, 0.25f, 0.5f, 1), "game HUD colour on: the ones it writes in one go too");
  Check(plain == frame(kPlain), "game HUD colour on: the game's own memory is left as it is");
  Check(told("found = 1") && told("game = 1 0 0 0 1 0 0 0 1") && told("shown = 0 0 1 0 1 0 1 0 0"),
        "game HUD colour: EDEXO is told that it was found, the game's own and the one shown");
  // two at once, unmapped in the order they were mapped, and one too small to be it between them
  map(mapped, plain, kRowsAll * 16);
  map(second, plain, kRowsAll * 16);
  map(little, plain, 512);
  ctx->Unmap(mapped, 0);
  ctx->Unmap(little, 0);
  ctx->Unmap(second, 0);
  Check(drawn(mapped, 0.25f, 0.5f, 1) && drawn(second, 0.25f, 0.5f, 1), "game HUD colour on: two views written at once");
  // moved like a slider: at once, not at the worker's next look
  settings("colour = 1\r\nmatrix = 0.7 0 0 0 0.7 0 0 0 0.7\r\n", 800);  // the first move: at its next look
  settings("colour = 1\r\nmatrix = 0.5 0 0 0 0.5 0 0 0 0.5\r\n", 150);
  view(plain);
  Check(drawn(mapped, 0.5f, 0.25f, 0.125f), "game HUD colour changed again: there within 150 ms");
  const Rows own = frame({0, 0.47f, 1, 0, 0.37f, 0, 1, 0, 0});
  view(own);
  Check(drawn(mapped, 0.5f, 0.25f, 0.125f) && told("game = 0 0.47 1 0 0.37 0 1 0 0"),
        "game HUD colour over the one its settings file set: replaced, and its own told");
  // taken off: the matrix its file has now, in a game that was running then; one started later has read it itself
  settings("colour = back\r\nmatrix = 1 0 0 0 1 0 0 0 1\r\n", 800);
  view(own);
  Check(drawn(mapped, 1, 0.5f, 0.25f) && told("shown = 1 0 0 0 1 0 0 0 1"),
        "game HUD colour taken off while the game runs: not the one it had read at its start");
  {
    const std::wstring ini = dir + L"\\game_colour.ini";
    HANDLE h = CreateFileW(ini.c_str(), FILE_WRITE_ATTRIBUTES, FILE_SHARE_READ | FILE_SHARE_WRITE | FILE_SHARE_DELETE, nullptr,
                           OPEN_EXISTING, 0, nullptr);
    FILETIME t{};
    GetSystemTimeAsFileTime(&t);
    ULARGE_INTEGER u{{t.dwLowDateTime, t.dwHighDateTime}};
    u.QuadPart -= 24ull * 3600 * 10000000;  // written yesterday
    t = {u.LowPart, u.HighPart};
    Check(h != INVALID_HANDLE_VALUE && SetFileTime(h, nullptr, nullptr, &t), "game HUD colour: the file's time set back");
    if (h != INVALID_HANDLE_VALUE) CloseHandle(h);
    Sleep(800);
    view(own);
    Check(drawn(mapped, 0.25f, 0.47f + 0.185f, 1), "game HUD colour: one taken off before the game started does nothing");
  }
  settings("colour = 1\r\nmatrix = 0 0 1 0 1 0 1 0 0\r\n", 800);
  // what is not the HUD's matrix stays: another row in its surroundings, no numbers, numbers no colour has
  Rows other = plain;
  other[82 * 4 + 3] = 1;
  view(other);
  Check(drawn(mapped, 1, 0.5f, 0.25f), "game HUD colour: constants without the rows around it are left alone");
  other = plain;
  other[88 * 4] = 2;
  view(other);
  Check(drawn(mapped, 1, 0.5f, 0.25f), "game HUD colour: nor with another row after it");
  other = plain;
  other[85 * 4 + 1] = 1000;
  view(other);
  Check(drawn(mapped, 1, 1000.5f, 0.25f), "game HUD colour: nor with numbers no colour has");
  settings("colour = 1\r\nmatrix = 0 0 1 0 1\r\n", 800);
  view(plain);
  Check(drawn(mapped, 1, 0.5f, 0.25f), "game HUD colour: a file without nine numbers: the game's own");
  settings("colour = 0\r\nmatrix = 0 0 1 0 1 0 1 0 0\r\n", 800);
  view(own);
  Check(drawn(mapped, 0.25f, 0.47f + 0.185f, 1) && told("shown = 0 0.47 1 0 0.37 0 1 0 0"),
        "game HUD colour off: the game's own again, and told");
  ctx->ClearState();
  for (IUnknown* u : std::initializer_list<IUnknown*>{mapped, second, updated, little, blob, ps, tex, rtv, back})
    if (u) u->Release();
}

void ColourLogTest(const std::string& log) {
  Check(log.find("game HUD colour: on, 0 0 1 0 1 0 1 0 0") != std::string::npos &&
            log.find("game HUD colour: found in the game's constants; its own: 1 0 0 0 1 0 0 0 1") != std::string::npos &&
            log.find("game HUD colour: game_colour.ini has no matrix of nine numbers: left off") != std::string::npos &&
            log.find("game HUD colour: off, the game's own") != std::string::npos,
        "log: the game's HUD colour on, found, a bad file refused, off");
}

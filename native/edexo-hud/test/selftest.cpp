// edexo_hud.dll's test without the game (native/edexo-hud/build.mjs --test). Headless: a hardware device through the
// DLL, no window. Checks: every forwarded export points at Windows' own; a forwarded call answers as Windows does; a
// vertex shader drawing with a texture shaped like a cockpit panel surface (2200x1800) is taken as a panel shader and
// one with a square texture is not; the summary and the cb0 rows 4..7 sample reach the log. P2: the overlay draws the
// test picture (a red BMP) into the configured area of the 2200x1800 surface and nowhere else, the game's pipeline
// state is as it was after the panel draw, and a `dump` request saves the surface as PNG. Step 3: with `image = live`
// the DLL connects to the pipe (this test is its server, as EDEXO is), draws the frame keeping its shape with
// premultiplied alpha, and drops it when the pipe closes. The picture goes into a copy of the surface that the panel
// draw sees in the surface's place; the game's own surface is never written (checked).
// Usage: selftest.exe <log dir> <edexo_hud.dll>
#include <windows.h>
#include <d3d11.h>
#include <d3dcompiler.h>

#include <cstdio>
#include <cstdlib>
#include <cstring>
#include <fstream>
#include <sstream>
#include <string>
#include <vector>

namespace {
int g_failed = 0;
bool g_ggg = false;  // the owner's build (build.mjs --ggg): the GGG detector is in it
void Check(bool ok, const char* what) {
  std::printf("%s %s\n", ok ? "PASS" : "FAIL", what);
  if (!ok) ++g_failed;
}

using D3DCompile_t = HRESULT(WINAPI*)(LPCVOID, SIZE_T, LPCSTR, const D3D_SHADER_MACRO*, ID3DInclude*, LPCSTR, LPCSTR,
                                      UINT, UINT, ID3DBlob**, ID3DBlob**);
D3DCompile_t g_compile = nullptr;

ID3DBlob* Compile(const char* src, const char* target) {
  ID3DBlob* code = nullptr;
  ID3DBlob* err = nullptr;
  HRESULT hr = g_compile(src, strlen(src), nullptr, nullptr, nullptr, "main", target, 0, 0, &code, &err);
  if (FAILED(hr)) std::printf("compile %s: %s\n", target, err ? static_cast<const char*>(err->GetBufferPointer()) : "?");
  if (err) err->Release();
  return code;
}

ID3D11ShaderResourceView* Texture(ID3D11Device* dev, UINT w, UINT h, bool target = false,
                                   ID3D11Texture2D** keep = nullptr) {
  D3D11_TEXTURE2D_DESC d{};
  d.Width = w;
  d.Height = h;
  d.MipLevels = 1;
  d.ArraySize = 1;
  d.Format = DXGI_FORMAT_R8G8B8A8_UNORM;
  d.SampleDesc.Count = 1;
  d.Usage = D3D11_USAGE_DEFAULT;
  d.BindFlags = D3D11_BIND_SHADER_RESOURCE | (target ? D3D11_BIND_RENDER_TARGET : 0u);
  if (target) d.Format = DXGI_FORMAT_R8G8B8A8_TYPELESS;  // as the game's surfaces are (format 27)
  ID3D11Texture2D* tex = nullptr;
  ID3D11ShaderResourceView* srv = nullptr;
  if (SUCCEEDED(dev->CreateTexture2D(&d, nullptr, &tex))) {
    D3D11_SHADER_RESOURCE_VIEW_DESC v{};
    v.Format = DXGI_FORMAT_R8G8B8A8_UNORM_SRGB;
    v.ViewDimension = D3D11_SRV_DIMENSION_TEXTURE2D;
    v.Texture2D.MipLevels = 1;
    dev->CreateShaderResourceView(tex, target ? &v : nullptr, &srv);
    if (keep) *keep = tex;
    else tex->Release();
  }
  return srv;
}

const char* kVs1 =
    "cbuffer C : register(b0) { float4 r[8]; };\n"
    "float4 main(uint id : SV_VertexID) : SV_Position {\n"
    "  float2 p = float2((id << 1) & 2, id & 2);\n"
    "  return float4(p * 2 - 1, 0, 1) + r[4] * 0;\n"
    "}\n";
const char* kVs2 =
    "cbuffer C : register(b0) { float4 r[8]; };\n"
    "float4 main(uint id : SV_VertexID) : SV_Position {\n"
    "  float2 p = float2((id << 1) & 2, id & 2);\n"
    "  return float4(p * 2 - 1, 0.5, 1) + r[5] * 0;\n"
    "}\n";
const char* kPs =
    "Texture2D t1 : register(t1);\n"
    "Texture2D t2 : register(t2);\n"
    "float4 main(float4 p : SV_Position) : SV_Target {\n"
    "  return t2.Load(int3(p.xy * float2(2200.0 / 64.0, 1800.0 / 64.0), 0)) + t1.Load(int3(0, 0, 0)) * 0;\n"
    "}\n";

void WriteFileBytes(const std::wstring& path, const void* data, DWORD size) {
  HANDLE h = CreateFileW(path.c_str(), GENERIC_WRITE, 0, nullptr, CREATE_ALWAYS, FILE_ATTRIBUTE_NORMAL, nullptr);
  DWORD wrote = 0;
  if (h != INVALID_HANDLE_VALUE) {
    WriteFile(h, data, size, &wrote, nullptr);
    CloseHandle(h);
  }
}

// An 8x8 24-bit BMP, all red.
void WriteRedBmp(const std::wstring& path) {
  unsigned char b[54 + 8 * 8 * 3] = {};
  const DWORD size = sizeof(b);
  b[0] = 'B';
  b[1] = 'M';
  memcpy(b + 2, &size, 4);
  b[10] = 54;
  b[14] = 40;
  b[18] = 8;
  b[22] = 8;
  b[26] = 1;
  b[28] = 24;
  for (int i = 0; i < 64; ++i) b[54 + i * 3 + 2] = 255;  // B G R
  WriteFileBytes(path, b, size);
}

// One pixel of a texture (RGBA bytes), copied out through a staging texture.
UINT Pixel(ID3D11Device* dev, ID3D11DeviceContext* ctx, ID3D11Texture2D* tex, UINT x, UINT y) {
  D3D11_TEXTURE2D_DESC d;
  tex->GetDesc(&d);
  d.Width = d.Height = 1;
  d.Usage = D3D11_USAGE_STAGING;
  d.BindFlags = 0;
  d.CPUAccessFlags = D3D11_CPU_ACCESS_READ;
  ID3D11Texture2D* st = nullptr;
  UINT v = 0;
  if (FAILED(dev->CreateTexture2D(&d, nullptr, &st))) return 0;
  D3D11_BOX box{x, y, 0, x + 1, y + 1, 1};
  ctx->CopySubresourceRegion(st, 0, 0, 0, 0, tex, 0, &box);
  D3D11_MAPPED_SUBRESOURCE m{};
  if (SUCCEEDED(ctx->Map(st, 0, D3D11_MAP_READ, 0, &m))) {
    memcpy(&v, m.pData, 4);
    ctx->Unmap(st, 0);
  }
  st->Release();
  return v;
}

// The live feed's end of the pipe, as electron/hudCockpit.cjs is: one 8x4 BGRA frame once the DLL connects. Left half
// opaque green, right half green at alpha 128 (premultiplied: G 128, A 128).
DWORD WINAPI PipeServer(void* arg) {
  HANDLE pipe = static_cast<HANDLE>(arg);
  if (!ConnectNamedPipe(pipe, nullptr) && GetLastError() != ERROR_PIPE_CONNECTED) return 1;
  unsigned char frame[24 + 8 * 4 * 4] = {};
  const UINT hdr[6] = {0x48584445u, 1, 8, 4, 3, 8 * 4 * 4};
  memcpy(frame, hdr, sizeof(hdr));
  for (int y = 0; y < 4; ++y)
    for (int x = 0; x < 8; ++x) {
      unsigned char* px = frame + 24 + (y * 8 + x) * 4;  // B G R A
      px[1] = x < 4 ? 255 : 128;
      px[3] = x < 4 ? 255 : 128;
    }
  DWORD wrote = 0;
  WriteFile(pipe, frame, sizeof(frame), &wrote, nullptr);
  return 0;
}

bool Near(UINT got, UINT want) {
  for (int i = 0; i < 32; i += 8) {
    const int a = static_cast<int>((got >> i) & 255), b = static_cast<int>((want >> i) & 255);
    if (a - b > 2 || b - a > 2) return false;
  }
  return true;
}

// ---- place = panel (B2): a panel built as the game builds its cockpit panels (docs/spec-hud-float-14122026.md §13.6)
// Packed corners, an instance word pointing at a 336-byte panel record (t33), the camera's origin (b1 row 274) and a
// view-projection (b0 rows 4..7). This shader is the test's own reading of the game's placement math; the DLL's own
// panel shader (panel.hlsl) and its CPU-side corner decoding must agree with it.
const char* kPackedVs =
    "cbuffer V : register(b0) { float4 view[12]; };\n"
    "cbuffer F : register(b1) { float4 frame[275]; };\n"
    "struct R { uint4 head; float4 pos; float4 rest[19]; };\n"
    "StructuredBuffer<R> panels : register(t33);\n"
    "struct In { uint2 inst : INSTANCEANDMODELDATAINDEX; uint4 a : PACKEDVERTEXDATAA; uint4 b : PACKEDVERTEXDATAB;\n"
    "            uint2 c : PACKEDVERTEXDATAC; };\n"
    "struct Out { float4 pos : SV_Position; float2 uv : TEXCOORD0; };\n"
    "Out main(In i) {\n"
    "  uint e = (i.a.z >> 24) & 0x7f;\n"
    "  float sc = 1.0 / float((1u << (20 - e)) - 1);\n"
    "  float off = float(1u << ((i.a.z >> 24) & 31));\n"
    "  uint x = i.a.x & 0x1fffff, y = (i.a.x >> 21) | ((i.a.y & 0x3ff) << 11), z = (i.a.y >> 10) & 0x1fffff;\n"
    "  float3 v = float3(x, y, z) * sc - off;\n"
    "  R r = panels[i.inst.x];\n"
    "  float4 q = float4(r.head.z & 0xffff, r.head.z >> 16, r.head.w & 0xffff, r.head.w >> 16) / 32767.5 - 1;\n"
    "  float3 w = v * (2 * q.w * q.w - 1) + 2 * dot(q.xyz, v) * q.xyz + 2 * q.w * cross(q.xyz, v);\n"
    "  w = w * asfloat(r.head.y) + (r.pos.xyz - frame[274].xyz);\n"
    "  float4 p = float4(w, 1);\n"
    "  Out o;\n"
    "  o.pos = float4(dot(view[4], p), dot(view[5], p), dot(view[6], p), dot(view[7], p));\n"
    "  o.uv = (float2(i.b.x & 0xffff, i.b.x >> 16) * (2.0 / 65535.0) - 1) * 16;\n"
    "  return o;\n"
    "}\n";
const char* kPackedPs =
    "Texture2D t2 : register(t2);\n"
    "struct Out { float4 pos : SV_Position; float2 uv : TEXCOORD0; };\n"
    "float4 main(Out i) : SV_Target { return t2.Load(int3(i.uv * float2(2199.0, 1799.0), 0)); }\n";

UINT PackUnit(float u) {  // the game's 16-bit texture coordinate part
  const long v = lroundf((u / 16.0f + 1.0f) * 32767.5f);
  return static_cast<UINT>(v < 0 ? 0 : v > 65535 ? 65535 : v);
}

// One corner, packed as the game packs its cockpit panels' (fixed point, e = 1: -2..2).
void PackCorner(float x, float y, float z, float u, float v, uint8_t out[40]) {
  const double k = static_cast<double>((1u << 19) - 1u);
  const UINT qx = static_cast<UINT>(llround((x + 2.0) * k)), qy = static_cast<UINT>(llround((y + 2.0) * k)),
             qz = static_cast<UINT>(llround((z + 2.0) * k));
  const UINT a[4] = {(qx & 0x1FFFFF) | ((qy & 0x7FF) << 21), (qy >> 11) | ((qz & 0x1FFFFF) << 10), (1u << 24) | 0x7E7F, 0};
  const UINT b[4] = {PackUnit(u) | (PackUnit(v) << 16), 0, 0, 0};
  const UINT c[2] = {0, 0};
  memcpy(out, a, 16);
  memcpy(out + 16, b, 16);
  memcpy(out + 32, c, 8);
}

ID3D11Buffer* MakeBuffer(ID3D11Device* dev, UINT bind, const void* data, UINT bytes, UINT stride = 0) {
  D3D11_BUFFER_DESC d{};
  d.ByteWidth = bytes;
  d.Usage = D3D11_USAGE_DEFAULT;
  d.BindFlags = bind;
  if (stride) {
    d.MiscFlags = D3D11_RESOURCE_MISC_BUFFER_STRUCTURED;
    d.StructureByteStride = stride;
  }
  D3D11_SUBRESOURCE_DATA init{data, 0, 0};
  ID3D11Buffer* b = nullptr;
  dev->CreateBuffer(&d, &init, &b);
  return b;
}

void WriteFileBytes(const std::wstring& path, const void* data, DWORD size);
UINT Pixel(ID3D11Device* dev, ID3D11DeviceContext* ctx, ID3D11Texture2D* tex, UINT x, UINT y);
bool Near(UINT got, UINT want);

// HUD slots (spec §13.11): EDEXO's end as electron/hudCockpit.cjs is, for a DLL that says hello: slot 1's frame as
// version 1 (8x4 opaque green), slot 2's as version 2 (8x4 opaque red), then the pipe stays open until `done`.
struct SlotPipe {
  HANDLE pipe = nullptr;
  HANDLE done = nullptr;
  UINT hello[2] = {};
  bool gotHello = false;
};
DWORD WINAPI SlotPipeServer(void* arg) {
  auto* sp = static_cast<SlotPipe*>(arg);
  if (!ConnectNamedPipe(sp->pipe, nullptr) && GetLastError() != ERROR_PIPE_CONNECTED) return 1;
  DWORD got = 0;
  sp->gotHello = ReadFile(sp->pipe, sp->hello, sizeof(sp->hello), &got, nullptr) && got == sizeof(sp->hello);
  unsigned char one[24 + 128] = {}, two[28 + 128] = {};
  const UINT h1[6] = {0x48584445u, 1, 8, 4, 3, 128}, h2[7] = {0x48584445u, 2, 8, 4, 3, 128, 1};
  memcpy(one, h1, sizeof(h1));
  memcpy(two, h2, sizeof(h2));
  for (int i = 0; i < 32; ++i) {
    one[24 + i * 4 + 1] = 255;  // B G R A: green
    one[24 + i * 4 + 3] = 255;
    two[28 + i * 4 + 2] = 255;  // red
    two[28 + i * 4 + 3] = 255;
  }
  DWORD wrote = 0;
  WriteFile(sp->pipe, one, sizeof(one), &wrote, nullptr);
  WriteFile(sp->pipe, two, sizeof(two), &wrote, nullptr);
  WaitForSingleObject(sp->done, 20000);
  DisconnectNamedPipe(sp->pipe);
  return 0;
}

void PanelModeTest(ID3D11Device* dev, ID3D11DeviceContext* ctx, const std::wstring& dir, ID3D11ShaderResourceView* panel,
                   ID3D11RenderTargetView* panelClear, const float* blueClear, ID3D11RasterizerState* noCull,
                   const wchar_t* pipeName) {
  ID3DBlob* vsb = Compile(kPackedVs, "vs_5_0");
  ID3DBlob* psb = Compile(kPackedPs, "ps_5_0");
  if (!vsb || !psb) {
    Check(false, "place = panel: the packed panel's shaders compile");
    return;
  }
  ID3D11VertexShader* vs = nullptr;
  ID3D11PixelShader* ps = nullptr;
  ID3D11InputLayout* il = nullptr;
  dev->CreateVertexShader(vsb->GetBufferPointer(), vsb->GetBufferSize(), nullptr, &vs);
  dev->CreatePixelShader(psb->GetBufferPointer(), psb->GetBufferSize(), nullptr, &ps);
  const D3D11_INPUT_ELEMENT_DESC el[] = {
      {"INSTANCEANDMODELDATAINDEX", 0, DXGI_FORMAT_R32G32_UINT, 0, 0, D3D11_INPUT_PER_INSTANCE_DATA, 1},
      {"PACKEDVERTEXDATAA", 0, DXGI_FORMAT_R32G32B32A32_UINT, 1, 0, D3D11_INPUT_PER_VERTEX_DATA, 0},
      {"PACKEDVERTEXDATAB", 0, DXGI_FORMAT_R32G32B32A32_UINT, 1, 16, D3D11_INPUT_PER_VERTEX_DATA, 0},
      {"PACKEDVERTEXDATAC", 0, DXGI_FORMAT_R32G32_UINT, 1, 32, D3D11_INPUT_PER_VERTEX_DATA, 0},
  };
  dev->CreateInputLayout(el, 4, vsb->GetBufferPointer(), vsb->GetBufferSize(), &il);

  // the panel: local x 0..1, y 0.5..-0.5 (texture v runs down), all of the surface
  uint8_t verts[8 * 40] = {};
  PackCorner(0, 0.5f, 0, 0, 0, verts + 3 * 40);   // base vertex 3
  PackCorner(1, 0.5f, 0, 1, 0, verts + 4 * 40);
  PackCorner(1, -0.5f, 0, 1, 1, verts + 5 * 40);
  PackCorner(0, -0.5f, 0, 0, 1, verts + 6 * 40);
  const uint16_t idx[6] = {0, 1, 2, 2, 3, 0};
  const UINT inst[8] = {0, 0, 0, 0, 5, 0, 0, 0};  // start instance 2: record 5
  std::vector<uint8_t> recs(8 * 336, 0);
  const float one = 1.0f;
  // rotation (0, 0, 0, 1), no turn: plain 16-bit parts (q + 1) * 32767.5 (x, y in .z; z, w in .w)
  UINT head[4] = {0, 0, 32767u | (32767u << 16), 32767u | (65535u << 16)};
  memcpy(&head[1], &one, 4);
  const float pos[4] = {0.2f, 0.1f, 0, 0};
  memcpy(recs.data() + 5 * 336, head, 16);
  memcpy(recs.data() + 5 * 336 + 16, pos, 16);
  float view[12 * 4] = {};
  view[16] = 0.5f;  // row 4: clip x = world x / 2
  view[21] = 0.5f;  // row 5: clip y = world y / 2
  view[27] = 0.5f;  // row 6: z 0.5
  view[31] = 1.0f;  // row 7: w 1
  std::vector<float> frame(275 * 4, 0.0f);
  frame[274 * 4] = 0.1f;  // the camera's origin: the panel's world x is 0.1..1.1
  frame[274 * 4 + 1] = 0.1f;
  ID3D11Buffer* vb0 = MakeBuffer(dev, D3D11_BIND_VERTEX_BUFFER, inst, sizeof(inst));
  ID3D11Buffer* vb1 = MakeBuffer(dev, D3D11_BIND_VERTEX_BUFFER, verts, sizeof(verts));
  ID3D11Buffer* ib = MakeBuffer(dev, D3D11_BIND_INDEX_BUFFER, idx, 16);
  ID3D11Buffer* cb0 = MakeBuffer(dev, D3D11_BIND_CONSTANT_BUFFER, view, sizeof(view));
  ID3D11Buffer* cb1 = MakeBuffer(dev, D3D11_BIND_CONSTANT_BUFFER, frame.data(), static_cast<UINT>(frame.size() * 4));
  ID3D11Buffer* t33b = MakeBuffer(dev, D3D11_BIND_SHADER_RESOURCE, recs.data(), static_cast<UINT>(recs.size()), 336);
  ID3D11ShaderResourceView* t33 = nullptr;
  dev->CreateShaderResourceView(t33b, nullptr, &t33);

  D3D11_TEXTURE2D_DESC rd{};
  rd.Width = rd.Height = 256;
  rd.MipLevels = rd.ArraySize = 1;
  rd.Format = DXGI_FORMAT_R8G8B8A8_UNORM_SRGB;
  rd.SampleDesc.Count = 1;
  rd.BindFlags = D3D11_BIND_RENDER_TARGET;
  ID3D11Texture2D* rt = nullptr;
  ID3D11RenderTargetView* rtv = nullptr;
  dev->CreateTexture2D(&rd, nullptr, &rt);
  dev->CreateRenderTargetView(rt, nullptr, &rtv);

  const char ini[] =
      "overlay = 1\r\nsurface = 2200x1800\r\nplace = panel\r\nrect = -0.6 0.25 0.5 0.4\r\nimage = test.bmp\r\n";
  WriteFileBytes(dir + L"\\edexo_hud.ini", ini, sizeof(ini) - 1);

  auto frameDraw = [&] {
    const float black[4] = {0, 0, 0, 1};
    ctx->ClearRenderTargetView(rtv, black);
    ctx->ClearRenderTargetView(panelClear, blueClear);
    const UINT strides[2] = {8, 40}, offs[2] = {0, 0};
    ID3D11Buffer* vbs[2] = {vb0, vb1};
    ctx->IASetInputLayout(il);
    ctx->IASetVertexBuffers(0, 2, vbs, strides, offs);
    ctx->IASetIndexBuffer(ib, DXGI_FORMAT_R16_UINT, 0);
    ctx->IASetPrimitiveTopology(D3D11_PRIMITIVE_TOPOLOGY_TRIANGLELIST);
    ctx->VSSetShader(vs, nullptr, 0);
    ID3D11Buffer* cbs[2] = {cb0, cb1};
    ctx->VSSetConstantBuffers(0, 2, cbs);
    ctx->VSSetShaderResources(33, 1, &t33);
    ctx->PSSetShader(ps, nullptr, 0);
    ctx->PSSetShaderResources(2, 1, &panel);
    ctx->OMSetRenderTargets(1, &rtv, nullptr);
    D3D11_VIEWPORT vp{0, 0, 256, 256, 0, 1};
    ctx->RSSetViewports(1, &vp);
    ctx->RSSetState(noCull);
    ctx->DrawIndexedInstanced(6, 1, 0, 3, 2);
    ctx->Flush();
  };
  // Expected (clip = world / 2, 256 px): the panel at x 134..198, y 96..160; the picture (u -0.6..-0.1, v 0.25..0.65
  // after the cut at 0.4; uncut it would reach v 0.75) at x 96..128, y 112..137.6 (uncut 144).
  UINT hud = 0;
  for (ULONGLONG t1 = GetTickCount64(); GetTickCount64() - t1 < 3000 && !Near(hud, 0xFF0000FF); Sleep(20)) {
    frameDraw();
    hud = Pixel(dev, ctx, rt, 112, 124);
  }
  frameDraw();
  const UINT left = Pixel(dev, ctx, rt, 80, 124), gap = Pixel(dev, ctx, rt, 131, 124), cut = Pixel(dev, ctx, rt, 112, 141),
             onPanel = Pixel(dev, ctx, rt, 166, 128);
  std::printf("place = panel: picture %08X, left of it %08X, gap %08X, below the cut %08X, the panel %08X\n", hud, left,
              gap, cut, onPanel);
  Check(Near(hud, 0xFF0000FF), "place = panel: the picture is drawn beside the panel, through its own placement");
  Check(Near(left, 0xFF000000) && Near(gap, 0xFF000000), "place = panel: only where the rect puts it");
  Check(Near(cut, 0xFF000000), "place = panel: cut at the rect's height");
  Check(Near(onPanel, 0xFFFF0000), "place = panel: the game's panel shows its own picture, untouched");

  // ---- HUD slots: two live pictures, each placed on its own; the edited one outlined; a turn; slots off again.
  // Slot 1 at u -0.6..-0.2 (x 96..121.6), v 0..0.2 (y 96..108.8): green. Slot 2 at u 1.2..1.6 (x 211.2..236.8),
  // v 0.5..0.7 (y 128..140.8): red, outlined (edit = 2). The pictures are 8x4: half as tall as wide on this panel.
  {
    SlotPipe sp;
    sp.done = CreateEventW(nullptr, TRUE, FALSE, nullptr);
    sp.pipe = CreateNamedPipeW(pipeName, PIPE_ACCESS_DUPLEX, PIPE_TYPE_BYTE | PIPE_WAIT, 1, 1 << 20, 1 << 16, 0, nullptr);
    HANDLE th = CreateThread(nullptr, 0, &SlotPipeServer, &sp, 0, nullptr);
    const char slotsIni[] =
        "overlay = 1\r\nimage = live\r\nplace = panel\r\nslotmode = 1\r\nedit = 2\r\nsurface = 2200x1800\r\n"
        "rect = -0.6 0.0 0.4 1.0\r\nslot2.surface = 2200x1800\r\nslot2.rect = 1.2 0.5 0.4 1.0\r\nslot2.turn = 0\r\n";
    WriteFileBytes(dir + L"\\edexo_hud.ini", slotsIni, sizeof(slotsIni) - 1);
    UINT s1 = 0, s2 = 0;
    for (ULONGLONG t1 = GetTickCount64(); GetTickCount64() - t1 < 5000 && !(Near(s1, 0xFF00FF00) && Near(s2, 0xFF0000FF));
         Sleep(20)) {
      frameDraw();
      s1 = Pixel(dev, ctx, rt, 108, 102);
      s2 = Pixel(dev, ctx, rt, 224, 134);
    }
    frameDraw();
    // One pixel in from the quads' edges (x 211.2 and 96): the edge pixel itself fades (the soft edge, checked below).
    const UINT dash = Pixel(dev, ctx, rt, 211, 130), gapOfDash = Pixel(dev, ctx, rt, 212, 134);
    const UINT slot1Edge = Pixel(dev, ctx, rt, 97, 98), slot1Rim = Pixel(dev, ctx, rt, 96, 98);
    auto outline = [](UINT px) {
      const UINT r = px & 255, g = (px >> 8) & 255, b = (px >> 16) & 255;
      return g >= 220 && r <= 60 && b <= 100;
    };
    std::printf("slots: slot 1 %08X, slot 2 %08X, slot 2's edge %08X (dash) %08X (gap), slot 1's edge %08X\n", s1, s2, dash,
                gapOfDash, slot1Edge);
    Check(sp.gotHello && sp.hello[0] == 0x43584445u && sp.hello[1] == 2, "slots: the DLL says hello (EDXC, version 2)");
    Check(Near(s1, 0xFF00FF00), "slots: slot 1's picture where its rect puts it");
    Check(Near(s2, 0xFF0000FF), "slots: slot 2's picture (a version-2 frame) where its own rect puts it");
    Check(outline(dash) && Near(gapOfDash, 0xFF0000FF), "slots: the slot being edited has a green dotted outline");
    Check(Near(slot1Edge, 0xFF00FF00), "slots: the other slot has none");
    {
      const UINT r = slot1Rim & 255, g = (slot1Rim >> 8) & 255, b = (slot1Rim >> 16) & 255;
      std::printf("slots: slot 1's rim pixel %08X\n", slot1Rim);
      Check(g > 40 && g < 235 && r < 30 && b < 30,
            "slots: a picture's edge fades over its last pixel (soft edge, owner 2026-12-15: aliasing)");
    }
    {
      // The size measurement for EDEXO (edexo_hud.seen): both quads 25.6 px wide, 8x4 pictures, so 26 px each.
      std::string seen;
      for (ULONGLONG t2 = GetTickCount64(); GetTickCount64() - t2 < 5000; Sleep(50)) {
        frameDraw();
        std::ifstream sf(dir + L"\\edexo_hud.seen");
        std::stringstream sb;
        sb << sf.rdbuf();
        seen = sb.str();
        if (seen.find("slot2 = ") != std::string::npos) break;
      }
      auto widthOf = [&](const char* key) {
        const size_t at = seen.find(key);
        return at == std::string::npos ? -1 : std::atoi(seen.c_str() + at + std::strlen(key));
      };
      const int w1 = widthOf("slot1 = "), w2 = widthOf("slot2 = ");
      std::printf("slots: measured widths %d and %d px\n", w1, w2);
      Check(w1 >= 24 && w1 <= 28 && w2 >= 24 && w2 <= 28,
            "slots: each slot's on-screen width is measured and written for EDEXO (edexo_hud.seen, a texel per pixel)");
    }

    // turned 60 degrees about its upright middle line: half as wide on this flat view (x 217.6..230.4)
    const char turnIni[] =
        "overlay = 1\r\nimage = live\r\nplace = panel\r\nslotmode = 1\r\nedit = 0\r\nsurface = 2200x1800\r\n"
        "rect = -0.6 0.0 0.4 1.0\r\nslot2.surface = 2200x1800\r\nslot2.rect = 1.2 0.5 0.4 1.0\r\nslot2.turn = 60\r\n";
    WriteFileBytes(dir + L"\\edexo_hud.ini", turnIni, sizeof(turnIni) - 1);
    UINT outer = 0xFF0000FF;
    for (ULONGLONG t1 = GetTickCount64(); GetTickCount64() - t1 < 3000 && !Near(outer, 0xFF000000); Sleep(20)) {
      frameDraw();
      outer = Pixel(dev, ctx, rt, 213, 134);
    }
    const UINT middle = Pixel(dev, ctx, rt, 224, 134), noOutline = Pixel(dev, ctx, rt, 218, 130);
    std::printf("slots: turned: outer part %08X, middle %08X, its edge %08X\n", outer, middle, noOutline);
    Check(Near(outer, 0xFF000000) && Near(middle, 0xFF0000FF), "slots: a turn swings the slot about its middle line");
    Check(!outline(noOutline), "slots: edit = 0 takes the outline away");

    // slots off: slot 2 gone, slot 1 stays
    const char offIni[] =
        "overlay = 1\r\nimage = live\r\nplace = panel\r\nslotmode = 0\r\nsurface = 2200x1800\r\n"
        "rect = -0.6 0.0 0.4 1.0\r\nslot2.surface = 2200x1800\r\nslot2.rect = 1.2 0.5 0.4 1.0\r\n";
    WriteFileBytes(dir + L"\\edexo_hud.ini", offIni, sizeof(offIni) - 1);
    UINT gone = 0xFF0000FF;
    for (ULONGLONG t1 = GetTickCount64(); GetTickCount64() - t1 < 3000 && !Near(gone, 0xFF000000); Sleep(20)) {
      frameDraw();
      gone = Pixel(dev, ctx, rt, 224, 134);
    }
    Check(Near(gone, 0xFF000000) && Near(Pixel(dev, ctx, rt, 108, 102), 0xFF00FF00),
          "slots: slot mode off draws slot 1 alone");
    SetEvent(sp.done);
    if (th) {
      WaitForSingleObject(th, 5000);
      CloseHandle(th);
    }
    CloseHandle(sp.pipe);
    CloseHandle(sp.done);
  }

  // the texture mode again for what follows
  const char back[] = "overlay = 1\r\nsurface = 2200x1800\r\nrect = 0.25 0.25 0.5 0.5\r\nimage = test.bmp\r\n";
  WriteFileBytes(dir + L"\\edexo_hud.ini", back, sizeof(back) - 1);
  ID3D11Buffer* none[2] = {};
  const UINT zero[2] = {};
  ctx->IASetVertexBuffers(0, 2, none, zero, zero);
  ctx->IASetInputLayout(nullptr);
  ID3D11ShaderResourceView* noSrv = nullptr;
  ctx->VSSetShaderResources(33, 1, &noSrv);
  for (auto* p : {vb0, vb1, ib, cb0, cb1, t33b}) p->Release();
  t33->Release();
  rtv->Release();
  rt->Release();
  il->Release();
  vs->Release();
  ps->Release();
  vsb->Release();
  psb->Release();
}

int Count(const std::string& s, const std::string& what) {
  int n = 0;
  for (size_t i = s.find(what); i != std::string::npos; i = s.find(what, i + 1)) ++n;
  return n;
}

// ---- the frame log (framelog.h, owner 2026-12-17) ------------------------------------------------------------------------
// A device with a swap chain (a window never shown); each frame a float target is drawn, its left half NaN, then read
// into the back buffer and presented. A `framelog` file asks for 2 frames: the text, the snapshots (the target as the
// back buffer's draw read it, the back buffer at frame 1's end) and the NaN count are checked.
const char kFlVs[] =
    "float4 main(uint id : SV_VertexID) : SV_Position {\n"
    "  float2 p = float2((id << 1) & 2, id & 2);\n"
    "  return float4(p * float2(2, -2) + float2(-1, 1), 0, 1);\n"
    "}\n";
const char kFlPsNan[] =
    "float4 main(float4 pos : SV_Position) : SV_Target {\n"
    "  if (pos.x < 32) return float4(asfloat(0x7FC00000u).xxx, 1);\n"
    "  return float4(2, 0.5, 0.25, 1);\n"
    "}\n";
const char kFlPsRead[] =
    "Texture2D t0 : register(t0);\n"
    "SamplerState s0 : register(s0);\n"
    "float4 main(float4 pos : SV_Position) : SV_Target { return saturate(t0.Sample(s0, pos.xy / 64)); }\n";

// The frame logs a run left behind (a file each, and a folder each: PNGs, DDS files, the strips).
void DeleteFrameLogs(const std::wstring& dir) {
  WIN32_FIND_DATAW f;
  HANDLE h = FindFirstFileW((dir + L"\\framelog-*").c_str(), &f);
  if (h == INVALID_HANDLE_VALUE) return;
  do {
    const std::wstring p = dir + L"\\" + f.cFileName;
    if (f.dwFileAttributes & FILE_ATTRIBUTE_DIRECTORY) {
      WIN32_FIND_DATAW g;
      HANDLE k = FindFirstFileW((p + L"\\*").c_str(), &g);
      if (k != INVALID_HANDLE_VALUE) {
        do
          if (!(g.dwFileAttributes & FILE_ATTRIBUTE_DIRECTORY)) DeleteFileW((p + L"\\" + g.cFileName).c_str());
        while (FindNextFileW(k, &g));
        FindClose(k);
      }
      RemoveDirectoryW(p.c_str());
    } else {
      DeleteFileW(p.c_str());
    }
  } while (FindNextFileW(h, &f));
  FindClose(h);
}

// The first file matching `pattern` (empty if none), and how many there are.
std::wstring FirstFile(const std::wstring& dir, const std::wstring& pattern, int* count = nullptr) {
  WIN32_FIND_DATAW f;
  std::wstring first;
  int n = 0;
  HANDLE h = FindFirstFileW((dir + L"\\" + pattern).c_str(), &f);
  if (h != INVALID_HANDLE_VALUE) {
    do {
      if (first.empty()) first = dir + L"\\" + f.cFileName;
      ++n;
    } while (FindNextFileW(h, &f));
    FindClose(h);
  }
  if (count) *count = n;
  return first;
}

void FrameLogTest(HMODULE hud, const std::wstring& dir) {
  DeleteFrameLogs(dir);
  WNDCLASSW wc{};
  wc.lpfnWndProc = DefWindowProcW;
  wc.hInstance = GetModuleHandleW(nullptr);
  wc.lpszClassName = L"edexo-hud-selftest";
  RegisterClassW(&wc);
  HWND wnd = CreateWindowExW(0, wc.lpszClassName, L"edexo-hud selftest", WS_OVERLAPPEDWINDOW, 0, 0, 64, 64, nullptr,
                             nullptr, wc.hInstance, nullptr);  // never shown
  Check(wnd != nullptr, "frame log: a hidden window for the swap chain");
  if (!wnd) return;
  auto create = reinterpret_cast<PFN_D3D11_CREATE_DEVICE_AND_SWAP_CHAIN>(
      GetProcAddress(hud, "D3D11CreateDeviceAndSwapChain"));
  DXGI_SWAP_CHAIN_DESC sd{};
  sd.BufferDesc.Width = 64;
  sd.BufferDesc.Height = 64;
  sd.BufferDesc.Format = DXGI_FORMAT_R8G8B8A8_UNORM;
  sd.SampleDesc.Count = 1;
  sd.BufferUsage = DXGI_USAGE_RENDER_TARGET_OUTPUT;
  sd.BufferCount = 2;
  sd.OutputWindow = wnd;
  sd.Windowed = TRUE;
  sd.SwapEffect = DXGI_SWAP_EFFECT_FLIP_DISCARD;
  IDXGISwapChain* swap = nullptr;
  ID3D11Device* dev = nullptr;
  ID3D11DeviceContext* ctx = nullptr;
  HRESULT hr = create ? create(nullptr, D3D_DRIVER_TYPE_HARDWARE, nullptr, 0, nullptr, 0, D3D11_SDK_VERSION, &sd, &swap,
                               &dev, nullptr, &ctx)
                      : E_FAIL;
  Check(SUCCEEDED(hr) && swap && dev && ctx, "frame log: a device with a swap chain through the DLL");
  if (FAILED(hr) || !swap || !dev || !ctx) {
    DestroyWindow(wnd);
    return;
  }
  ID3D11Texture2D* bb = nullptr;
  swap->GetBuffer(0, __uuidof(ID3D11Texture2D), reinterpret_cast<void**>(&bb));
  ID3D11RenderTargetView* bbv = nullptr;
  if (bb) dev->CreateRenderTargetView(bb, nullptr, &bbv);
  D3D11_TEXTURE2D_DESC td{};
  td.Width = td.Height = 64;
  td.MipLevels = td.ArraySize = 1;
  td.Format = DXGI_FORMAT_R16G16B16A16_FLOAT;
  td.SampleDesc.Count = 1;
  td.BindFlags = D3D11_BIND_RENDER_TARGET | D3D11_BIND_SHADER_RESOURCE;
  ID3D11Texture2D* hdr = nullptr;
  ID3D11RenderTargetView* hdrRtv = nullptr;
  ID3D11ShaderResourceView* hdrSrv = nullptr;
  if (SUCCEEDED(dev->CreateTexture2D(&td, nullptr, &hdr))) {
    dev->CreateRenderTargetView(hdr, nullptr, &hdrRtv);
    dev->CreateShaderResourceView(hdr, nullptr, &hdrSrv);
  }
  ID3DBlob* vsb = Compile(kFlVs, "vs_5_0");
  ID3DBlob* pnb = Compile(kFlPsNan, "ps_5_0");
  ID3DBlob* prb = Compile(kFlPsRead, "ps_5_0");
  ID3D11VertexShader* vs = nullptr;
  ID3D11PixelShader* psNan = nullptr;
  ID3D11PixelShader* psRead = nullptr;
  if (vsb) dev->CreateVertexShader(vsb->GetBufferPointer(), vsb->GetBufferSize(), nullptr, &vs);
  if (pnb) dev->CreatePixelShader(pnb->GetBufferPointer(), pnb->GetBufferSize(), nullptr, &psNan);
  if (prb) dev->CreatePixelShader(prb->GetBufferPointer(), prb->GetBufferSize(), nullptr, &psRead);
  D3D11_SAMPLER_DESC smd{};
  smd.Filter = D3D11_FILTER_MIN_MAG_MIP_LINEAR;
  smd.AddressU = smd.AddressV = smd.AddressW = D3D11_TEXTURE_ADDRESS_WRAP;  // as the game's icon sampler (texfix.h)
  smd.MaxLOD = D3D11_FLOAT32_MAX;
  ID3D11SamplerState* smp = nullptr;
  dev->CreateSamplerState(&smd, &smp);
  D3D11_RASTERIZER_DESC rsd{};
  rsd.FillMode = D3D11_FILL_SOLID;
  rsd.CullMode = D3D11_CULL_NONE;
  rsd.DepthClipEnable = TRUE;
  ID3D11RasterizerState* rs = nullptr;
  dev->CreateRasterizerState(&rsd, &rs);
  Check(bbv && hdrRtv && hdrSrv && vs && psNan && psRead && smp && rs, "frame log: the test's targets and shaders");

  // The texture fix for the read shader (by its fingerprint, FNV-1a 64 as the DLL takes it): its draw must read through
  // a clamped copy of the wrap sampler.
  unsigned long long fp = 1469598103934665603ull;
  if (prb) {
    const auto* b = static_cast<const unsigned char*>(prb->GetBufferPointer());
    for (SIZE_T i = 0; i < prb->GetBufferSize(); ++i) fp = (fp ^ b[i]) * 1099511628211ull;
  }
  char fix[160];
  snprintf(fix, sizeof(fix), "fix = 1\r\nmode = clamp\r\nps = %016llX\r\n", fp);
  WriteFileBytes(dir + L"\\texture_fix.ini", fix, static_cast<DWORD>(strlen(fix)));
  Sleep(800);  // the worker reads it within 300 ms
  const char ask[] = "frames = 2\r\n";
  WriteFileBytes(dir + L"\\framelog", ask, sizeof(ask) - 1);
  const D3D11_VIEWPORT vp{0, 0, 64, 64, 0, 1};
  const float black[4] = {0, 0, 0, 1};
  ID3D11ShaderResourceView* none = nullptr;
  std::wstring txt;
  for (ULONGLONG t0 = GetTickCount64(); GetTickCount64() - t0 < 10000 && txt.empty();) {
    if (bbv && hdrRtv) {
      ctx->ClearRenderTargetView(hdrRtv, black);
      ctx->OMSetRenderTargets(1, &hdrRtv, nullptr);
      ctx->RSSetViewports(1, &vp);
      ctx->RSSetState(rs);
      ctx->IASetPrimitiveTopology(D3D11_PRIMITIVE_TOPOLOGY_TRIANGLELIST);
      ctx->IASetInputLayout(nullptr);
      ctx->VSSetShader(vs, nullptr, 0);
      ctx->PSSetShader(psNan, nullptr, 0);
      ctx->Draw(3, 0);
      ctx->OMSetRenderTargets(1, &bbv, nullptr);
      ctx->PSSetShader(psRead, nullptr, 0);
      ctx->PSSetShaderResources(0, 1, &hdrSrv);
      ctx->PSSetSamplers(0, 1, &smp);
      ctx->Draw(3, 0);
      ctx->PSSetShaderResources(0, 1, &none);
    }
    swap->Present(0, 0);
    Sleep(15);
    txt = FirstFile(dir, L"framelog-*.txt");
  }
  Sleep(500);  // the writer's last bytes
  Check(!txt.empty(), "frame log: the `framelog` file got a capture, written as framelog-<time>.txt");
  std::string text;
  if (!txt.empty()) {
    std::ifstream f(txt, std::ios::binary);
    std::stringstream ss;
    ss << f.rdbuf();
    text = ss.str();
  }
  Check(text.find("at a frame's first draw") != std::string::npos,
        "frame log: the capture started at a frame's first draw (after the back buffer)");
  Check(text.find("---- frame 2") != std::string::npos && text.find("---- frame 3") == std::string::npos,
        "frame log: frames = 2 gave two whole frames");
  Check(text.find("Texture2D 64x64 mips 1 array 1 R16G16B16A16_FLOAT") != std::string::npos &&
            text.find("BACK BUFFER") != std::string::npos && text.find("*BB") != std::string::npos,
        "frame log: the float target and the back buffer described, the back buffer marked");
  Check(text.find("ClearRenderTargetView R") != std::string::npos, "frame log: the clears logged");
  Check(text.find(" ps=") != std::string::npos && text.find(" vs=") != std::string::npos &&
            text.find("ps=?") == std::string::npos && text.find("vs=?") == std::string::npos,
        "frame log: every draw's shaders known by their fingerprint");
  Check(text.find("trilinear") != std::string::npos && text.find("address wrap wrap wrap") != std::string::npos,
        "frame log: the sampler described");
  Check(text.find("address clamp clamp clamp") != std::string::npos,
        "texture fix: the listed shader's draw read through a clamped copy of the wrap sampler");
  Check(text.find("nan 2048") != std::string::npos && text.find("tone-mapped") != std::string::npos,
        "frame log: the float target's 2048 NaN pixels counted, its values above 1 tone-mapped");
  Check(text.find("-read-") != std::string::npos && text.find("final-frame1") != std::string::npos,
        "frame log: snapshots of the target as read and of the back buffer at frame 1's end");
  int pngs = 0;
  const std::wstring folder = txt.empty() ? std::wstring() : txt.substr(0, txt.size() - 4);
  if (!folder.empty()) FirstFile(folder, L"*.png", &pngs);
  Check(pngs >= 2, "frame log: the snapshots saved as PNG");
  int ddss = 0;
  if (!folder.empty()) FirstFile(folder, L"*.dds", &ddss);
  Check(ddss >= 1 && text.find("raw values in the .dds") != std::string::npos,
        "frame log: the float target's raw values saved as DDS too");
  // The strips: 32 rows of each screen-size target after every draw of frame 1. The float target is the back buffer's
  // size, so its strip after the NaN draw holds NaN at x 0 and 2.0 (half 0x4000) in red at x 40.
  std::string stripsTxt, stripsBin;
  if (!folder.empty()) {
    std::ifstream a(folder + L"\\strips.txt", std::ios::binary), b(folder + L"\\strips.bin", std::ios::binary);
    std::stringstream sa, sb;
    sa << a.rdbuf();
    sb << b.rdbuf();
    stripsTxt = sa.str();
    stripsBin = sb.str();
  }
  bool stripOk = false;
  for (size_t at = stripsTxt.find('\n'); at != std::string::npos && at + 1 < stripsTxt.size();
       at = stripsTxt.find('\n', at + 1)) {
    int n = 0, res = 0;
    unsigned long long call = 0;
    char fmt[48] = {};
    unsigned w = 0, rows = 0, bpp = 0;
    size_t off = 0;
    if (sscanf_s(stripsTxt.c_str() + at + 1, "%d %llu R%d %47s %u %u %u %zu", &n, &call, &res, fmt,
                 static_cast<unsigned>(sizeof(fmt)), &w, &rows, &bpp, &off) != 8)
      continue;
    if (strcmp(fmt, "R16G16B16A16_FLOAT") || w != 64 || rows != 32 || bpp != 8) continue;
    if (off + 64 * 32 * 8 > stripsBin.size()) break;
    uint16_t p0 = 0, p40 = 0;
    memcpy(&p0, stripsBin.data() + off, 2);
    memcpy(&p40, stripsBin.data() + off + 40 * 8, 2);
    stripOk = (p0 & 0x7C00) == 0x7C00 && (p0 & 0x3FF) != 0 && p40 == 0x4000;
    break;
  }
  Check(stripOk && stripsTxt.find("R8G8B8A8_UNORM 64 32 4") != std::string::npos,
        "frame log: strips.txt/.bin hold the float target's rows after its draw (NaN at x 0, 2.0 at x 40) and the "
        "back buffer's");
  Check(text.find("FAULT") == std::string::npos, "frame log: no faults");

  // The watch (owner 2026-12-18): `watch = 1` waits. The float target, drawn every frame from the start, is routine; a
  // new 64x64 RGBA8 picture drawn from 1.5 s on starts the capture at that draw, with the pixel shader's constants
  // (1.5 2 3 4) and the picture saved after the draw.
  {
    DeleteFrameLogs(dir);
    D3D11_TEXTURE2D_DESC wd{};
    wd.Width = wd.Height = 64;
    wd.MipLevels = wd.ArraySize = 1;
    wd.Format = DXGI_FORMAT_R8G8B8A8_UNORM;
    wd.SampleDesc.Count = 1;
    wd.BindFlags = D3D11_BIND_RENDER_TARGET | D3D11_BIND_SHADER_RESOURCE;
    ID3D11Texture2D* wpic = nullptr;
    ID3D11RenderTargetView* wrtv = nullptr;
    if (SUCCEEDED(dev->CreateTexture2D(&wd, nullptr, &wpic))) dev->CreateRenderTargetView(wpic, nullptr, &wrtv);
    const float wvals[4] = {1.5f, 2.0f, 3.0f, 4.0f};
    D3D11_BUFFER_DESC cbd{};
    cbd.ByteWidth = 16;
    cbd.Usage = D3D11_USAGE_DEFAULT;
    cbd.BindFlags = D3D11_BIND_CONSTANT_BUFFER;
    const D3D11_SUBRESOURCE_DATA cbinit{wvals, 0, 0};
    ID3D11Buffer* wcb = nullptr;
    dev->CreateBuffer(&cbd, &cbinit, &wcb);
    ID3DBlob* pkb = Compile("cbuffer k : register(b0) { float4 v; };\n"
                            "float4 main(float4 pos : SV_Position) : SV_Target { return v / 4; }\n",
                            "ps_5_0");
    ID3D11PixelShader* psK = nullptr;
    if (pkb) dev->CreatePixelShader(pkb->GetBufferPointer(), pkb->GetBufferSize(), nullptr, &psK);
    // A 4x1 palette the draw reads (a plain texture, not a target): the watch saves small uncompressed ones too.
    const uint32_t palPx[4] = {0xFF0000FFu, 0xFF00FF00u, 0xFFFF0000u, 0xFFFFFFFFu};
    D3D11_TEXTURE2D_DESC pald{};
    pald.Width = 4;
    pald.Height = 1;
    pald.MipLevels = pald.ArraySize = 1;
    pald.Format = DXGI_FORMAT_R8G8B8A8_UNORM;
    pald.SampleDesc.Count = 1;
    pald.BindFlags = D3D11_BIND_SHADER_RESOURCE;
    const D3D11_SUBRESOURCE_DATA palInit{palPx, 16, 0};
    ID3D11Texture2D* pal = nullptr;
    ID3D11ShaderResourceView* palSrv = nullptr;
    if (SUCCEEDED(dev->CreateTexture2D(&pald, &palInit, &pal))) dev->CreateShaderResourceView(pal, nullptr, &palSrv);
    Check(wrtv && wcb && psK && palSrv, "frame log watch: the new picture, its constants, its palette and its shader");
    const char watchAsk[] = "watch = 1\r\nframes = 1\r\nwarm_ms = 1000\r\n";
    WriteFileBytes(dir + L"\\framelog", watchAsk, sizeof(watchAsk) - 1);
    std::wstring wtxt;
    const ULONGLONG w0 = GetTickCount64();
    while (GetTickCount64() - w0 < 12000 && wtxt.empty()) {
      if (bbv && hdrRtv && wrtv && psK) {
        ctx->ClearRenderTargetView(hdrRtv, black);
        ctx->OMSetRenderTargets(1, &hdrRtv, nullptr);
        ctx->RSSetViewports(1, &vp);
        ctx->RSSetState(rs);
        ctx->IASetPrimitiveTopology(D3D11_PRIMITIVE_TOPOLOGY_TRIANGLELIST);
        ctx->IASetInputLayout(nullptr);
        ctx->VSSetShader(vs, nullptr, 0);
        ctx->PSSetShader(psNan, nullptr, 0);
        ctx->Draw(3, 0);
        if (GetTickCount64() - w0 > 1500) {
          ctx->OMSetRenderTargets(1, &wrtv, nullptr);
          ctx->PSSetShader(psK, nullptr, 0);
          ctx->PSSetConstantBuffers(0, 1, &wcb);
          ctx->PSSetShaderResources(0, 1, &palSrv);
          ctx->Draw(3, 0);
          ctx->PSSetShaderResources(0, 1, &none);
        }
        ctx->OMSetRenderTargets(1, &bbv, nullptr);
        ctx->PSSetShader(psRead, nullptr, 0);
        ctx->PSSetShaderResources(0, 1, &hdrSrv);
        ctx->PSSetSamplers(0, 1, &smp);
        ctx->Draw(3, 0);
        ctx->PSSetShaderResources(0, 1, &none);
      }
      swap->Present(0, 0);
      Sleep(15);
      wtxt = FirstFile(dir, L"framelog-*.txt");
    }
    Sleep(500);
    std::string wt;
    if (!wtxt.empty()) {
      std::ifstream f(wtxt, std::ios::binary);
      std::stringstream ss;
      ss << f.rdbuf();
      wt = ss.str();
    }
    Check(wt.find("capture started by the watch") != std::string::npos &&
              wt.find("square picture not written in the watch's warm-up: 64x64 R8G8B8A8_UNORM") != std::string::npos,
          "frame log watch: started by the new RGBA8 picture, not by the float target drawn from the start");
    Check(wt.find(" cb=[ps0=K") != std::string::npos, "frame log watch: the draw's pixel shader constants listed");
    Check(wt.find("c0: 1.5 2 3 4 |") != std::string::npos, "frame log watch: the constants' values (1.5 2 3 4)");
    std::wstring wfolder = wtxt.empty() ? std::wstring() : wtxt.substr(0, wtxt.size() - 4);
    int afters = 0;
    if (!wfolder.empty()) FirstFile(wfolder, L"*-after-*.png", &afters);
    Check(afters >= 1, "frame log watch: the picture saved after the draw that wrote it");
    Check(wt.find("as call #") != std::string::npos && wt.find("(4x1 R8G8B8A8_UNORM)") != std::string::npos,
          "frame log watch: the small palette the draw read saved too");
    Check(wt.find("FAULT") == std::string::npos, "frame log watch: no faults");
    if (palSrv) palSrv->Release();
    if (pal) pal->Release();
    if (psK) psK->Release();
    if (pkb) pkb->Release();
    if (wcb) wcb->Release();
    if (wrtv) wrtv->Release();
    if (wpic) wpic->Release();
  }

  // The GGG detector (gggdetect.h): with the `ggg-detector` file, a planet picture's draw (full-screen triangle into a
  // square R32_FLOAT + RGBA8 + RGBA8 set, t0 a 256x1 palette, pixel shader constants in slot 2) gives a palette PNG, its
  // constants and a palettes.tsv row; a green palette also a ggg-found.tsv row and a log line. Only in the owner's
  // build: the others ignore the file.
  {
    const std::wstring gdir = dir + L"\\ggg-palettes";
    const std::wstring gpdir = gdir + L"\\pictures";
    for (const wchar_t* pat : {L"\\*.png", L"\\*.f32"}) {
      WIN32_FIND_DATAW fd;
      HANDLE fh = FindFirstFileW((gpdir + pat).c_str(), &fd);
      if (fh != INVALID_HANDLE_VALUE) {
        do DeleteFileW((gpdir + L"\\" + fd.cFileName).c_str());
        while (FindNextFileW(fh, &fd));
        FindClose(fh);
      }
    }
    RemoveDirectoryW(gpdir.c_str());
    for (const wchar_t* pat : {L"\\*.png", L"\\*.bin", L"\\*.tsv"}) {
      WIN32_FIND_DATAW fd;
      HANDLE fh = FindFirstFileW((gdir + pat).c_str(), &fd);
      if (fh != INVALID_HANDLE_VALUE) {
        do DeleteFileW((gdir + L"\\" + fd.cFileName).c_str());
        while (FindNextFileW(fh, &fd));
        FindClose(fh);
      }
    }
    RemoveDirectoryW(gdir.c_str());
    ID3D11Texture2D* gt[3] = {};
    ID3D11RenderTargetView* gr[3] = {};
    const DXGI_FORMAT gf[3] = {DXGI_FORMAT_R32_FLOAT, DXGI_FORMAT_R8G8B8A8_UNORM, DXGI_FORMAT_R8G8B8A8_UNORM};
    for (int i = 0; i < 3; ++i) {
      D3D11_TEXTURE2D_DESC gtd{};
      gtd.Width = gtd.Height = 32;
      gtd.MipLevels = gtd.ArraySize = 1;
      gtd.Format = gf[i];
      gtd.SampleDesc.Count = 1;
      gtd.BindFlags = D3D11_BIND_RENDER_TARGET | D3D11_BIND_SHADER_RESOURCE;
      if (SUCCEEDED(dev->CreateTexture2D(&gtd, nullptr, &gt[i]))) dev->CreateRenderTargetView(gt[i], nullptr, &gr[i]);
    }
    uint32_t gpal[256];
    for (int i = 0; i < 256; ++i) gpal[i] = i >= 200 ? 0xFF00E600u : 0xFF808080u;  // grey, green from 200 on (ABGR)
    D3D11_TEXTURE2D_DESC gpd{};
    gpd.Width = 256;
    gpd.Height = 1;
    gpd.MipLevels = gpd.ArraySize = 1;
    gpd.Format = DXGI_FORMAT_R8G8B8A8_UNORM;
    gpd.SampleDesc.Count = 1;
    gpd.BindFlags = D3D11_BIND_SHADER_RESOURCE;
    const D3D11_SUBRESOURCE_DATA gpi{gpal, 1024, 0};
    ID3D11Texture2D* gpt = nullptr;
    ID3D11ShaderResourceView* gps = nullptr;
    if (SUCCEEDED(dev->CreateTexture2D(&gpd, &gpi, &gpt))) dev->CreateShaderResourceView(gpt, nullptr, &gps);
    uint32_t gk[16] = {};
    gk[0] = 0x12345678u;
    const float gkf[12] = {-1.0f, 0.0f, 0.0f, 232.9f, 8.0f, 1.0055f, 0.9945f, 1.0055f, 0, 0, 0, 0};
    memcpy(gk + 4, gkf, sizeof(gkf));
    D3D11_BUFFER_DESC gbd{};
    gbd.ByteWidth = sizeof(gk);
    gbd.Usage = D3D11_USAGE_DEFAULT;
    gbd.BindFlags = D3D11_BIND_CONSTANT_BUFFER;
    const D3D11_SUBRESOURCE_DATA gbi{gk, 0, 0};
    ID3D11Buffer* gcb = nullptr;
    dev->CreateBuffer(&gbd, &gbi, &gcb);
    ID3DBlob* gpb = Compile("cbuffer k : register(b2) { float4 v; };\n"
                            "Texture2D pal : register(t0);\n"
                            "struct O { float a : SV_Target0; float4 b : SV_Target1; float4 c : SV_Target2; };\n"
                            "O main(float4 pos : SV_Position) { O o; float4 p = pal.Load(int3(200, 0, 0)) + v * 0;\n"
                            "  o.a = p.g; o.b = p; o.c = float4(1, 0, 0, 1); return o; }\n",
                            "ps_5_0");
    ID3D11PixelShader* gpsh = nullptr;
    if (gpb) dev->CreatePixelShader(gpb->GetBufferPointer(), gpb->GetBufferSize(), nullptr, &gpsh);
    Check(gr[0] && gr[1] && gr[2] && gps && gcb && gpsh, "GGG detector: the planet-shaped draw's targets, palette and constants");
    WriteFileBytes(dir + L"\\ggg-detector", "", 0);
    const std::wstring tsv = gdir + L"\\palettes.tsv";
    const ULONGLONG g0 = GetTickCount64();
    while (GetTickCount64() - g0 < (g_ggg ? 6000u : 2500u) &&
           GetFileAttributesW(tsv.c_str()) == INVALID_FILE_ATTRIBUTES) {
      if (gr[0] && gps && gcb && gpsh) {
        D3D11_VIEWPORT gv{0, 0, 32, 32, 0, 1};
        ctx->OMSetRenderTargets(3, gr, nullptr);
        ctx->RSSetViewports(1, &gv);
        ctx->RSSetState(rs);
        ctx->IASetPrimitiveTopology(D3D11_PRIMITIVE_TOPOLOGY_TRIANGLELIST);
        ctx->IASetInputLayout(nullptr);
        ctx->VSSetShader(vs, nullptr, 0);
        ctx->PSSetShader(gpsh, nullptr, 0);
        ctx->PSSetConstantBuffers(2, 1, &gcb);
        ctx->PSSetShaderResources(0, 1, &gps);
        ctx->DrawInstanced(3, 1, 0, 0);
        ctx->PSSetShaderResources(0, 1, &none);
        ctx->OMSetRenderTargets(1, &gr[1], nullptr);
        ctx->PSSetShader(psNan, nullptr, 0);
        for (int i = 0; i < 300; ++i) ctx->Draw(3, 0);  // the read-back is looked at every 128 draws
      }
      swap->Present(0, 0);
      Sleep(30);
    }
    Sleep(700);  // the worker writes every 300 ms
    std::string gt1, gfound, glog;
    {
      std::ifstream f(tsv, std::ios::binary);
      std::stringstream ss;
      ss << f.rdbuf();
      gt1 = ss.str();
    }
    {
      std::ifstream f(gdir + L"\\ggg-found.tsv", std::ios::binary);
      std::stringstream ss;
      ss << f.rdbuf();
      gfound = ss.str();
    }
    {
      std::ifstream f(dir + L"\\edexo_hud.log", std::ios::binary);
      std::stringstream ss;
      ss << f.rdbuf();
      glog = ss.str();
    }
    int gpngs = 0, gbins = 0, gpics = 0, gf32s = 0;
    FirstFile(gdir, L"*.png", &gpngs);
    FirstFile(gdir, L"*.bin", &gbins);
    FirstFile(gpdir, L"*-32px-?.png", &gpics);
    const std::wstring gf32 = FirstFile(gpdir, L"*-32px-0.f32", &gf32s);
    std::string gf32b;
    if (!gf32.empty()) {
      std::ifstream f(gf32, std::ios::binary);
      std::stringstream ss;
      ss << f.rdbuf();
      gf32b = ss.str();
    }
    float gfirst = 0;
    if (gf32b.size() >= 4) memcpy(&gfirst, gf32b.data(), 4);
    if (g_ggg) {
      Check(gt1.find("\t256x1\t32\t") != std::string::npos && gt1.find("\t12345678\t") != std::string::npos,
            "GGG detector: the palette's row (256x1, picture 32 px, slot 2's first word)");
      Check(gt1.find("\t-1 0 0 232.9\t8 1.0055 0.9945 1.0055\t") != std::string::npos,
            "GGG detector: the constants c1 and c2 in the row");
      Check(gt1.find("\t56\t200\t255\t") != std::string::npos, "GGG detector: 56 green entries, columns 200-255");
      Check(gpngs == 1 && gbins == 1, "GGG detector: one PNG and one .bin (the same palette drawn again is not written)");
      Check(gfound.find("\t12345678\t") != std::string::npos && glog.find("GGG detector: GREEN palette") != std::string::npos,
            "GGG detector: the green palette in ggg-found.tsv and the log");
      Check(gpics == 2 && gf32s == 1, "GGG detector: the finished picture once (targets 1 and 2 as PNG, target 0 as .f32)");
      Check(gf32b.size() == 32 * 32 * 4 && gfirst > 0.90f && gfirst < 0.905f,
            "GGG detector: the picture's target 0 holds what the draw wrote (32 x 32 floats, 0.902)");
      Check(glog.find("GGG detector: FAULT") == std::string::npos, "GGG detector: no faults");
    } else {
      Check(gt1.empty() && gpngs == 0 && gpics == 0 && gf32s == 0 && glog.find("GGG detector") == std::string::npos,
            "GGG detector: not in this build (the ggg-detector file is ignored)");
    }
    DeleteFileW((dir + L"\\ggg-detector").c_str());
    if (gpsh) gpsh->Release();
    if (gpb) gpb->Release();
    if (gcb) gcb->Release();
    if (gps) gps->Release();
    if (gpt) gpt->Release();
    for (int i = 0; i < 3; ++i) {
      if (gr[i]) gr[i]->Release();
      if (gt[i]) gt[i]->Release();
    }
  }

  // The texture fix, mode clean: an 8x8 picture, read point by point by the listed shader into a 64x64 target. Columns
  // 0-1 red with alpha 3 (an island of its own), column 2 empty, column 3 red with alpha 3 touching columns 4-7, green
  // with alpha 255. Floor 8: all alpha 3 reads 0 (colour kept); floor 0 (a live change, the copy made again): alpha 3
  // again; island 8: only the lone island's alpha reads 0.
  uint32_t pic[64];
  for (int i = 0; i < 64; ++i) {
    const int col = i % 8;  // R8G8B8A8 as 0xAABBGGRR
    pic[i] = col == 2 ? 0u : col < 4 ? 0x030000FFu : 0xFF00FF00u;
  }
  D3D11_TEXTURE2D_DESC pd{};
  pd.Width = pd.Height = 8;
  pd.MipLevels = pd.ArraySize = 1;
  pd.Format = DXGI_FORMAT_R8G8B8A8_UNORM;
  pd.SampleDesc.Count = 1;
  pd.BindFlags = D3D11_BIND_SHADER_RESOURCE;
  const D3D11_SUBRESOURCE_DATA pinit{pic, 32, 0};
  ID3D11Texture2D* ptex = nullptr;
  ID3D11ShaderResourceView* psrv = nullptr;
  if (SUCCEEDED(dev->CreateTexture2D(&pd, &pinit, &ptex))) dev->CreateShaderResourceView(ptex, nullptr, &psrv);
  D3D11_TEXTURE2D_DESC od{};
  od.Width = od.Height = 64;
  od.MipLevels = od.ArraySize = 1;
  od.Format = DXGI_FORMAT_R8G8B8A8_UNORM;
  od.SampleDesc.Count = 1;
  od.BindFlags = D3D11_BIND_RENDER_TARGET;
  ID3D11Texture2D* otex = nullptr;
  ID3D11RenderTargetView* ortv = nullptr;
  if (SUCCEEDED(dev->CreateTexture2D(&od, nullptr, &otex))) dev->CreateRenderTargetView(otex, nullptr, &ortv);
  od.BindFlags = 0;
  od.Usage = D3D11_USAGE_STAGING;
  od.CPUAccessFlags = D3D11_CPU_ACCESS_READ;
  ID3D11Texture2D* ost = nullptr;
  dev->CreateTexture2D(&od, nullptr, &ost);
  D3D11_SAMPLER_DESC pointd{};
  pointd.Filter = D3D11_FILTER_MIN_MAG_MIP_POINT;
  pointd.AddressU = pointd.AddressV = pointd.AddressW = D3D11_TEXTURE_ADDRESS_CLAMP;
  pointd.MaxLOD = D3D11_FLOAT32_MAX;
  ID3D11SamplerState* point = nullptr;
  dev->CreateSamplerState(&pointd, &point);
  Check(psrv && ortv && ost && point, "texture fix: the clean test's picture, target and sampler");
  // Draws the picture through the listed shader; returns the target's pixels at x 10, 50 and 28 of row 32 (the middle),
  // as 0xAABBGGRR (x 10: the picture's column 1, the lone island; x 28: column 3, faint but touching the green).
  uint32_t inner = 0;
  auto readBoth = [&](uint32_t* left, uint32_t* right) {
    *left = *right = inner = 0;
    if (!psrv || !ortv || !ost || !point) return;
    const float clear[4] = {0, 0, 0, 0};
    ctx->ClearRenderTargetView(ortv, clear);
    ctx->OMSetRenderTargets(1, &ortv, nullptr);
    ctx->RSSetViewports(1, &vp);
    ctx->RSSetState(rs);
    ctx->IASetPrimitiveTopology(D3D11_PRIMITIVE_TOPOLOGY_TRIANGLELIST);
    ctx->IASetInputLayout(nullptr);
    ctx->VSSetShader(vs, nullptr, 0);
    ctx->PSSetShader(psRead, nullptr, 0);
    ctx->PSSetShaderResources(0, 1, &psrv);
    ctx->PSSetSamplers(0, 1, &point);
    ctx->Draw(3, 0);
    ctx->PSSetShaderResources(0, 1, &none);
    ctx->CopyResource(ost, otex);
    D3D11_MAPPED_SUBRESOURCE m{};
    if (SUCCEEDED(ctx->Map(ost, 0, D3D11_MAP_READ, 0, &m))) {
      const auto* row = reinterpret_cast<const uint32_t*>(static_cast<const uint8_t*>(m.pData) + m.RowPitch * 32);
      *left = row[10];
      *right = row[50];
      inner = row[28];
      ctx->Unmap(ost, 0);
    }
  };
  snprintf(fix, sizeof(fix), "fix = 1\r\nmode = clean\r\nfloor = 8\r\nisland = 0\r\nps = %016llX\r\n", fp);
  WriteFileBytes(dir + L"\\texture_fix.ini", fix, static_cast<DWORD>(strlen(fix)));
  Sleep(800);
  uint32_t left = 0, right = 0;
  readBoth(&left, &right);
  Check(left == 0x000000FFu && inner == 0x000000FFu && right == 0xFF00FF00u,
        "texture fix, clean, floor 8: alpha 3 read as 0 (red kept), alpha 255 untouched");
  snprintf(fix, sizeof(fix), "fix = 1\r\nmode = clean\r\nfloor = 0\r\nisland = 0\r\nps = %016llX\r\n", fp);
  WriteFileBytes(dir + L"\\texture_fix.ini", fix, static_cast<DWORD>(strlen(fix)));
  Sleep(800);
  readBoth(&left, &right);
  Check(left == 0x030000FFu && inner == 0x030000FFu && right == 0xFF00FF00u,
        "texture fix, clean, floor 0 (changed live): alpha 3 kept");
  snprintf(fix, sizeof(fix), "fix = 1\r\nmode = clean\r\nfloor = 0\r\nisland = 8\r\nps = %016llX\r\n", fp);
  WriteFileBytes(dir + L"\\texture_fix.ini", fix, static_cast<DWORD>(strlen(fix)));
  Sleep(800);
  readBoth(&left, &right);
  Check(left == 0x000000FFu && inner == 0x030000FFu && right == 0xFF00FF00u,
        "texture fix, clean, island 8: the lone faint island read with alpha 0, the faint texels touching green kept 3");
  snprintf(fix, sizeof(fix), "fix = 0\r\n");
  WriteFileBytes(dir + L"\\texture_fix.ini", fix, static_cast<DWORD>(strlen(fix)));
  Sleep(800);
  readBoth(&left, &right);
  Check(left == 0x030000FFu, "texture fix off: the game's own picture read");
  if (point) point->Release();
  if (ost) ost->Release();
  if (ortv) ortv->Release();
  if (otex) otex->Release();
  if (psrv) psrv->Release();
  if (ptex) ptex->Release();

  if (rs) rs->Release();
  if (smp) smp->Release();
  if (psRead) psRead->Release();
  if (psNan) psNan->Release();
  if (vs) vs->Release();
  if (prb) prb->Release();
  if (pnb) pnb->Release();
  if (vsb) vsb->Release();
  if (hdrSrv) hdrSrv->Release();
  if (hdrRtv) hdrRtv->Release();
  if (hdr) hdr->Release();
  if (bbv) bbv->Release();
  if (bb) bb->Release();
  ctx->ClearState();
  ctx->Flush();
  ctx->Release();
  swap->Release();
  dev->Release();
  DestroyWindow(wnd);
  UnregisterClassW(wc.lpszClassName, wc.hInstance);
}
}  // namespace

int wmain(int argc, wchar_t** argv) {
  if (argc < 3) {
    std::printf("usage: selftest.exe <log dir> <edexo_hud.dll>\n");
    return 2;
  }
  g_ggg = argc > 3 && lstrcmpW(argv[3], L"ggg") == 0;
  SetEnvironmentVariableW(L"EDEXO_HUD_LOG_DIR", argv[1]);
  const std::wstring dir = argv[1];
  DeleteFileW((dir + L"\\surface-2200x1800.png").c_str());
  DeleteFileW((dir + L"\\texture_fix.ini").c_str());  // made again with the defaults
  DeleteFileW((dir + L"\\surface-2200x1800-opaque.png").c_str());
  const char ini[] = "overlay = 1\r\nsurface = 2200x1800\r\nrect = 0.25 0.25 0.5 0.5\r\nimage = test.bmp\r\n";
  WriteFileBytes(dir + L"\\edexo_hud.ini", ini, sizeof(ini) - 1);
  WriteRedBmp(dir + L"\\test.bmp");
  WriteFileBytes(dir + L"\\dump", "", 0);
  wchar_t pipeName[96];
  swprintf_s(pipeName, L"\\\\.\\pipe\\edexo-hud-selftest-%lu", GetCurrentProcessId());
  SetEnvironmentVariableW(L"EDEXO_HUD_PIPE", pipeName);
  HANDLE pipe = CreateNamedPipeW(pipeName, PIPE_ACCESS_OUTBOUND, PIPE_TYPE_BYTE | PIPE_WAIT, 1, 1 << 20, 0, 0, nullptr);
  HANDLE server = pipe != INVALID_HANDLE_VALUE ? CreateThread(nullptr, 0, &PipeServer, pipe, 0, nullptr) : nullptr;
  HMODULE hud = LoadLibraryW(argv[2]);
  Check(hud != nullptr, "the DLL loads");
  if (!hud) return 1;

  // A forwarded export answers as Windows' own does (D3DKMTCloseAdapter with adapter 0: an error, the same one). The
  // first call into the DLL: its thunk finds g_real empty, loads Windows' d3d11 (not in DllMain) and passes the
  // argument on unchanged (review 2026-12-18).
  wchar_t sys[MAX_PATH];
  GetSystemDirectoryW(sys, MAX_PATH);
  lstrcatW(sys, L"\\d3d11.dll");
  HMODULE real = LoadLibraryW(sys);
  using Close_t = LONG(WINAPI*)(const void*);
  auto ours = reinterpret_cast<Close_t>(GetProcAddress(hud, "D3DKMTCloseAdapter"));
  auto theirs = reinterpret_cast<Close_t>(GetProcAddress(real, "D3DKMTCloseAdapter"));
  UINT zero[4] = {};
  Check(ours && theirs && ours != theirs && ours(zero) == theirs(zero),
        "a forwarded call answers as Windows' own (the first call: the real d3d11 loaded by its thunk)");
  Check(ours && ours(zero) == theirs(zero), "the same call again (the thunk's fast path)");

  auto self = reinterpret_cast<int(WINAPI*)()>(GetProcAddress(hud, "EdexoHud_SelfTest"));
  Check(self && self() == 51, "all 51 forwarded exports point at Windows' own d3d11");

  HMODULE comp = LoadLibraryW(L"d3dcompiler_47.dll");
  g_compile = comp ? reinterpret_cast<D3DCompile_t>(GetProcAddress(comp, "D3DCompile")) : nullptr;
  Check(g_compile != nullptr, "the shader compiler loads");
  if (!g_compile) return 1;

  auto create = reinterpret_cast<PFN_D3D11_CREATE_DEVICE>(GetProcAddress(hud, "D3D11CreateDevice"));
  ID3D11Device* dev = nullptr;
  ID3D11DeviceContext* ctx = nullptr;
  HRESULT hr = create(nullptr, D3D_DRIVER_TYPE_HARDWARE, nullptr, 0, nullptr, 0, D3D11_SDK_VERSION, &dev, nullptr, &ctx);
  Check(SUCCEEDED(hr) && dev && ctx, "a hardware device through the DLL");
  if (!dev) return 1;

  ID3DBlob* vs1b = Compile(kVs1, "vs_5_0");
  ID3DBlob* vs2b = Compile(kVs2, "vs_5_0");
  ID3DBlob* psb = Compile(kPs, "ps_5_0");
  ID3D11VertexShader *vs1 = nullptr, *vs2 = nullptr;
  ID3D11PixelShader* ps = nullptr;
  dev->CreateVertexShader(vs1b->GetBufferPointer(), vs1b->GetBufferSize(), nullptr, &vs1);
  dev->CreateVertexShader(vs2b->GetBufferPointer(), vs2b->GetBufferSize(), nullptr, &vs2);
  dev->CreatePixelShader(psb->GetBufferPointer(), psb->GetBufferSize(), nullptr, &ps);
  Check(vs1 && vs2 && ps, "shaders created");

  ID3D11Texture2D* panelTex = nullptr;
  ID3D11RenderTargetView* panelClear = nullptr;
  const float blueClear[4] = {0, 0, 1, 1};
  ID3D11ShaderResourceView* panel = Texture(dev, 2200, 1800, true, &panelTex);
  {
    ID3D11RenderTargetView* clear = nullptr;
    D3D11_RENDER_TARGET_VIEW_DESC rv{};
    rv.Format = DXGI_FORMAT_R8G8B8A8_UNORM;
    rv.ViewDimension = D3D11_RTV_DIMENSION_TEXTURE2D;
    dev->CreateRenderTargetView(panelTex, &rv, &clear);
    const float blue[4] = {0, 0, 1, 1};
    if (clear) {
      ctx->ClearRenderTargetView(clear, blue);
      panelClear = clear;  // kept: the surface is cleared every frame, as the game draws its panels again each frame
    }
  }
  ID3D11ShaderResourceView* square = Texture(dev, 1000, 1000);

  D3D11_TEXTURE2D_DESC rd{};
  rd.Width = rd.Height = 64;
  rd.MipLevels = rd.ArraySize = 1;
  rd.Format = DXGI_FORMAT_R8G8B8A8_UNORM_SRGB;  // the surface's view is sRGB too: its bytes come through as they are
  rd.SampleDesc.Count = 1;
  rd.BindFlags = D3D11_BIND_RENDER_TARGET;
  ID3D11Texture2D* rt = nullptr;
  ID3D11RenderTargetView* rtv = nullptr;
  dev->CreateTexture2D(&rd, nullptr, &rt);
  dev->CreateRenderTargetView(rt, nullptr, &rtv);

  float rows[64] = {};
  for (int i = 0; i < 16; ++i) rows[16 + i] = static_cast<float>(i + 1);  // rows 4..7 = 1..16
  D3D11_BUFFER_DESC bd{};
  bd.ByteWidth = sizeof(rows);
  bd.Usage = D3D11_USAGE_DEFAULT;
  bd.BindFlags = D3D11_BIND_CONSTANT_BUFFER;
  D3D11_SUBRESOURCE_DATA init{rows, 0, 0};
  ID3D11Buffer* cb = nullptr;
  dev->CreateBuffer(&bd, &init, &cb);

  // One panel draw over a freshly cleared surface (as the game draws its panels again each frame), then what that draw
  // showed at the spot (x, y) of the surface: the panel's 64x64 target spans the whole surface.
  auto probe = [&](UINT x, UINT y) {
    ctx->ClearRenderTargetView(panelClear, blueClear);
    ctx->PSSetShaderResources(2, 1, &panel);
    ctx->VSSetShader(vs1, nullptr, 0);
    ctx->Draw(3, 0);
    return Pixel(dev, ctx, rt, x * 64 / 2200, y * 64 / 1800);
  };

  D3D11_VIEWPORT vp{0, 0, 64, 64, 0, 1};
  ctx->RSSetViewports(1, &vp);
  ctx->OMSetRenderTargets(1, &rtv, nullptr);
  ctx->IASetPrimitiveTopology(D3D11_PRIMITIVE_TOPOLOGY_TRIANGLELIST);
  // The test's full-screen triangle winds counter-clockwise: the default state culls it and the panel draw shows nothing
  // (found 2026-12-14, when the probes started reading what the draw put on screen).
  D3D11_RASTERIZER_DESC rsd{};
  rsd.FillMode = D3D11_FILL_SOLID;
  rsd.CullMode = D3D11_CULL_NONE;
  rsd.DepthClipEnable = TRUE;
  ID3D11RasterizerState* noCull = nullptr;
  dev->CreateRasterizerState(&rsd, &noCull);
  ctx->RSSetState(noCull);
  ctx->VSSetConstantBuffers(0, 1, &cb);
  ctx->PSSetShader(ps, nullptr, 0);

  // 11 s of "frames": a panel draw (vs1 with the panel surface at t2) and a square one (vs2), 3 ms apart.
  const ULONGLONG t0 = GetTickCount64();
  int frames = 0;
  bool switched = false;
  UINT fileCentre = 0, fileBelow = 0;
  while (GetTickCount64() - t0 < 11000) {
    ctx->ClearRenderTargetView(panelClear, blueClear);
    ctx->PSSetShaderResources(2, 1, &panel);
    ctx->VSSetShader(vs1, nullptr, 0);
    ctx->Draw(3, 0);
    ctx->PSSetShaderResources(2, 1, &square);
    ctx->VSSetShader(vs2, nullptr, 0);
    ctx->Draw(3, 0);
    for (int i = 0; i < 70; ++i) ctx->Draw(3, 0);  // enough draws for the sample to be asked for
    if (!switched && GetTickCount64() - t0 > 4000) {
      // The file's picture drawn by now; then the live feed asked for (the settings re-read within a second).
      fileCentre = probe(1100, 900);
      fileBelow = probe(1100, 1400);  // the 8x8 picture is 1100 tall from y 450; the rect ends at 1350
      const char live[] = "overlay = 1\r\nsurface = 2200x1800\r\nrect = 0.25 0.25 0.5 0.5\r\nimage = live\r\n";
      WriteFileBytes(dir + L"\\edexo_hud.ini", live, sizeof(live) - 1);
      switched = true;
    }
    ctx->Flush();
    ++frames;
    Sleep(3);
  }
  std::printf("frames drawn: %d\n", frames);

  // One more panel frame, then the state the game would see at its own draw.
  Sleep(5);
  ctx->ClearRenderTargetView(panelClear, blueClear);  // a new frame: the game draws its panels again
  ctx->PSSetShaderResources(2, 1, &panel);
  ctx->VSSetShader(vs1, nullptr, 0);
  ctx->Draw(3, 0);
  {
    ID3D11ShaderResourceView* t2 = nullptr;
    ctx->PSGetShaderResources(2, 1, &t2);
    ID3D11VertexShader* v = nullptr;
    ctx->VSGetShader(&v, nullptr, nullptr);
    ID3D11PixelShader* p = nullptr;
    ctx->PSGetShader(&p, nullptr, nullptr);
    ID3D11RenderTargetView* r = nullptr;
    ctx->OMGetRenderTargets(1, &r, nullptr);
    D3D11_VIEWPORT got{};
    UINT n = 1;
    ctx->RSGetViewports(&n, &got);
    D3D11_PRIMITIVE_TOPOLOGY topo{};
    ctx->IAGetPrimitiveTopology(&topo);
    Check(t2 == panel && v == vs1 && p == ps && r == rtv && n == 1 && got.Width == 64 && got.Height == 64 &&
              topo == D3D11_PRIMITIVE_TOPOLOGY_TRIANGLELIST,
          "the game's state is as it was after the overlay drew (t2, shaders, target, viewport, topology)");
    if (t2) t2->Release();
    if (v) v->Release();
    if (p) p->Release();
    if (r) r->Release();
  }
  std::printf("file picture at the centre: %08X\n", fileCentre);
  Check(Near(fileCentre, 0xFF0000FF), "the file's picture is in the area (red at the centre)");
  Check(Near(fileBelow, 0xFFFF0000), "a picture taller than the rect is cut at the rect's height (blue below it)");
  // The live frame: 8x4 over the rect's width 1100 keeps its shape, 550 tall (y 450..1000).
  const UINT left = probe(700, 900);
  const UINT right = probe(1500, 900);
  const UINT below = probe(1100, 1200);
  const UINT corner = probe(10, 10);
  const UINT outside = probe(540, 440);  // just left of and above the area (550, 450)
  const UINT surfaceItself = Pixel(dev, ctx, panelTex, 1100, 900);
  std::printf("live pixels: left %08X, right %08X, below %08X, corner %08X, outside %08X\n", left, right, below, corner,
              outside);
  Check(Near(left, 0xFF00FF00), "live frame drawn (opaque green on the left)");
  // The default shadow (0.5, owner 2026-12-18) under the picture: half green over half black over blue: G 128, B 64.
  Check(Near(right, 0xFF408000), "live frame blended as premultiplied over the default shadow (G 128, B 64)");
  Check(Near(below, 0xFFFF0000), "live frame keeps its shape (nothing below its 550 px height)");
  Check(Near(corner, 0xFFFF0000) && Near(outside, 0xFFFF0000), "nothing drawn outside the area (still blue)");
  Check(surfaceItself == 0xFFFF0000, "the game's own surface is never written (blue under the picture)");

  // EDEXO goes away: the picture leaves the cockpit within a few frames.
  DisconnectNamedPipe(pipe);
  CloseHandle(pipe);
  if (server) {
    WaitForSingleObject(server, 2000);
    CloseHandle(server);
  }
  for (ULONGLONG t1 = GetTickCount64(); GetTickCount64() - t1 < 1000;) {
    probe(10, 10);
    Sleep(4);
  }
  Check(Near(probe(700, 900), 0xFFFF0000), "pipe closed: the picture is gone (blue again)");

  // EDEXO back: the DLL connects again by itself. Then a switch to a file while connected; EDEXO closes its pipe a few
  // seconds later (hudCockpit.cjs), and the file's picture must stay (2026-12-14: the grid was dropped at that moment).
  {
    HANDLE pipe2 = CreateNamedPipeW(pipeName, PIPE_ACCESS_OUTBOUND, PIPE_TYPE_BYTE | PIPE_WAIT, 1, 1 << 20, 0, 0, nullptr);
    HANDLE server2 = pipe2 != INVALID_HANDLE_VALUE ? CreateThread(nullptr, 0, &PipeServer, pipe2, 0, nullptr) : nullptr;
    UINT seen = 0;
    for (ULONGLONG t1 = GetTickCount64(); GetTickCount64() - t1 < 4000 && !Near(seen, 0xFF00FF00); Sleep(20))
      seen = probe(700, 900);
    Check(Near(seen, 0xFF00FF00), "EDEXO back: the DLL connected again and shows the live frame");
    const char file[] = "overlay = 1\r\nsurface = 2200x1800\r\nrect = 0.25 0.25 0.5 0.5\r\nimage = test.bmp\r\n";
    WriteFileBytes(dir + L"\\edexo_hud.ini", file, sizeof(file) - 1);
    for (ULONGLONG t1 = GetTickCount64(); GetTickCount64() - t1 < 3000 && !Near(seen, 0xFF0000FF); Sleep(20))
      seen = probe(1100, 900);
    Check(Near(seen, 0xFF0000FF), "switched to a file while connected: the file's picture shows");
    if (pipe2 != INVALID_HANDLE_VALUE) {
      DisconnectNamedPipe(pipe2);
      CloseHandle(pipe2);
    }
    if (server2) {
      WaitForSingleObject(server2, 2000);
      CloseHandle(server2);
    }
    for (ULONGLONG t1 = GetTickCount64(); GetTickCount64() - t1 < 1000; Sleep(4)) probe(10, 10);
    Check(Near(probe(1100, 900), 0xFF0000FF), "EDEXO's pipe closing after the switch leaves the file's picture");
  }
  PanelModeTest(dev, ctx, dir, panel, panelClear, blueClear, noCull, pipeName);
  if (auto dbg = reinterpret_cast<void(WINAPI*)(void*)>(GetProcAddress(hud, "EdexoHud_Debug"))) dbg(ctx);
  FrameLogTest(hud, dir);  // a second device (with a swap chain): the DLL watches it from here on
  // Review 2026-12-18: a device made on another thread after the draws (an overlay's test device) is not watched; the
  // switch freed the render thread's state under it.
  {
    struct Arg {
      PFN_D3D11_CREATE_DEVICE create;
    } arg{reinterpret_cast<PFN_D3D11_CREATE_DEVICE>(GetProcAddress(hud, "D3D11CreateDevice"))};
    HANDLE t = CreateThread(
        nullptr, 0,
        [](void* p) -> DWORD {
          auto* a = static_cast<Arg*>(p);
          ID3D11Device* d = nullptr;
          ID3D11DeviceContext* c = nullptr;
          if (a->create && SUCCEEDED(a->create(nullptr, D3D_DRIVER_TYPE_HARDWARE, nullptr, 0, nullptr, 0,
                                               D3D11_SDK_VERSION, &d, nullptr, &c))) {
            c->Release();
            d->Release();
          }
          return 0;
        },
        &arg, 0, nullptr);
    if (t) {
      WaitForSingleObject(t, 10000);
      CloseHandle(t);
    }
  }

  cb->Release();
  if (noCull) noCull->Release();
  rtv->Release();
  rt->Release();
  panel->Release();
  panelTex->Release();
  panelClear->Release();
  square->Release();
  vs1->Release();
  vs2->Release();
  ps->Release();
  vs1b->Release();
  vs2b->Release();
  psb->Release();
  ctx->Release();
  dev->Release();
  FreeLibrary(hud);

  std::wstring logPath = std::wstring(argv[1]) + L"\\edexo_hud.log";
  std::ifstream f(logPath);
  std::stringstream ss;
  ss << f.rdbuf();
  const std::string log = ss.str();
  Check(Count(log, "real d3d11:") == 1 && log.find("51 of 51 exports") != std::string::npos, "log: real d3d11, 51 of 51");
  Check(Count(log, "live table copy") == 4,
        "log: each device and its context got their live tables (the test's two devices)");
  Check(log.find("another thread's device after the first draw: not watched") != std::string::npos,
        "log: a device made on another thread after the draws is not watched");
  Check(log.find("pinned in memory: yes") != std::string::npos, "log: the DLL pinned itself in memory");
  Check(log.find("texture fix: made texture_fix.ini with the defaults") != std::string::npos &&
            log.find("texture fix: on, mode clamp, pixel shaders ") != std::string::npos &&
            log.find("-> a clamped copy") != std::string::npos,
        "log: texture_fix.ini made with the defaults, the test's settings read, a clamped copy made");
  Check(log.find("texture fix: made texture_fix.ini with the defaults (on, clean, alpha below 3/255 made 0, and islands "
                 "whose strongest texel is below 8/255, 3 shaders)") != std::string::npos &&
            log.find("texture fix: on, mode clean (alpha below 8/255 made 0), pixel shaders") != std::string::npos &&
            log.find("-> a clean copy (alpha below 8/255 made 0)") != std::string::npos &&
            log.find("-> a clean copy (alpha below 0/255 made 0)") != std::string::npos &&
            log.find("-> a clean copy (alpha below 0/255 made 0, and islands whose strongest texel is below 8/255); 16 "
                     "texels in islands made empty, all mips") != std::string::npos &&
            log.find("mip 0: 2 islands, 1 made empty (16 texels); by strongest texel: 1-7: 1 (16 texels), 8-15: 0 (0), "
                     "16-32: 0 (0), 33-128: 0 (0), 129-255: 1 (40)") != std::string::npos &&
            log.find("mip 0 (8x8) alpha 0: 8, 1-2: 0, 3-8: 24, 9-32: 0, 33-128: 0, 129-254: 0, 255: 32") !=
                std::string::npos,
        "log: mode clean read, the picture's alpha counted once, its copy made for floor 8, floor 0 and island 8");
  Check(Count(log, "frame log ready") == 1 && log.find("frame log written:") != std::string::npos,
        "log: the frame log ready once, and its capture written");
  Check(log.find("(same); Draw slot ours 1") != std::string::npos,
        "log: at the end the context still has our table (Windows' own rewrites did not drop the hooks)");
  {
    const size_t at = log.find("debug: draws seen ");
    const unsigned long long seen = at == std::string::npos ? 0 : std::stoull(log.substr(at + 18));
    Check(seen >= static_cast<unsigned long long>(frames) * 72, "log: every draw of the test was seen");
  }
  Check(Count(log, "panel vertex shader taken by its surface") == 2,
        "log: both test panel shaders taken by their surface (the plain one and the packed one)");
  Check(log.find("panel draw (start 0, base 3) learned: 1 quads") != std::string::npos &&
            log.find("placed on the panel quad u 0.000..1.000 v 0.000..1.000") != std::string::npos,
        "log: place = panel learned the packed panel and placed the picture on it");
  Check(log.find("the panel's target is format 29: the picture's colours go in as linear light") != std::string::npos,
        "log: place = panel turns the picture linear for an sRGB target");
  Check(log.find("t2 2200x1800") != std::string::npos, "log: the panel draw with its 2200x1800 surface");
  Check(log.find("1000x1000") == std::string::npos, "log: the square texture never counted as a panel");
  Check(log.find("(1.0000 2.0000 3.0000 4.0000) (5.0000 6.0000 7.0000 8.0000) (9.0000 10.0000 11.0000 12.0000) "
                 "(13.0000 14.0000 15.0000 16.0000)") != std::string::npos,
        "log: cb0 rows 4..7 read back exactly");
  Check(log.find("FAULT") == std::string::npos, "log: no faults");
  Check(log.find("connected to EDEXO (slot 1 only)") != std::string::npos &&
            log.find("connected to EDEXO (HUD slots)") != std::string::npos,
        "log: a send-only pipe read as slot 1 only; a two-way one with HUD slots");
  Check(log.find("live HUD: slot 2 first frame 8x4") != std::string::npos &&
            log.find("slot 2 placed on the panel quad") != std::string::npos,
        "log: slot 2's frame and its placement");
  Check(log.find("slot 2's picture 8x4, 4 mip levels") != std::string::npos &&
            log.find("no mips for this format") == std::string::npos,
        "log: the pictures get a full mip chain (8x4: 4 levels), read anisotropically (owner 2026-12-15: 1 px lines)");
  Check(log.find("overlay: picture") != std::string::npos && log.find("8x8") != std::string::npos,
        "log: the picture was read");
  Check(log.find("overlay: drawing into a copy of surface 2200x1800") != std::string::npos,
        "log: drawn into a copy of the 2200x1800 surface");
  Check(log.find("panel draws with the picture") != std::string::npos, "log: the summary counts the picture's draws");
  Check(log.find("geometry #1: surface 2200x1800 at t2; Draw count 3") != std::string::npos &&
            log.find("no input layout (vertices made in the shader)") != std::string::npos &&
            log.find("vs cb0: 256 bytes") != std::string::npos && log.find("geometry #25:") == std::string::npos,
        "dump: the panel draws' geometry logged (24 a round)");
  Check(log.find("saved surface 2200x1800 (ok)") != std::string::npos &&
            GetFileAttributesW((dir + L"\\surface-2200x1800.png").c_str()) != INVALID_FILE_ATTRIBUTES,
        "dump: the surface saved as PNG");
  Check(log.find("saved surface 1000x1000") == std::string::npos, "dump: the square texture not saved");
  Check(log.find("FAILED") == std::string::npos && log.find("ERROR") == std::string::npos, "log: no failures");
  Check(log.find("live HUD: connected") != std::string::npos && log.find("first frame 8x4") != std::string::npos &&
            log.find("disconnected after 1 frames") != std::string::npos,
        "log: live HUD connected, one frame, disconnected");
  std::printf("%s (%d failed)\n", g_failed ? "SELFTEST FAILED" : "SELFTEST OK", g_failed);
  return g_failed ? 1 : 0;
}

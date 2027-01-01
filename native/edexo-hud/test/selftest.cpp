// edexo_hud.dll's test without the game (native/edexo-hud/build.mjs --test). Headless: a hardware device through the
// DLL, no window. Checks: every forwarded export points at Windows' own; a forwarded call answers as Windows does; a
// vertex shader drawing with a texture shaped like a cockpit panel surface (2200x1800) is taken as a panel shader and
// one with a square texture is not; the summary reaches the log. P2: the overlay draws the
// test picture (a red BMP) into the configured area of the 2200x1800 surface and nowhere else, the game's pipeline
// state is as it was after the panel draw, and a `dump` request saves the surface as PNG. Step 3: with `image = live`
// the DLL connects to the pipe (this test is its server, as EDEXO is), draws the frame keeping its shape with
// premultiplied alpha, and drops it when the pipe closes. The picture goes into a copy of the surface that the panel
// draw sees in the surface's place; the game's own surface is never written (checked). The gas giant scanner's checks
// are giants_test.h's.
// Usage: selftest.exe <log dir> <edexo_hud.dll>
#include <windows.h>
#include <d3d11_1.h>
#include <d3dcompiler.h>

#include <algorithm>
#include <cmath>
#include <cstdio>
#include <cstdlib>
#include <cstring>
#include <fstream>
#include <functional>
#include <initializer_list>
#include <sstream>
#include <map>
#include <string>
#include <vector>

#include "../src/grow.h"
#include "../src/light.h"

namespace {
int g_failed = 0;
// How long a check waits for the DLL's own threads. A wait ends as soon as what it waits for is there, so only a run
// on a busy PC, or a failing one, takes longer (3 to 5 s were too short now and then).
constexpr ULONGLONG kWaitMs = 15000;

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
  HANDLE h = INVALID_HANDLE_VALUE;
  for (int i = 0; i < 200; ++i) {
    h = CreateFileW(path.c_str(), GENERIC_WRITE, 0, nullptr, CREATE_ALWAYS, FILE_ATTRIBUTE_NORMAL, nullptr);
    if (h != INVALID_HANDLE_VALUE || GetLastError() != ERROR_SHARING_VIOLATION) break;
    Sleep(5);  // the DLL reads it at this moment
  }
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

// ---- place = panel (B2): a panel built as the game builds its cockpit panels (spec-hud-float-14122026 §13.6)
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
// version 1 (8x4 opaque green), slot 2's as version 2 (8x4 opaque red), then the pipe stays open until `done`; `away`
// and `back` have it say that the HUD goes, and comes back (version 3, fading over kFadeMs).
constexpr UINT kFadeMs = 600;
struct SlotPipe {
  HANDLE pipe = nullptr;
  HANDLE done = nullptr;
  HANDLE away = nullptr, back = nullptr;
  HANDLE size = nullptr;  // then: the panels at 1.33 times their size, and as set again
  HANDLE sweep = nullptr;  // then: a radar's sweep over slot 1 (version 6), and none
  HANDLE many = nullptr;  // then, once each: many parts of slot 1's picture; one of another size and a part of it; slot 1's again
  HANDLE part = nullptr;  // then: slot 1's left quarter red and its right one blue (version 5); a part of another picture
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
  for (const UINT gone : {1u, 0u, 1u, 0u, 1u, 0u, 1u, 0u}) {
    const HANDLE next[2] = {sp->done, gone ? sp->away : sp->back};
    if (WaitForMultipleObjects(2, next, FALSE, 8 * kWaitMs) != WAIT_OBJECT_0 + 1) break;
    const UINT say[6] = {0x48584445u, 3, gone, kFadeMs, 0, 0};
    WriteFile(sp->pipe, say, sizeof(say), &wrote, nullptr);
  }
  for (const UINT thousandths : {1330u, 1000u}) {
    const HANDLE next[2] = {sp->done, sp->size};
    if (WaitForMultipleObjects(2, next, FALSE, 8 * kWaitMs) != WAIT_OBJECT_0 + 1) break;
    const UINT say[6] = {0x48584445u, 4, thousandths, 0, 0, 0};
    WriteFile(sp->pipe, say, sizeof(say), &wrote, nullptr);
  }
  for (const bool on : {true, false}) {
    const HANDLE next[2] = {sp->done, sp->sweep};
    if (WaitForMultipleObjects(2, next, FALSE, 8 * kWaitMs) != WAIT_OBJECT_0 + 1) break;
    // Its middle that of the picture (8 x 4: half a width across, a quarter down), its rim a quarter of the width away;
    // white, solid at the rim; a turn in 2 s, 2 steps a second.
    const UINT say[6] = {0x48584445u, 6, 0, 0, 0xFFFFFF, on ? 48u : 0u};
    const float where[12] = {4, 0, -2, 0, 4, -1, 0, 0, 1, 2, 2, 1};
    WriteFile(sp->pipe, say, sizeof(say), &wrote, nullptr);
    if (on) WriteFile(sp->pipe, where, sizeof(where), &wrote, nullptr);
  }
  // More changes than the DLL keeps textures for: one right of the middle, then the left quarter lighter each time. Then a picture eight times as large in
  // columns of white and black with its left quarter red; then the first one.
  for (int step = 0; sp->many && step < 3; ++step) {
    const HANDLE next[2] = {sp->done, sp->many};
    if (WaitForMultipleObjects(2, next, FALSE, 8 * kWaitMs) != WAIT_OBJECT_0 + 1) break;
    if (step == 0) {
      for (UINT n = 1; n <= 12; ++n) {
        unsigned char say[44 + 32] = {};
        const UINT h[11] = {0x48584445u, 5, 8, 4, 3, 32, 0, n == 1 ? 4u : 0u, 0, 2, 4};
        memcpy(say, h, sizeof(h));
        for (int i = 0; i < 8; ++i) {
          say[44 + i * 4] = static_cast<unsigned char>(n * 20);
          say[44 + i * 4 + 3] = 255;
        }
        WriteFile(sp->pipe, say, sizeof(say), &wrote, nullptr);
      }
    } else if (step == 1) {
      std::vector<unsigned char> say(24 + 64 * 32 * 4), red(44 + 16 * 32 * 4);
      const UINT h[6] = {0x48584445u, 1, 64, 32, 3, 64 * 32 * 4}, p[11] = {0x48584445u, 5, 64, 32, 3, 16 * 32 * 4, 0, 0, 0, 16, 32};
      memcpy(say.data(), h, sizeof(h));
      memcpy(red.data(), p, sizeof(p));
      for (size_t i = 0; i < 64 * 32; ++i) {
        memset(&say[24 + i * 4], i % 2 ? 0 : 255, 3);
        say[24 + i * 4 + 3] = 255;
      }
      for (size_t i = 0; i < 16 * 32; ++i) red[44 + i * 4 + 2] = red[44 + i * 4 + 3] = 255;
      WriteFile(sp->pipe, say.data(), static_cast<DWORD>(say.size()), &wrote, nullptr);
      WriteFile(sp->pipe, red.data(), static_cast<DWORD>(red.size()), &wrote, nullptr);
    } else {
      WriteFile(sp->pipe, one, sizeof(one), &wrote, nullptr);
    }
  }
  for (const UINT wide : {8u, 9u}) {
    const HANDLE next[2] = {sp->done, sp->part};
    if (WaitForMultipleObjects(2, next, FALSE, 8 * kWaitMs) != WAIT_OBJECT_0 + 1) break;
    for (const UINT x : {0u, 6u}) {
      unsigned char say[44 + 32] = {};
      const UINT h[11] = {0x48584445u, 5, wide, 4, 3, 32, 0, x, 0, 2, 4};
      memcpy(say, h, sizeof(h));
      for (int i = 0; i < 8; ++i) {
        say[44 + i * 4 + (x ? 0 : 2)] = 255;
        say[44 + i * 4 + 3] = 255;
      }
      WriteFile(sp->pipe, say, sizeof(say), &wrote, nullptr);
    }
  }
  WaitForSingleObject(sp->done, 8 * kWaitMs);
  DisconnectNamedPipe(sp->pipe);
  return 0;
}

const D3D11_INPUT_ELEMENT_DESC kPanelElements[] = {
    {"INSTANCEANDMODELDATAINDEX", 0, DXGI_FORMAT_R32G32_UINT, 0, 0, D3D11_INPUT_PER_INSTANCE_DATA, 1},
    {"PACKEDVERTEXDATAA", 0, DXGI_FORMAT_R32G32B32A32_UINT, 1, 0, D3D11_INPUT_PER_VERTEX_DATA, 0},
    {"PACKEDVERTEXDATAB", 0, DXGI_FORMAT_R32G32B32A32_UINT, 1, 16, D3D11_INPUT_PER_VERTEX_DATA, 0},
    {"PACKEDVERTEXDATAC", 0, DXGI_FORMAT_R32G32_UINT, 1, 32, D3D11_INPUT_PER_VERTEX_DATA, 0},
};

// A panel as the game builds and draws its cockpit panels, over a target of its own (256x256, sRGB).
struct PackedPanel {
  ID3D11Device* dev;
  ID3D11DeviceContext* ctx;
  ID3D11ShaderResourceView* panel;     // the 2200x1800 surface
  ID3D11RenderTargetView* panelClear;  // cleared every frame, as the game draws its panels again each frame
  ID3D11RasterizerState* noCull;
  ID3D11VertexShader* vs = nullptr;
  ID3D11PixelShader* ps = nullptr;
  ID3D11InputLayout* il = nullptr;
  ID3D11Buffer *vb0 = nullptr, *vb1 = nullptr, *ib = nullptr, *cb0 = nullptr, *cb1 = nullptr, *t33b = nullptr;
  ID3D11ShaderResourceView* t33 = nullptr;
  ID3D11Texture2D* rt = nullptr;
  ID3D11RenderTargetView* rtv = nullptr;
  bool halves = false;  // drawn as two halves, two draws
  bool rightHalf = true;  // of the two, the right one is drawn
  bool wholeToo = false;  // and the whole panel before them

  PackedPanel(ID3D11Device* d, ID3D11DeviceContext* c, ID3D11ShaderResourceView* surface, ID3D11RenderTargetView* clear,
              ID3D11RasterizerState* rs)
      : dev(d), ctx(c), panel(surface), panelClear(clear), noCull(rs) {
    ID3DBlob* vsb = Compile(kPackedVs, "vs_5_0");
    ID3DBlob* psb = Compile(kPackedPs, "ps_5_0");
    if (!vsb || !psb) return;
    dev->CreateVertexShader(vsb->GetBufferPointer(), vsb->GetBufferSize(), nullptr, &vs);
    dev->CreatePixelShader(psb->GetBufferPointer(), psb->GetBufferSize(), nullptr, &ps);
    dev->CreateInputLayout(kPanelElements, 4, vsb->GetBufferPointer(), vsb->GetBufferSize(), &il);
    vsb->Release();
    psb->Release();

    // the panel: local x 0..1, y 0.5..-0.5 (texture v runs down), all of the surface
    uint8_t verts[16 * 40] = {};
    PackCorner(0, 0.5f, 0, 0, 0, verts + 3 * 40);   // base vertex 3
    PackCorner(1, 0.5f, 0, 1, 0, verts + 4 * 40);
    PackCorner(1, -0.5f, 0, 1, 1, verts + 5 * 40);
    PackCorner(0, -0.5f, 0, 0, 1, verts + 6 * 40);
    // the same panel in two halves, two draws, as the game draws its lower panels: left base vertex 7, right 11
    for (int h = 0; h < 2; ++h) {
      const float x = h * 0.5f;
      uint8_t* at = verts + (7 + h * 4) * 40;
      PackCorner(x, 0.5f, 0, x, 0, at);
      PackCorner(x + 0.5f, 0.5f, 0, x + 0.5f, 0, at + 40);
      PackCorner(x + 0.5f, -0.5f, 0, x + 0.5f, 1, at + 80);
      PackCorner(x, -0.5f, 0, x, 1, at + 120);
    }
    const uint16_t idx[6] = {0, 1, 2, 2, 3, 0};
    const UINT inst[8] = {0, 0, 0, 0, 5, 0, 6, 0};  // start instance 2: record 5; 3: record 6 (the right half)
    std::vector<uint8_t> recs(8 * 336, 0);
    const float one = 1.0f;
    // rotation (0, 0, 0, 1), no turn: plain 16-bit parts (q + 1) * 32767.5 (x, y in .z; z, w in .w)
    UINT head[4] = {0, 0, 32767u | (32767u << 16), 32767u | (65535u << 16)};
    memcpy(&head[1], &one, 4);
    const float pos[4] = {0.2f, 0.1f, 0, 0};
    memcpy(recs.data() + 5 * 336, head, 16);
    memcpy(recs.data() + 5 * 336 + 16, pos, 16);
    const float pos6[4] = {0.2f, 0.6f, 0, 0};  // half a panel higher, so a picture hung on the wrong half shows
    memcpy(recs.data() + 6 * 336, head, 16);
    memcpy(recs.data() + 6 * 336 + 16, pos6, 16);
    float view[12 * 4] = {};
    view[16] = 0.5f;  // row 4: clip x = world x / 2
    view[21] = 0.5f;  // row 5: clip y = world y / 2
    view[27] = 0.5f;  // row 6: z 0.5
    view[31] = 1.0f;  // row 7: w 1
    std::vector<float> frame(275 * 4, 0.0f);
    frame[274 * 4] = 0.1f;  // the camera's origin: the panel's world x is 0.1..1.1
    frame[274 * 4 + 1] = 0.1f;
    vb0 = MakeBuffer(dev, D3D11_BIND_VERTEX_BUFFER, inst, sizeof(inst));
    vb1 = MakeBuffer(dev, D3D11_BIND_VERTEX_BUFFER, verts, sizeof(verts));
    ib = MakeBuffer(dev, D3D11_BIND_INDEX_BUFFER, idx, 16);
    cb0 = MakeBuffer(dev, D3D11_BIND_CONSTANT_BUFFER, view, sizeof(view));
    cb1 = MakeBuffer(dev, D3D11_BIND_CONSTANT_BUFFER, frame.data(), static_cast<UINT>(frame.size() * 4));
    t33b = MakeBuffer(dev, D3D11_BIND_SHADER_RESOURCE, recs.data(), static_cast<UINT>(recs.size()), 336);
    dev->CreateShaderResourceView(t33b, nullptr, &t33);

    D3D11_TEXTURE2D_DESC rd{};
    rd.Width = rd.Height = 256;
    rd.MipLevels = rd.ArraySize = 1;
    rd.Format = DXGI_FORMAT_R8G8B8A8_UNORM_SRGB;
    rd.SampleDesc.Count = 1;
    rd.BindFlags = D3D11_BIND_RENDER_TARGET;
    dev->CreateTexture2D(&rd, nullptr, &rt);
    dev->CreateRenderTargetView(rt, nullptr, &rtv);
  }
  PackedPanel(const PackedPanel&) = delete;
  PackedPanel& operator=(const PackedPanel&) = delete;
  ~PackedPanel() {
    ID3D11Buffer* none[2] = {};
    const UINT zero[2] = {};
    ctx->IASetVertexBuffers(0, 2, none, zero, zero);
    ctx->IASetInputLayout(nullptr);
    ID3D11ShaderResourceView* noSrv = nullptr;
    ctx->VSSetShaderResources(33, 1, &noSrv);
    for (IUnknown* o : {static_cast<IUnknown*>(vb0), static_cast<IUnknown*>(vb1), static_cast<IUnknown*>(ib),
                        static_cast<IUnknown*>(cb0), static_cast<IUnknown*>(cb1), static_cast<IUnknown*>(t33b),
                        static_cast<IUnknown*>(t33), static_cast<IUnknown*>(rtv), static_cast<IUnknown*>(rt),
                        static_cast<IUnknown*>(il), static_cast<IUnknown*>(vs), static_cast<IUnknown*>(ps)})
      if (o) o->Release();
  }

  void Bind() {
    const float black[4] = {0, 0, 0, 1}, blue[4] = {0, 0, 1, 1};
    ctx->ClearRenderTargetView(rtv, black);
    ctx->ClearRenderTargetView(panelClear, blue);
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
  }
  void Draw() {
    if (halves) {
      if (wholeToo) ctx->DrawIndexedInstanced(6, 1, 0, 3, 2);
      ctx->DrawIndexedInstanced(6, 1, 0, 7, 2);
      if (rightHalf) ctx->DrawIndexedInstanced(6, 1, 0, 11, 3);
    } else {
      ctx->DrawIndexedInstanced(6, 1, 0, 3, 2);
    }
  }
  void Frame() {
    Bind();
    Draw();
    ctx->Flush();
  }
};

#include "state_test.h"
#include "behind_test.h"
#include "read_test.h"
#include "surfaces_test.h"

// grow.h: panels alone, side by side and one below the other.
void GrowTest() {
  auto is = [](const float (&r)[4], float x, float y, float w, float h) {
    return fabsf(r[0] - x) < 1e-3f && fabsf(r[1] - y) < 1e-3f && fabsf(r[2] - w) < 1e-3f && fabsf(r[3] - h) < 1e-3f;
  };
  {
    float r[3][4] = {{-0.5f, 0.2f, 0.4f, 0.5f}, {1.2f, 0.3f, 0.4f, 0.0f}, {0.0f, 0.2f, 0.2f, 0.5f}};
    const int on[3] = {0, 0, -1};
    GrowRects(r, on, 3, 1.5f);
    Check(is(r[0], -0.6f, 0.2f, 0.6f, 0.75f) && is(r[1], 1.1f, 0.3f, 0.6f, 0.0f), "grow: panels far apart keep their middles and tops");
    Check(is(r[2], 0.0f, 0.2f, 0.2f, 0.5f), "grow: one that is not drawn is left alone");
  }
  {
    // Side by side with a gap of 0.05: each on its own would cover the other.
    float r[2][4] = {{0.0f, 0.2f, 0.3f, 0.5f}, {0.35f, 0.2f, 0.3f, 0.5f}};
    const int on[2] = {0, 0};
    GrowRects(r, on, 2, 1.5f);
    Check(is(r[0], -0.1625f, 0.2f, 0.45f, 0.75f) && is(r[1], 0.3625f, 0.2f, 0.45f, 0.75f), "grow: neighbours grow as one, the gap with them");
  }
  {
    // One below the other: the lower one makes room. A third joins only once those two have grown.
    float r[3][4] = {{0.0f, 0.0f, 0.3f, 0.4f}, {0.0f, 0.45f, 0.3f, 0.3f}, {0.0f, 1.0f, 0.3f, 0.2f}};
    const int on[3] = {0, 0, 0};
    GrowRects(r, on, 3, 1.5f);
    Check(is(r[0], -0.075f, 0.0f, 0.45f, 0.6f) && is(r[1], -0.075f, 0.675f, 0.45f, 0.45f) && is(r[2], -0.075f, 1.5f, 0.45f, 0.3f),
          "grow: one below the other moves down, and so does the next it would have reached");
  }
  {
    float r[2][4] = {{0.0f, 0.2f, 0.3f, 0.5f}, {0.35f, 0.2f, 0.3f, 0.5f}};
    const int on[2] = {0, 1};
    GrowRects(r, on, 2, 1.5f);
    Check(is(r[0], -0.075f, 0.2f, 0.45f, 0.75f) && is(r[1], 0.275f, 0.2f, 0.45f, 0.75f), "grow: panels on different surfaces do not meet");
  }
}

// light.h: B, G, R, A in pairs. Half-clear orange (255 128 0 at alpha 128) keeps its colour as light; the rest is left alone.
void LightTest() {
  uint8_t px[4][4] = {{0, 64, 128, 128}, {10, 128, 255, 255}, {0, 0, 0, 0}, {0, 0, 0, 90}};
  MultiplyAsLight(px[0], 4);
  const float a = 128 / 255.0f, green = LightOf(px[0][1] / 255.0f) / a, red = LightOf(px[0][2] / 255.0f) / a;
  std::printf("light: half-clear orange is stored as %d %d %d, its light %.3f and %.3f of full\n", px[0][2], px[0][1], px[0][0], red, green);
  Check(fabsf(red - 1) < 0.01f && fabsf(green - LightOf(0.5f)) < 0.01f && !px[0][0] && px[0][3] == 128,
        "light: a half-clear pixel gives its colour's light times its alpha");
  Check(px[1][0] == 10 && px[1][1] == 128 && px[1][2] == 255 && !px[2][1] && !px[2][3] && !px[3][0] && px[3][3] == 90,
        "light: opaque and empty pixels and black shadows are left as they are");
}

// A 64x64 picture of white and black columns, one texel wide each.
void WriteStripesBmp(const std::wstring& path) {
  unsigned char b[54 + 64 * 64 * 3] = {'B', 'M'};
  const DWORD total = sizeof(b), head[] = {54, 40, 64, 64, 1 | (24 << 16)};
  memcpy(b + 2, &total, 4);
  memcpy(b + 10, head, sizeof(head));
  for (int i = 0; i < 64 * 64; ++i) memset(b + 54 + i * 3, i % 2 ? 0 : 255, 3);
  WriteFileBytes(path, b, sizeof(b));
}

void PanelModeTest(PackedPanel& rig, const std::wstring& dir, const wchar_t* pipeName) {
  GrowTest();
  LightTest();
  ID3D11Device* const dev = rig.dev;
  ID3D11DeviceContext* const ctx = rig.ctx;
  ID3D11Texture2D* const rt = rig.rt;
  auto frameDraw = [&] { rig.Frame(); };
  const char ini[] =
      "overlay = 1\r\nsurface = 2200x1800\r\nplace = panel\r\nrect = -0.6 0.25 0.5 0.4\r\nimage = test.bmp\r\n";
  WriteFileBytes(dir + L"\\edexo_hud.ini", ini, sizeof(ini) - 1);

  // Expected (clip = world / 2, 256 px): the panel at x 134..198, y 96..160; the picture (u -0.6..-0.1, v 0.25..0.65
  // after the cut at 0.4; uncut it would reach v 0.75) at x 96..128, y 112..137.6 (uncut 144).
  UINT hud = 0;
  for (ULONGLONG t1 = GetTickCount64(); GetTickCount64() - t1 < kWaitMs && !Near(hud, 0xFF0000FF); Sleep(20)) {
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
  {
    // 64 columns on 32 pixels: each pixel half white, half black, so half the light: 188 on an sRGB target, not 128.
    WriteStripesBmp(dir + L"\\stripes.bmp");
    const char stripes[] =
        "overlay = 1\r\nsurface = 2200x1800\r\nplace = panel\r\nrect = -0.6 0.25 0.5 0.4\r\nimage = stripes.bmp\r\nshadow = 0\r\n";
    WriteFileBytes(dir + L"\\edexo_hud.ini", stripes, sizeof(stripes) - 1);
    UINT grey = 0;
    for (ULONGLONG t1 = GetTickCount64(); GetTickCount64() - t1 < kWaitMs && !Near(grey, 0xFFBCBCBC); Sleep(20)) {
      frameDraw();
      grey = Pixel(dev, ctx, rt, 112, 124);
    }
    std::printf("place = panel: white and black columns two to a pixel: %08X\n", grey);
    Check(Near(grey, 0xFFBCBCBC), "place = panel: a picture seen smaller than it is drawn is shrunk as light (thin letters stay bright)");
  }

  // ---- HUD slots: two live pictures, each placed on its own; the edited one outlined; a turn; slots off again.
  // Slot 1 at u -0.6..-0.2 (x 96..121.6), v 0..0.2 (y 96..108.8): green. Slot 2 at u 1.2..1.6 (x 211.2..236.8),
  // v 0.5..0.7 (y 128..140.8): red, outlined (edit = 2). The pictures are 8x4: half as tall as wide on this panel.
  {
    SlotPipe sp;
    sp.done = CreateEventW(nullptr, TRUE, FALSE, nullptr);
    sp.away = CreateEventW(nullptr, FALSE, FALSE, nullptr);
    sp.back = CreateEventW(nullptr, FALSE, FALSE, nullptr);
    sp.size = CreateEventW(nullptr, FALSE, FALSE, nullptr);
    sp.sweep = CreateEventW(nullptr, FALSE, FALSE, nullptr);
    sp.part = CreateEventW(nullptr, FALSE, FALSE, nullptr);
    sp.many = CreateEventW(nullptr, FALSE, FALSE, nullptr);
    sp.pipe = CreateNamedPipeW(pipeName, PIPE_ACCESS_DUPLEX, PIPE_TYPE_BYTE | PIPE_WAIT, 1, 1 << 20, 1 << 16, 0, nullptr);
    HANDLE th = CreateThread(nullptr, 0, &SlotPipeServer, &sp, 0, nullptr);
    const char slotsIni[] =
        "overlay = 1\r\nimage = live\r\nplace = panel\r\nslotmode = 1\r\nedit = 2\r\nsurface = 2200x1800\r\n"
        "rect = -0.6 0.0 0.4 1.0\r\nslot2.surface = 2200x1800\r\nslot2.rect = 1.2 0.5 0.4 1.0\r\nslot2.turn = 0\r\n";
    WriteFileBytes(dir + L"\\edexo_hud.ini", slotsIni, sizeof(slotsIni) - 1);
    UINT s1 = 0, s2 = 0;
    for (ULONGLONG t1 = GetTickCount64(); GetTickCount64() - t1 < kWaitMs && !(Near(s1, 0xFF00FF00) && Near(s2, 0xFF0000FF));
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
    Check(sp.gotHello && sp.hello[0] == 0x43584445u && sp.hello[1] == 6, "slots: the DLL says hello (EDXC, version 6)");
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
      for (ULONGLONG t2 = GetTickCount64(); GetTickCount64() - t2 < kWaitMs; Sleep(50)) {
        frameDraw();
        std::ifstream sf(dir + L"\\edexo_hud.seen");
        std::stringstream sb;
        sb << sf.rdbuf();
        seen = sb.str();
        if (seen.find("slot2 = ") != std::string::npos && seen.find("slot2.tall = ") != std::string::npos) break;
      }
      auto widthOf = [&](const char* key) {
        const size_t at = seen.find(key);
        return at == std::string::npos ? -1 : std::atoi(seen.c_str() + at + std::strlen(key));
      };
      const int w1 = widthOf("slot1 = "), w2 = widthOf("slot2 = ");
      std::printf("slots: measured widths %d and %d px\n", w1, w2);
      Check(w1 >= 24 && w1 <= 28 && w2 >= 24 && w2 <= 28,
            "slots: each slot's on-screen width is measured and written for EDEXO (edexo_hud.seen, a texel per pixel)");
      // Both height limits (1.0 of the surface, 64 px) are above the screen's edge: 64 / 25.6 = 2.5 widths.
      const int t1 = widthOf("slot1.tall = "), t2 = widthOf("slot2.tall = ");
      std::printf("slots: can be %d and %d thousandths of their width tall\n", t1, t2);
      Check(abs(t1 - 2500) < 60 && abs(t2 - 2500) < 60, "slots: how tall a slot can be, by its own height limit");
      // Without a limit in the way, the screen's: 256 - 96 and 256 - 128 px below their tops, 25.6 px wide.
      const char tallIni[] =
          "overlay = 1\r\nimage = live\r\nplace = panel\r\nslotmode = 1\r\nedit = 2\r\nsurface = 2200x1800\r\n"
          "rect = -0.6 0.0 0.4 5.0\r\nslot2.surface = 2200x1800\r\nslot2.rect = 1.2 0.5 0.4 5.0\r\nslot2.turn = 0\r\n";
      WriteFileBytes(dir + L"\\edexo_hud.ini", tallIni, sizeof(tallIni) - 1);
      int s1Tall = 0, s2Tall = 0;
      for (ULONGLONG t3 = GetTickCount64(); GetTickCount64() - t3 < kWaitMs && !(s1Tall > 3000 && s2Tall > 3000); Sleep(50)) {
        frameDraw();
        std::ifstream sf(dir + L"\\edexo_hud.seen");
        std::stringstream sb;
        sb << sf.rdbuf();
        seen = sb.str();
        s1Tall = widthOf("slot1.tall = ");
        s2Tall = widthOf("slot2.tall = ");
      }
      std::printf("slots: without a limit: %d and %d thousandths\n", s1Tall, s2Tall);
      Check(abs(s1Tall - 6250) < 150 && abs(s2Tall - 5000) < 150, "slots: how tall a slot can be before it leaves the screen");
    }

    StateTest(dev, ctx, [&] { rig.Bind(); }, [&] { rig.Draw(); });

    // turned 60 degrees about its upright middle line: half as wide on this flat view (x 217.6..230.4)
    const char turnIni[] =
        "overlay = 1\r\nimage = live\r\nplace = panel\r\nslotmode = 1\r\nedit = 0\r\nsurface = 2200x1800\r\n"
        "rect = -0.6 0.0 0.4 1.0\r\nslot2.surface = 2200x1800\r\nslot2.rect = 1.2 0.5 0.4 1.0\r\nslot2.turn = 60\r\n";
    WriteFileBytes(dir + L"\\edexo_hud.ini", turnIni, sizeof(turnIni) - 1);
    UINT outer = 0xFF0000FF;
    for (ULONGLONG t1 = GetTickCount64(); GetTickCount64() - t1 < kWaitMs && !Near(outer, 0xFF000000); Sleep(20)) {
      frameDraw();
      outer = Pixel(dev, ctx, rt, 213, 134);
    }
    const UINT middle = Pixel(dev, ctx, rt, 224, 134), noOutline = Pixel(dev, ctx, rt, 218, 130);
    std::printf("slots: turned: outer part %08X, middle %08X, its edge %08X\n", outer, middle, noOutline);
    Check(Near(outer, 0xFF000000) && Near(middle, 0xFF0000FF), "slots: a turn swings the slot about its middle line");
    Check(!outline(noOutline), "slots: edit = 0 takes the outline away");

    // slot 2 set to another of the game's panels, 32 pixels higher here; the one it leaves is still slot 1's
    if (ID3D11ShaderResourceView* const other = Texture(dev, 1024, 1534, true)) {
      const char moveIni[] =
          "overlay = 1\r\nimage = live\r\nplace = panel\r\nslotmode = 1\r\nedit = 0\r\nsurface = 2200x1800\r\n"
          "rect = -0.6 0.0 0.4 1.0\r\nslot2.surface = 1024x1534\r\nslot2.rect = 1.2 0.5 0.4 1.0\r\nslot2.turn = 0\r\n";
      WriteFileBytes(dir + L"\\edexo_hud.ini", moveIni, sizeof(moveIni) - 1);
      UINT there = 0;
      for (ULONGLONG t1 = GetTickCount64(); GetTickCount64() - t1 < kWaitMs && !Near(there, 0xFF0000FF); Sleep(20)) {
        frameDraw();
        ctx->PSSetShaderResources(2, 1, &other);
        ctx->DrawIndexedInstanced(6, 1, 0, 3, 3);
        there = Pixel(dev, ctx, rt, 224, 100);
      }
      const UINT before = Pixel(dev, ctx, rt, 224, 134), first = Pixel(dev, ctx, rt, 108, 102);
      std::printf("slots: slot 2 on another panel: %08X, where it was %08X, slot 1 %08X\n", there, before, first);
      Check(Near(there, 0xFF0000FF) && Near(before, 0xFF000000) && Near(first, 0xFF00FF00),
            "slots: one moves to another panel, the other stays");
      other->Release();
    } else {
      Check(false, "slots: the other panel");
    }

    // slot 2 back on the first panel; then slots off: slot 2 gone, slot 1 stays
    WriteFileBytes(dir + L"\\edexo_hud.ini", slotsIni, sizeof(slotsIni) - 1);
    UINT gone = 0;
    for (ULONGLONG t1 = GetTickCount64(); GetTickCount64() - t1 < kWaitMs && !Near(gone, 0xFF0000FF); Sleep(20)) {
      frameDraw();
      gone = Pixel(dev, ctx, rt, 224, 134);
    }
    Check(Near(gone, 0xFF0000FF), "slots: slot 2 is back where it was");
    const char offIni[] =
        "overlay = 1\r\nimage = live\r\nplace = panel\r\nslotmode = 0\r\nsurface = 2200x1800\r\n"
        "rect = -0.6 0.0 0.4 1.0\r\nslot2.surface = 2200x1800\r\nslot2.rect = 1.2 0.5 0.4 1.0\r\n";
    WriteFileBytes(dir + L"\\edexo_hud.ini", offIni, sizeof(offIni) - 1);
    for (ULONGLONG t1 = GetTickCount64(); GetTickCount64() - t1 < kWaitMs && !Near(gone, 0xFF000000); Sleep(20)) {
      frameDraw();
      gone = Pixel(dev, ctx, rt, 224, 134);
    }
    Check(Near(gone, 0xFF000000) && Near(Pixel(dev, ctx, rt, 108, 102), 0xFF00FF00),
          "slots: slot mode off draws slot 1 alone");

    // EDEXO says the HUD goes (a game panel, a map), and comes back: it fades both ways, over about the time it was told.
    auto fade = [&](HANDLE say, UINT want, DWORD pause, const char* what, bool again = false) {
      SetEvent(say);
      int between = 0;
      ULONGLONG from = 0, to = 0;
      UINT px = 0;
      for (const ULONGLONG t1 = GetTickCount64(); GetTickCount64() - t1 < kWaitMs / 3 && !to; Sleep(pause)) {
        frameDraw();
        px = Pixel(dev, ctx, rt, 108, 102);
        const UINT g = (px >> 8) & 255;
        if (g > 5 && g < 250) {
          ++between;
          if (!from) from = GetTickCount64();
          if (again) WriteFileBytes(dir + L"\\edexo_hud.ini", offIni, sizeof(offIni) - 1);  // the settings anew, as they are
          again = false;
        } else if (from && Near(px, want)) {
          to = GetTickCount64();
        }
      }
      std::printf("away: %s: %d steps in between over %llu ms, then %08X\n", what, between, to - from, px);
      Check(to && between >= 5 && to - from >= kFadeMs / 2 && to - from <= kFadeMs * 2 + 12 * pause, what);
    };
    fade(sp.away, 0xFF000000, 5, "away: the HUD fades out when EDEXO says so");
    const ULONGLONG quiet = GetTickCount64();
    while (GetTickCount64() - quiet < 100) frameDraw();
    Check(Near(Pixel(dev, ctx, rt, 108, 102), 0xFF000000), "away: it stays gone");
    Sleep(300);  // no cockpit panel drawn meanwhile (a map): it still fades in, never in one step
    fade(sp.back, 0xFF00FF00, 5, "away: it fades back in");
    fade(sp.away, 0xFF000000, 5, "away: it fades out as slowly while its settings are written again", true);
    fade(sp.back, 0xFF00FF00, 5, "away: and back in after that");
    fade(sp.away, 0xFF000000, 80, "away: it fades out at 12 frames a second too");
    fade(sp.back, 0xFF00FF00, 80, "away: and back in (each step was over 50 ms and did not count: it stayed gone)");
    // Its place changes in the middle of the fade (into a scanner, which has a profile of its own): the picture from
    // before is not seen at the new place, x 211..237, y 128..141, and the next one is.
    {
      const std::string asSet(offIni);
      std::string there = asSet;
      const std::string was = "\nrect = -0.6 0.0 0.4 1.0";
      const size_t at = there.find(was);
      Check(at != std::string::npos, "away: the test's own");
      if (at != std::string::npos) there.replace(at, was.size(), "\nrect = 1.2 0.5 0.4 1.0");
      SetEvent(sp.away);
      UINT px = 0xFF00FF00;
      for (const ULONGLONG t1 = GetTickCount64(); GetTickCount64() - t1 < kWaitMs && ((px >> 8) & 255) > 250; Sleep(2)) {
        frameDraw();
        px = Pixel(dev, ctx, rt, 108, 102);
      }
      WriteFileBytes(dir + L"\\edexo_hud.ini", there.data(), static_cast<DWORD>(there.size()));
      int frames = 0, seen = 0;
      for (const ULONGLONG t1 = GetTickCount64(); GetTickCount64() - t1 < kFadeMs + 400; Sleep(4)) {
        frameDraw();
        ++frames;
        if (((Pixel(dev, ctx, rt, 224, 134) >> 8) & 255) > 5) ++seen;
      }
      std::printf("away: moved in the middle of the fade: %d frames, %d with the old picture at the new place\n", frames, seen);
      Check(frames > 40 && !seen, "away: the picture from before is not seen at a new place");
      auto until = [&](HANDLE say, UINT x, UINT y) {
        if (say) SetEvent(say);
        UINT now = 0;
        for (const ULONGLONG t1 = GetTickCount64(); GetTickCount64() - t1 < kWaitMs && !Near(now, 0xFF00FF00); Sleep(4)) {
          frameDraw();
          now = Pixel(dev, ctx, rt, x, y);
        }
        return Near(now, 0xFF00FF00);
      };
      Check(until(sp.back, 224, 134), "away: and is back at the new one");
      WriteFileBytes(dir + L"\\edexo_hud.ini", asSet.data(), static_cast<DWORD>(asSet.size()));
      Check(until(nullptr, 108, 102), "away: and where it was, as set again");
    }
    // In a vehicle that shows the panels small EDEXO has them drawn larger: slot 1 (x 96..121.6, y 96..108.8) from the
    // middle of its top edge, so x 91.8..125.8, y 96..113; then as set again.
    for (const bool large : {true, false}) {
      SetEvent(sp.size);
      const UINT want = large ? 0xFF00FF00 : 0xFF000000;
      UINT onLeft = 0, onRight = 0, below = 0;
      for (const ULONGLONG t1 = GetTickCount64();
           GetTickCount64() - t1 < kWaitMs && !(Near(onLeft, want) && Near(onRight, want) && Near(below, want)); Sleep(20)) {
        frameDraw();
        onLeft = Pixel(dev, ctx, rt, 93, 100);
        onRight = Pixel(dev, ctx, rt, 124, 100);
        below = Pixel(dev, ctx, rt, 108, 111);
      }
      const UINT above = Pixel(dev, ctx, rt, 108, 94), inside = Pixel(dev, ctx, rt, 108, 102), past = Pixel(dev, ctx, rt, 128, 100);
      std::printf("size: %s: left %08X right %08X below %08X, above %08X\n", large ? "1.33" : "1", onLeft, onRight, below, above);
      Check(Near(onLeft, want) && Near(onRight, want) && Near(below, want) && Near(inside, 0xFF00FF00) && Near(above, 0xFF000000) &&
                Near(past, 0xFF000000),
            large ? "size: a panel grows from the middle of its top edge when EDEXO says so" : "size: and is as set again");
      if (!large) continue;
      // Two slots side by side by their numbers, each on its own half of the panel (the right one 32 pixels higher): they
      // do not meet, so each grows from its own middle (x 150.4 and 179.2), and moving the first leaves the second where it
      // is. As one group their middles would be at x 145.7 and 183.9.
      auto two = [&](const char* first) {
        const std::string text = std::string("overlay = 1\r\nimage = live\r\nplace = panel\r\nslotmode = 1\r\nedit = 0\r\nsurface = 2200x1800\r\nrect = ") +
                                 first + "\r\nslot2.surface = 2200x1800\r\nslot2.rect = 0.5 -0.45 0.4 1.0\r\n";
        WriteFileBytes(dir + L"\\edexo_hud.ini", text.data(), static_cast<DWORD>(text.size()));
      };
      auto spans = [&](UINT y, UINT colour, int* from, int* to) {  // the first and last pixel of that colour in the row
        *from = *to = -1;
        for (int x = 60; x < 256; ++x) {
          if (!Near(Pixel(dev, ctx, rt, static_cast<UINT>(x), y), colour)) continue;
          if (*from < 0) *from = x;
          *to = x;
        }
      };
      rig.halves = true;
      int a0 = -1, a1 = -1, b0 = -1, b1 = -1, c0 = -1, c1 = -1, d0 = -1, d1 = -1;
      two("0.05 -0.45 0.4 1.0");
      for (const ULONGLONG t1 = GetTickCount64(); GetTickCount64() - t1 < kWaitMs && (a0 < 0 || b0 < 0); Sleep(10)) {
        for (int i = 0; i < 3; ++i) frameDraw();
        spans(76, 0xFF00FF00, &a0, &a1);
        spans(44, 0xFF0000FF, &b0, &b1);
      }
      two("-0.15 -0.45 0.4 1.0");
      for (const ULONGLONG t1 = GetTickCount64(); GetTickCount64() - t1 < kWaitMs && (c0 < 0 || c0 == a0); Sleep(10)) {
        for (int i = 0; i < 3; ++i) frameDraw();
        spans(76, 0xFF00FF00, &c0, &c1);
        spans(44, 0xFF0000FF, &d0, &d1);
      }
      std::printf("size: on two halves: slot 1 x %d..%d, slot 2 x %d..%d; slot 1 moved: x %d..%d, slot 2 x %d..%d\n", a0, a1, b0, b1, c0, c1, d0, d1);
      Check(a0 > 0 && b0 > 0 && abs(a0 + a1 + 1 - 301) <= 2 && abs(b0 + b1 + 1 - 358) <= 2,
            "size: slots on two halves of a panel grow each from its own middle");
      Check(abs(c0 - (a0 - 13)) <= 1 && d0 == b0 && d1 == b1, "size: moving the one leaves the other where it is");
      rig.halves = false;
      WriteFileBytes(dir + L"\\edexo_hud.ini", offIni, sizeof(offIni) - 1);
      UINT back = 0;
      for (const ULONGLONG t1 = GetTickCount64(); GetTickCount64() - t1 < kWaitMs && !Near(back, 0xFF00FF00); Sleep(20)) {
        frameDraw();
        back = Pixel(dev, ctx, rt, 93, 100);
      }
      Check(Near(back, 0xFF00FF00), "size: and the one slot alone again");
    }
    // EDEXO says where the radar's sweep is, once: it turns here with no further picture, in the steps it was told, a
    // quarter of the radar each. The picture's middle is at (108.8, 102.4), the rim 6.4 px away.
    {
      SetEvent(sp.sweep);
      auto lit = [&] {  // the quarters with the sweep in them: right of the top, then clockwise
        UINT q = 0;
        const UINT at[4][2] = {{111, 100}, {111, 104}, {106, 104}, {106, 100}};
        for (int i = 0; i < 4; ++i)
          if ((Pixel(dev, ctx, rt, at[i][0], at[i][1]) & 0xFF) > 60) q |= 1u << i;
        return q;
      };
      UINT was = 0;
      for (const ULONGLONG t1 = GetTickCount64(); GetTickCount64() - t1 < kWaitMs && !was; Sleep(5)) {
        frameDraw();
        was = lit();
      }
      const UINT corner = Pixel(dev, ctx, rt, 98, 98), farOff = Pixel(dev, ctx, rt, 119, 102);
      int steps = 0, wrong = 0, frames = 0;
      ULONGLONG first = 0, last = 0;
      for (const ULONGLONG t1 = GetTickCount64(); GetTickCount64() - t1 < 3300; Sleep(5)) {
        frameDraw();
        const UINT q = lit();
        ++frames;
        if (q == was) continue;
        if (q != (was == 8 ? 1u : was << 1)) ++wrong;
        was = q;
        last = GetTickCount64();
        if (!first) first = last;
        ++steps;
      }
      const double each = steps > 1 ? static_cast<double>(last - first) / (steps - 1) : 0;
      std::printf("sweep: %d steps in %d frames, one each %.0f ms, %d not to the next quarter; past the rim %08X %08X\n", steps,
                  frames, each, wrong, corner, farOff);
      Check(steps >= 6 && steps <= 7 && !wrong, "sweep: the radar's sweep turns clockwise, a quarter each time, with no new picture");
      Check(each > 450 && each < 550, "sweep: in as many steps a second as it was told, evenly");
      Check(Near(corner, 0xFF00FF00) && Near(farOff, 0xFF00FF00), "sweep: nothing past the radar's rim");
      SetEvent(sp.sweep);
      UINT still = 15;
      for (const ULONGLONG t1 = GetTickCount64(); GetTickCount64() - t1 < kWaitMs && still; Sleep(20)) {
        frameDraw();
        still = lit();
      }
      Check(!still && Near(Pixel(dev, ctx, rt, 111, 100), 0xFF00FF00), "sweep: gone when it is told of none");
    }
    // Pictures made ready by the pipe's own thread (ready.h): twelve parts between two frames, more than it keeps; then a
    // picture of another size, seen smaller than it is, so that its smaller levels show, and a part of it; then the first
    // size again while no frame is drawn, which has to come in the old way.
    {
      auto parts = [&](DWORD pause) {
        for (int i = 0; i < 3; ++i) frameDraw();
        Sleep(pause);
        SetEvent(sp.many);
        Sleep(200);
        for (int i = 0; i < 3; ++i) frameDraw();
      };
      parts(0);
      const UINT last = Pixel(dev, ctx, rt, 98, 102), rest = Pixel(dev, ctx, rt, 104, 102), one = Pixel(dev, ctx, rt, 112, 102);
      parts(0);
      const UINT red = Pixel(dev, ctx, rt, 98, 102), columns = Pixel(dev, ctx, rt, 112, 102);
      parts(400);
      const UINT again = Pixel(dev, ctx, rt, 98, 102), whole = Pixel(dev, ctx, rt, 119, 102);
      std::printf("ready: the first and last of twelve %08X %08X, the rest %08X; larger: %08X, columns %08X; the first again: %08X %08X\n", one, last,
                  rest, red, columns, again, whole);
      Check(Near(last, 0xFFF00000) && Near(one, 0xFF140000) && Near(rest, 0xFF00FF00),
            "ready: many parts between two frames, the first and the last of them, and the rest of the picture");
      const int grey = static_cast<int>(columns & 255);
      Check(Near(red, 0xFF0000FF) && abs(grey - 188) < 24 && Near(columns, 0xFF000000 | static_cast<UINT>(grey * 0x010101)),
            "ready: a picture of another size, with its smaller levels, and a part of it");
      Check(Near(again, 0xFF00FF00) && Near(whole, 0xFF00FF00), "ready: one that came while nothing was drawn");
    }
    // Two parts of slot 1's picture (8 x 4, x 96..121.6) come between two of the game's frames: both are drawn, and what
    // did not change stays.
    SetEvent(sp.part);
    Sleep(300);
    for (int i = 0; i < 3; ++i) frameDraw();
    const UINT partLeft = Pixel(dev, ctx, rt, 98, 102), partRest = Pixel(dev, ctx, rt, 108, 102), partRight = Pixel(dev, ctx, rt, 119, 102);
    std::printf("parts: left %08X, middle %08X, right %08X\n", partLeft, partRest, partRight);
    Check(Near(partLeft, 0xFF0000FF) && Near(partRight, 0xFFFF0000), "parts: both changed parts of a picture are drawn");
    Check(Near(partRest, 0xFF00FF00), "parts: the rest of it stays");
    // A part of a picture of another size is not for this one: the DLL leaves the pipe, to be sent all of it.
    SetEvent(sp.part);
    UINT dropped = 0xFF00FF00;
    for (const ULONGLONG t1 = GetTickCount64(); GetTickCount64() - t1 < kWaitMs && !Near(dropped, 0xFF000000); Sleep(20)) {
      frameDraw();
      dropped = Pixel(dev, ctx, rt, 108, 102);
    }
    Check(Near(dropped, 0xFF000000), "parts: one of a picture it does not have: it connects anew");
    SetEvent(sp.done);
    if (th) {
      WaitForSingleObject(th, 5000);
      CloseHandle(th);
    }
    CloseHandle(sp.pipe);
    CloseHandle(sp.size);
    CloseHandle(sp.sweep);
    CloseHandle(sp.part);
    CloseHandle(sp.many);
    CloseHandle(sp.done);
    CloseHandle(sp.away);
    CloseHandle(sp.back);
  }

  // ---- A panel in two halves: a slot beside the right half hangs on that half in every frame, also in the first one
  // after the cockpit was away and when the draws' rates are counted anew (it flashed on the left half in both).
  // The slot at u 1.2..1.6, v 0.5..0.9 (x 211..237): y 96..121 through the right half, 128..153 through the left one.
  {
    const char halvesIni[] =
        "overlay = 1\r\nsurface = 2200x1800\r\nplace = panel\r\nrect = 1.2 0.5 0.4 0.4\r\nimage = test.bmp\r\n";
    WriteFileBytes(dir + L"\\edexo_hud.ini", halvesIni, sizeof(halvesIni) - 1);
    UINT onLeft = 0;
    for (ULONGLONG t1 = GetTickCount64(); GetTickCount64() - t1 < kWaitMs && !Near(onLeft, 0xFF0000FF); Sleep(20)) {
      frameDraw();  // the panel whole, still: placed through record 5
      onLeft = Pixel(dev, ctx, rt, 224, 140);
    }
    Check(Near(onLeft, 0xFF0000FF), "halves: placed on the whole panel before the game splits it");
    rig.halves = true;
    UINT onRight = 0;
    for (ULONGLONG t1 = GetTickCount64(); GetTickCount64() - t1 < kWaitMs && !Near(onRight, 0xFF0000FF); Sleep(4)) {
      frameDraw();
      onRight = Pixel(dev, ctx, rt, 224, 108);
    }
    Check(Near(onRight, 0xFF0000FF), "halves: moves to the right half once the whole panel is no longer drawn");
    int frames = 0, wrong = 0, missing = 0;
    auto watch = [&](ULONGLONG ms) {
      for (ULONGLONG t1 = GetTickCount64(); GetTickCount64() - t1 < ms; Sleep(4)) {
        frameDraw();
        ++frames;
        if (!Near(Pixel(dev, ctx, rt, 224, 140), 0xFF000000)) ++wrong;
        if (!Near(Pixel(dev, ctx, rt, 224, 108), 0xFF0000FF)) ++missing;
      }
    };
    watch(1300);
    for (const DWORD away : {600u, 1500u, 250u}) {  // a map, a menu, a hitch
      Sleep(away);
      watch(1300);
    }
    std::printf("halves: %d frames, %d with the picture on the wrong half, %d without it on its own\n", frames, wrong, missing);
    Check(frames > 100 && wrong == 0, "halves: never drawn on the other half, not after a pause either");
    Check(missing == 0, "halves: on its own half in every frame");

    // The game draws another panel from the same surface as well, as near to the slot and known for longer.
    frames = wrong = missing = 0;
    rig.wholeToo = true;
    watch(1500);
    rig.wholeToo = false;
    watch(1500);
    std::printf("halves: another panel as near: %d frames, %d on it, %d without the slot on its own\n", frames, wrong, missing);
    Check(frames > 100 && wrong == 0 && missing == 0, "halves: stays on its own half while another panel as near is drawn");

    // The game leaves the slot's half out for a moment and draws the other one on: the slot waits, and is back on its own
    // soon after it. It hung on the other half until the draws were counted anew, for up to a second.
    int worst = 0;
    frames = wrong = 0;
    auto leaveOut = [&](ULONGLONG ms) {
      rig.rightHalf = false;
      for (const ULONGLONG t1 = GetTickCount64(); GetTickCount64() - t1 < ms; Sleep(4)) {
        frameDraw();
        ++frames;
        if (!Near(Pixel(dev, ctx, rt, 224, 140), 0xFF000000)) ++wrong;
      }
      rig.rightHalf = true;
      const ULONGLONG from = GetTickCount64();
      do {
        frameDraw();
        ++frames;
        if (!Near(Pixel(dev, ctx, rt, 224, 140), 0xFF000000)) ++wrong;
        if (Near(Pixel(dev, ctx, rt, 224, 108), 0xFF0000FF)) break;
        Sleep(4);
      } while (GetTickCount64() - from < kWaitMs);
      const int took = static_cast<int>(GetTickCount64() - from);
      worst = (std::max)(worst, took);
      missing = 0;
      watch(300);
    };
    for (const ULONGLONG ms : {450u, 700u, 1100u, 1900u}) leaveOut(ms);
    std::printf("halves: its half left out: %d frames, %d on the other half, back after %d ms at most, then missing in %d\n", frames, wrong, worst, missing);
    Check(frames > 100 && wrong == 0, "halves: waits for its own half instead of going to the other");
    Check(worst <= 350 && missing == 0, "halves: and is back on it soon after the game draws it again, to stay");

    // Drawn for one frame every 700 ms only: no flash of the slot with it. Left out for good: the slot goes to the other half.
    int flashes = 0;
    UINT moved = 0;
    const ULONGLONG rare = GetTickCount64();
    ULONGLONG once = rare;
    while (GetTickCount64() - rare < 9000 && !Near(moved, 0xFF0000FF)) {
      rig.rightHalf = GetTickCount64() - once >= 700;
      const bool drawn = rig.rightHalf;
      if (drawn) once = GetTickCount64();
      frameDraw();
      if (drawn && Near(Pixel(dev, ctx, rt, 224, 108), 0xFF0000FF)) ++flashes;
      moved = Pixel(dev, ctx, rt, 224, 140);
      Sleep(4);
    }
    const int after = static_cast<int>(GetTickCount64() - rare);
    std::printf("halves: its half drawn now and then: %d flashes, on the other after %d ms\n", flashes, after);
    Check(flashes == 0, "halves: a half drawn for a frame now and then makes no flash");
    Check(Near(moved, 0xFF0000FF) && after > 2500 && after < 5000, "halves: one that stays away is given up after some seconds");
    rig.rightHalf = true;
    onRight = 0;
    const ULONGLONG home = GetTickCount64();
    while (GetTickCount64() - home < kWaitMs && !Near(onRight, 0xFF0000FF)) {
      frameDraw();
      onRight = Pixel(dev, ctx, rt, 224, 108);
      Sleep(4);
    }
    const int homeMs = static_cast<int>(GetTickCount64() - home);
    std::printf("halves: drawn again: back after %d ms\n", homeMs);
    Check(Near(onRight, 0xFF0000FF) && homeMs < 1300, "halves: and it goes back once that half is drawn again");  // the next count
    rig.halves = false;
  }

  TwoSurfacesTest(rig, dir);
  BehindTest(rig, dir, pipeName);
  {
    // The same frames once more with EDEXO reading the HUD in them: they have to come out the same. Not in every frame,
    // or the draws counted there would be ours too.
    ReadEnd edexo;
    InterlockedExchange(&edexo.everyMs, 150);
    BehindTest(rig, dir, pipeName);
    std::printf("behind, with the HUD read: %ld and %ld pictures\n", edexo.got[0], edexo.got[1]);
    Check(edexo.got[0] > 20 && !edexo.bad, "behind: EDEXO reads the HUD all along");
  }

  // the texture mode again for what follows
  const char back[] = "overlay = 1\r\nsurface = 2200x1800\r\nrect = 0.25 0.25 0.5 0.5\r\nimage = test.bmp\r\n";
  WriteFileBytes(dir + L"\\edexo_hud.ini", back, sizeof(back) - 1);
}

/*
  A mod in front of the DLL gives the device and its context tables of its own, copied from ours, as ED-UP does with
  context_hook_mode private or live (hooks.cpp OwnTable): our functions still have to reach Windows' own from there.
*/
constexpr int kOtherTablesFrames = 20;
void OtherTablesTest(HMODULE hud, PackedPanel& rig) {
  struct Table {
    void** object;
    void* was;
    void* own[2 + 160] = {};  // nothing before the first entry
    Table(void* o, int entries) : object(static_cast<void**>(o)), was(*object) {
      memcpy(own + 2, was, entries * sizeof(void*));
      *object = own + 2;
    }
    Table(const Table&) = delete;
    Table& operator=(const Table&) = delete;
    ~Table() { *object = was; }
  };
  const Table device(rig.dev, 80), context(rig.ctx, 160);
  ID3DBlob* vsb = Compile(kVs2, "vs_5_0");
  ID3DBlob* psb = Compile(kPs, "ps_5_0");
  ID3D11VertexShader* vs = nullptr;
  ID3D11PixelShader* ps = nullptr;
  rig.dev->CreateVertexShader(vsb->GetBufferPointer(), vsb->GetBufferSize(), nullptr, &vs);
  rig.dev->CreatePixelShader(psb->GetBufferPointer(), psb->GetBufferSize(), nullptr, &ps);
  Check(vs && ps, "another mod's tables over ours: the device makes shaders");
  for (IUnknown* o : {static_cast<IUnknown*>(vs), static_cast<IUnknown*>(ps), static_cast<IUnknown*>(vsb),
                      static_cast<IUnknown*>(psb)})
    if (o) o->Release();
  for (int i = 0; i < kOtherTablesFrames; ++i) rig.Frame();
  // the settings written just before this test are read within a second: the picture is on the panel from then on
  UINT seen = 0;
  for (const ULONGLONG from = GetTickCount64(); GetTickCount64() - from < kWaitMs && !Near(seen, 0xFF0000FF); Sleep(20)) {
    rig.Frame();
    seen = Pixel(rig.dev, rig.ctx, rig.rt, 166, 128);
  }
  std::printf("another mod's tables over ours: %08X\n", seen);
  Check(Near(seen, 0xFF0000FF), "another mod's tables over ours: our picture is on the panel");
  if (auto dbg = reinterpret_cast<void(WINAPI*)(void*)>(GetProcAddress(hud, "EdexoHud_Debug"))) dbg(rig.ctx);
}

/*
  The game made its device again: nothing the DLL holds may stay the last one's. The last one draws a picture behind its
  HUD first, so that every kind of object is there (shaders, picture, measurement, layer); then all of BehindTest's
  checks on a device of their own.
*/
void DeviceAgainTest(HMODULE hud, PackedPanel& last, const std::wstring& dir, const wchar_t* pipeName) {
  const char ini[] =
      "overlay = 1\r\nplace = panel\r\nsurface = 2200x1800\r\nrect = -0.25 0.25 0.5 0.5\r\nimage = test.bmp\r\nbehind = 1\r\n";
  WriteFileBytes(dir + L"\\edexo_hud.ini", ini, sizeof(ini) - 1);
  for (const ULONGLONG t1 = GetTickCount64(); GetTickCount64() - t1 < 1200; Sleep(20)) last.Frame();
  // How many things hold on to the device drawn on until now, the DLL's own among them.
  auto held = [&last] {
    last.dev->AddRef();
    return last.dev->Release();
  };
  const ULONG before = held();
  auto create = reinterpret_cast<PFN_D3D11_CREATE_DEVICE>(GetProcAddress(hud, "D3D11CreateDevice"));
  ID3D11Device* dev = nullptr;
  ID3D11DeviceContext* ctx = nullptr;
  create(nullptr, D3D_DRIVER_TYPE_HARDWARE, nullptr, 0, nullptr, 0, D3D11_SDK_VERSION, &dev, nullptr, &ctx);
  Check(dev != nullptr, "the device made again: made");
  if (!dev) return;
  std::printf("the device made again: the same checks on it\n");
  ID3D11Texture2D* tex = nullptr;
  ID3D11ShaderResourceView* panel = Texture(dev, 2200, 1800, true, &tex);
  D3D11_RENDER_TARGET_VIEW_DESC rv{};
  rv.Format = DXGI_FORMAT_R8G8B8A8_UNORM;
  rv.ViewDimension = D3D11_RTV_DIMENSION_TEXTURE2D;
  ID3D11RenderTargetView* clear = nullptr;
  dev->CreateRenderTargetView(tex, &rv, &clear);
  D3D11_RASTERIZER_DESC rd{};
  rd.FillMode = D3D11_FILL_SOLID;
  rd.CullMode = D3D11_CULL_NONE;
  rd.DepthClipEnable = TRUE;
  ID3D11RasterizerState* noCull = nullptr;
  dev->CreateRasterizerState(&rd, &noCull);
  {
    PackedPanel rig(dev, ctx, panel, clear, noCull);
    // The game may make it on another thread than the one that draws: nothing is freed under that one's hands.
    Check(held() == before, "the device made again: the old one's things stay until the new one is drawn on");
    rig.Frame();  // a whole frame: a draw with no shader bound resets the graphics driver
    Check(held() < before, "the device made again: then they go");
    BehindTest(rig, dir, pipeName);
  }
  noCull->Release();
  clear->Release();
  panel->Release();
  tex->Release();
  ctx->ClearState();
  ctx->Flush();
  ctx->Release();
  dev->Release();
}

int Count(const std::string& s, const std::string& what) {
  int n = 0;
  for (size_t i = s.find(what); i != std::string::npos; i = s.find(what, i + 1)) ++n;
  return n;
}

#include "giants_test.h"
#include "guicolour_test.h"

// The layout the game draws its panels with, for a draw of no corners of its own: the DLL takes no other for a panel's.
void LikeAPanel(ID3D11Device* dev, ID3D11DeviceContext* ctx) {
  ID3DBlob* code = Compile(kPackedVs, "vs_5_0");
  if (!code) return;
  ID3D11InputLayout* il = nullptr;
  dev->CreateInputLayout(kPanelElements, 4, code->GetBufferPointer(), code->GetBufferSize(), &il);
  code->Release();
  ctx->IASetInputLayout(il);
  if (il) il->Release();
}

#include "screen_test.h"
#include "settings_test.h"
#ifdef EDEXO_HUD_EXT
#include "selftest_ext.h"
#endif

// ---- the texture fix (texfix.h) -------------------------------------------------------------------------------------------
// On a second device, with a swap chain (a window never shown). An extra part's own checks run here too (ExtTest).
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

#include "aa_test.h"

void TexFixTest(HMODULE hud, const std::wstring& dir) {
  WNDCLASSW wc{};
  wc.lpfnWndProc = DefWindowProcW;
  wc.hInstance = GetModuleHandleW(nullptr);
  wc.lpszClassName = L"edexo-hud-selftest";
  RegisterClassW(&wc);
  HWND wnd = CreateWindowExW(0, wc.lpszClassName, L"edexo-hud selftest", WS_OVERLAPPEDWINDOW, 0, 0, 64, 64, nullptr,
                             nullptr, wc.hInstance, nullptr);  // never shown
  Check(wnd != nullptr, "texture fix: a hidden window for the swap chain");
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
  Check(SUCCEEDED(hr) && swap && dev && ctx, "texture fix: a device with a swap chain through the DLL");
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
  Check(bbv && hdrRtv && hdrSrv && vs && psNan && psRead && smp && rs, "texture fix: the test's targets and shaders");

  // The texture fix for the read shader (by its fingerprint, FNV-1a 64 as the DLL takes it), with a `mode` line from
  // before 1.4.9, which is skipped.
  unsigned long long fp = 1469598103934665603ull;
  if (prb) {
    const auto* b = static_cast<const unsigned char*>(prb->GetBufferPointer());
    for (SIZE_T i = 0; i < prb->GetBufferSize(); ++i) fp = (fp ^ b[i]) * 1099511628211ull;
  }
  char fix[160];
  snprintf(fix, sizeof(fix), "fix = 1\r\nmode = clamp\r\nps = %016llX\r\n", fp);
  WriteFileBytes(dir + L"\\texture_fix.ini", fix, static_cast<DWORD>(strlen(fix)));
  Sleep(800);  // the worker reads it within 300 ms
  const D3D11_VIEWPORT vp{0, 0, 64, 64, 0, 1};
  ID3D11ShaderResourceView* none = nullptr;
  if (bbv && hdrRtv) {
    ctx->RSSetViewports(1, &vp);
    ctx->RSSetState(rs);
    ctx->IASetPrimitiveTopology(D3D11_PRIMITIVE_TOPOLOGY_TRIANGLELIST);
    ctx->IASetInputLayout(nullptr);
    ctx->VSSetShader(vs, nullptr, 0);
    ctx->OMSetRenderTargets(1, &hdrRtv, nullptr);
    ctx->PSSetShader(psNan, nullptr, 0);
    ctx->Draw(3, 0);
    ctx->OMSetRenderTargets(1, &bbv, nullptr);
    ctx->PSSetShader(psRead, nullptr, 0);
    ctx->PSSetShaderResources(0, 1, &hdrSrv);
    ctx->PSSetSamplers(0, 1, &smp);
    ctx->Draw(3, 0);
    ctx->PSSetShaderResources(0, 1, &none);
    swap->Present(0, 0);
  }
#ifdef EDEXO_HUD_EXT
  if (bbv && hdrRtv) ExtTest({dev, ctx, swap, bbv, hdrRtv, hdrSrv, vs, psNan, psRead, smp, rs}, dir);
#endif

  // The texture fix: an 8x8 picture, read point by point by the listed shader into a 64x64 target. Columns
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
  snprintf(fix, sizeof(fix), "fix = 1\r\nfloor = 8\r\nisland = 0\r\nps = %016llX\r\n", fp);
  WriteFileBytes(dir + L"\\texture_fix.ini", fix, static_cast<DWORD>(strlen(fix)));
  Sleep(800);
  uint32_t left = 0, right = 0;
  readBoth(&left, &right);
  Check(left == 0x000000FFu && inner == 0x000000FFu && right == 0xFF00FF00u,
        "texture fix, floor 8: alpha 3 read as 0 (red kept), alpha 255 untouched");
  snprintf(fix, sizeof(fix), "fix = 1\r\nfloor = 0\r\nisland = 0\r\nps = %016llX\r\n", fp);
  WriteFileBytes(dir + L"\\texture_fix.ini", fix, static_cast<DWORD>(strlen(fix)));
  Sleep(800);
  readBoth(&left, &right);
  Check(left == 0x030000FFu && inner == 0x030000FFu && right == 0xFF00FF00u,
        "texture fix, floor 0 (changed live): alpha 3 kept");
  snprintf(fix, sizeof(fix), "fix = 1\r\nfloor = 0\r\nisland = 8\r\nps = %016llX\r\n", fp);
  WriteFileBytes(dir + L"\\texture_fix.ini", fix, static_cast<DWORD>(strlen(fix)));
  Sleep(800);
  readBoth(&left, &right);
  Check(left == 0x000000FFu && inner == 0x030000FFu && right == 0xFF00FF00u,
        "texture fix, island 8: the lone faint island read with alpha 0, the faint texels touching green kept 3");
  snprintf(fix, sizeof(fix), "fix = 0\r\n");
  WriteFileBytes(dir + L"\\texture_fix.ini", fix, static_cast<DWORD>(strlen(fix)));
  Sleep(800);
  readBoth(&left, &right);
  Check(left == 0x030000FFu, "texture fix off: the game's own picture read");
  if (vs && psRead && rs) GiantsTest({dev, ctx, vs, psRead, rs}, dir);
  if (vs && rs) ColourTest({dev, ctx, vs, rs}, dir);
  if (rs) ReadTest(dev, ctx, rs);
  if (vs && rs) ScreenTest({dev, ctx, vs, rs}, dir);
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
  SetEnvironmentVariableW(L"EDEXO_HUD_LOG_DIR", argv[1]);
  const std::wstring dir = argv[1];
  DeleteFileW((dir + L"\\surface-2200x1800.png").c_str());
  DeleteFileW((dir + L"\\texture_fix.ini").c_str());  // made again with the defaults
  DeleteFileW((dir + L"\\game_colour.ini").c_str());
  DeleteFileW((dir + L"\\game_colour.seen").c_str());
  DeleteFileW((dir + L"\\surface-2200x1800-opaque.png").c_str());
  const char ini[] = "overlay = 1\r\nsurface = 2200x1800\r\nrect = 0.25 0.25 0.5 0.5\r\nimage = test.bmp\r\n";
  WriteFileBytes(dir + L"\\edexo_hud.ini", ini, sizeof(ini) - 1);
  WriteRedBmp(dir + L"\\test.bmp");
  WriteFileBytes(dir + L"\\dump", "", 0);
  wchar_t pipeName[96];
  swprintf_s(pipeName, L"\\\\.\\pipe\\edexo-hud-selftest-%lu", GetCurrentProcessId());
  SetEnvironmentVariableW(L"EDEXO_HUD_PIPE", pipeName);
  SetEnvironmentVariableW(L"EDEXO_HUD_READ_PIPE", (std::wstring(pipeName) + L"-read").c_str());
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

  if (ID3DBlob* picture = Compile(kPictureVs, "vs_5_0")) {  // behind_test.h
    wchar_t fp[24];
    swprintf_s(fp, L"%016llX", FingerprintOf(picture));
    SetEnvironmentVariableW(L"EDEXO_HUD_PICTURE_VS", fp);
    picture->Release();
  }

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
  LikeAPanel(dev, ctx);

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
    for (ULONGLONG t1 = GetTickCount64(); GetTickCount64() - t1 < kWaitMs && !Near(seen, 0xFF00FF00); Sleep(20))
      seen = probe(700, 900);
    Check(Near(seen, 0xFF00FF00), "EDEXO back: the DLL connected again and shows the live frame");
    const char file[] = "overlay = 1\r\nsurface = 2200x1800\r\nrect = 0.25 0.25 0.5 0.5\r\nimage = test.bmp\r\n";
    WriteFileBytes(dir + L"\\edexo_hud.ini", file, sizeof(file) - 1);
    for (ULONGLONG t1 = GetTickCount64(); GetTickCount64() - t1 < kWaitMs && !Near(seen, 0xFF0000FF); Sleep(20))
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
  PackedPanel packed(dev, ctx, panel, panelClear, noCull);
  Check(packed.vs && packed.ps && packed.il && packed.rtv && packed.t33, "place = panel: the packed panel's shaders, buffers and target");
  PanelModeTest(packed, dir, pipeName);
  if (auto dbg = reinterpret_cast<void(WINAPI*)(void*)>(GetProcAddress(hud, "EdexoHud_Debug"))) dbg(ctx);
  OtherTablesTest(hud, packed);
  DeviceAgainTest(hud, packed, dir, pipeName);
  AaTest(hud, dir);      // a device of its own
  TexFixTest(hud, dir);  // one more device (with a swap chain): the DLL watches it from here on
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
      WaitForSingleObject(t, 2 * kWaitMs);
      CloseHandle(t);
    }
  }

  SettingsTest(dir);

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
  std::ifstream f(logPath, std::ios::binary);
  std::stringstream ss;
  ss << f.rdbuf();
  const std::string log = ss.str();
  Check(Count(log, "real d3d11:") == 1 && log.find("51 of 51 exports") != std::string::npos, "log: real d3d11, 51 of 51");
  Check(Count(log, "live table copy") == 8,
        "log: each device and its context got their live tables (the test's four devices)");
  Check(Count(log, "antialiasing: on") >= 4 && Count(log, "antialiasing: off") >= 4 &&
            log.find("antialiasing: smoothing the scene at 640x360") != std::string::npos,
        "log: the antialiasing switched on and off by its file, and what it smooths");
  Check(log.find("another thread's device after the first draw: not watched") != std::string::npos,
        "log: a device made on another thread after the draws is not watched");
  Check(log.find("pinned in memory: yes") != std::string::npos, "log: the DLL pinned itself in memory");
  Check(log.find("texture fix: made texture_fix.ini with the defaults") != std::string::npos &&
            log.find("texture fix: on (alpha below 3/255 made 0, and islands whose strongest texel is below 8/255), "
                     "pixel shaders ") != std::string::npos,
        "log: texture_fix.ini made with the defaults, the test's settings read, a `mode` line skipped");
  Check(log.find("texture fix: made texture_fix.ini with the defaults (on, alpha below 3/255 made 0, and islands "
                 "whose strongest texel is below 8/255, 3 shaders)") != std::string::npos &&
            log.find("texture fix: on (alpha below 8/255 made 0), pixel shaders") != std::string::npos &&
            log.find("-> a clean copy (alpha below 8/255 made 0)") != std::string::npos &&
            log.find("-> a clean copy (alpha below 0/255 made 0)") != std::string::npos &&
            log.find("-> a clean copy (alpha below 0/255 made 0, and islands whose strongest texel is below 8/255); 16 "
                     "texels in islands made empty, all mips") != std::string::npos &&
            log.find("mip 0: 2 islands, 1 made empty (16 texels); by strongest texel: 1-7: 1 (16 texels), 8-15: 0 (0), "
                     "16-32: 0 (0), 33-128: 0 (0), 129-255: 1 (40)") != std::string::npos &&
            log.find("mip 0 (8x8) alpha 0: 8, 1-2: 0, 3-8: 24, 9-32: 0, 33-128: 0, 129-254: 0, 255: 32") !=
                std::string::npos,
        "log: the settings read, the picture's alpha counted once, its copy made for floor 8, floor 0 and island 8");
  SettingsLogTest(log);
  ColourLogTest(log);
#ifdef EDEXO_HUD_EXT
  ExtLogTest(log);
#endif
  Check(log.find("(same); Draw slot ours 1") != std::string::npos,
        "log: at the end the context still has our table (Windows' own rewrites did not drop the hooks)");
  {
    const size_t at = log.find("debug: draws seen ");
    const unsigned long long seen = at == std::string::npos ? 0 : std::stoull(log.substr(at + 18));
    Check(seen >= static_cast<unsigned long long>(frames) * 72, "log: every draw of the test was seen");
    const size_t next = at == std::string::npos ? at : log.find("debug: draws seen ", at + 1);
    Check(next != std::string::npos && std::stoull(log.substr(next + 18)) >= seen + kOtherTablesFrames &&
              log.find("(REPLACED); Draw slot ours 1", next) != std::string::npos,
          "log: the draws through another mod's table were seen too");
  }
  Check(Count(log, "panel vertex shader taken by its surface") == 4,
        "log: the test's panel shaders taken by their surface (the plain one, the screen test's, and the packed one on both its devices)");
  Check(log.find("slot 1 on the screen (320x180): 64 px wide at 256, 18") != std::string::npos, "log: where the screen has a slot");
  Check(log.find("panel draw (start 0, base 3) learned: 1 quads") != std::string::npos &&
            log.find("placed on the panel quad u 0.000..1.000 v 0.000..1.000") != std::string::npos,
        "log: place = panel learned the packed panel and placed the picture on it");
  Check(log.find("the panel's target is format 29: the picture's colours go in as linear light") != std::string::npos,
        "log: place = panel turns the picture linear for an sRGB target");
  Check(log.find("t2 2200x1800") != std::string::npos, "log: the panel draw with its 2200x1800 surface");
  Check(log.find("1000x1000") == std::string::npos, "log: the square texture never counted as a panel");
  Check(log.find("FAULT") == std::string::npos, "log: no faults");
  Check(Count(log, "behind the game's HUD: a layer of 256x256") >= 1 &&
            Count(log, "behind the game's HUD: not possible for this target (256x256, format 26, 4 samples)") == 1,
        "log: behind the game's HUD: its layer made; a multisampled target has none, said once");
  Check(log.find("connected to EDEXO (slot 1 only)") != std::string::npos &&
            log.find("connected to EDEXO (HUD slots)") != std::string::npos,
        "log: a send-only pipe read as slot 1 only; a two-way one with HUD slots");
  Check(log.find("live HUD: slot 2 first frame 8x4") != std::string::npos &&
            log.find("slot 2 placed on the panel quad") != std::string::npos,
        "log: slot 2's frame and its placement");
  Check(log.find("slot 2's picture 8x4, 4 mip levels") != std::string::npos &&
            log.find("no mips for this format") == std::string::npos,
        "log: the pictures get a full mip chain (8x4: 4 levels), read anisotropically (owner 2026-12-15: 1 px lines)");
  Check(log.find("slot 1's picture 64x32, 7 mip levels, made ahead\r\n") != std::string::npos &&
            log.find("slot 1's picture 8x4, 4 mip levels\r\n") != std::string::npos,
        "log: a picture made ahead for a slot that is drawn, and not for one that is not");
  Check(Count(log, "behind the game's HUD: each of its draws made once, into the layer\r\n") >= 2 &&
            Count(log, "each of its draws made twice again: a draw that is not laid over") >= 1 &&
            Count(log, "each of its draws made twice again: the target copied on the way") >= 1 &&
            Count(log, "each of its draws made twice again: a buffer beside the target") >= 1 &&
            Count(log, "each of its draws made twice again: another way to draw into the target") >= 1 &&
            log.find(" frames with its draws made once") != std::string::npos,
        "log: when the game's draws are made once, when twice again, and why");
  Check(log.find("overlay: picture") != std::string::npos && log.find("8x8") != std::string::npos,
        "log: the picture was read");
  Check(log.find("overlay: drawing into a copy of surface 2200x1800") != std::string::npos,
        "log: drawn into a copy of the 2200x1800 surface");
  Check(log.find("panel draws with the picture") != std::string::npos, "log: the summary counts the picture's draws");
  Check(log.find("geometry #1: surface 2200x1800 at t2; Draw count 3") != std::string::npos &&
            log.find("[PACKEDVERTEXDATAC0 fmt 17 slot 1") != std::string::npos &&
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

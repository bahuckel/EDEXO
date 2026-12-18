// edexo_hud.dll's frame log: see framelog.h (owner 2026-12-17, docs/plan-1.4.8.md item 15).
//
// Everything on the render thread runs inside the game's own calls on its immediate context: the hooks in hooks.cpp call
// in before and after each draw, clear and copy while a capture is asked for or running. Snapshots are GPU copies into
// staging textures, read back once the capture ends (one short stall, on purpose: this is a debugging tool), then turned
// into PNGs and the text written on a thread of its own, which ends when it is done.
#ifndef NOMINMAX
#define NOMINMAX  // std::min / std::max, not windows.h's macros
#endif
#include <windows.h>
#include <d3d11.h>
#include <dxgi.h>
#include <wincodec.h>

#include <algorithm>
#include <cmath>
#include <cstdarg>
#include <cstdint>
#include <cstdio>
#include <cstring>
#include <limits>
#include <string>
#include <unordered_map>
#include <utility>
#include <vector>

#include "framelog.h"
#include "log.h"
#include "texfix.h"

volatile bool g_flOn = false;
volatile bool g_flSelf = false;

namespace {

constexpr LONG kIdle = 0, kArming = 1, kArmed = 2, kCapturing = 3, kWriting = 4;
constexpr ULONGLONG kArmedWaitMs = 1500;  // no frame boundary seen by then: capture by time
constexpr ULONGLONG kTimedMs = 250;
constexpr uint64_t kMaxCalls = 60000;

struct Options {
  int frames = 3;
  bool every = false;
  int maxSnaps = 160;
  int maxMb = 1024;
  int rows = 32;  // screen-size targets: this many whole rows kept after every draw of frame 1 (0: none)
};
constexpr size_t kStripMb = 512;
constexpr size_t kMaxStrips = 4000;

volatile LONG g_state = kIdle;
Options g_opt;              // written while kArming, read by the render thread from kArmed on
wchar_t g_stamp[40] = L"";  // framelog-YYYYMMDD-HHMMSS
char g_by[48] = "";         // what asked for it

// ---- shaders by fingerprint (created on any thread) -----------------------------------------------------------------
SRWLOCK g_shLock = SRWLOCK_INIT;
std::unordered_map<void*, uint64_t>* g_shaders = nullptr;  // lives as long as the game

uint64_t ShaderHash(void* s) {
  if (!s) return 0;
  uint64_t h = 0;
  AcquireSRWLockShared(&g_shLock);
  if (g_shaders) {
    auto it = g_shaders->find(s);
    if (it != g_shaders->end()) h = it->second;
  }
  ReleaseSRWLockShared(&g_shLock);
  return h;
}

// ---- formats --------------------------------------------------------------------------------------------------------
#define FL_F(x) \
  case DXGI_FORMAT_##x: \
    return #x;
const char* FmtName(DXGI_FORMAT f) {
  switch (f) {
    FL_F(UNKNOWN)
    FL_F(R32G32B32A32_TYPELESS)
    FL_F(R32G32B32A32_FLOAT)
    FL_F(R32G32B32A32_UINT)
    FL_F(R32G32B32_FLOAT)
    FL_F(R16G16B16A16_TYPELESS)
    FL_F(R16G16B16A16_FLOAT)
    FL_F(R16G16B16A16_UNORM)
    FL_F(R16G16B16A16_UINT)
    FL_F(R16G16B16A16_SNORM)
    FL_F(R32G32_TYPELESS)
    FL_F(R32G32_FLOAT)
    FL_F(R32G8X24_TYPELESS)
    FL_F(D32_FLOAT_S8X24_UINT)
    FL_F(R32_FLOAT_X8X24_TYPELESS)
    FL_F(R10G10B10A2_TYPELESS)
    FL_F(R10G10B10A2_UNORM)
    FL_F(R10G10B10A2_UINT)
    FL_F(R11G11B10_FLOAT)
    FL_F(R8G8B8A8_TYPELESS)
    FL_F(R8G8B8A8_UNORM)
    FL_F(R8G8B8A8_UNORM_SRGB)
    FL_F(R8G8B8A8_UINT)
    FL_F(R8G8B8A8_SNORM)
    FL_F(R16G16_TYPELESS)
    FL_F(R16G16_FLOAT)
    FL_F(R16G16_UNORM)
    FL_F(R16G16_SNORM)
    FL_F(R32_TYPELESS)
    FL_F(D32_FLOAT)
    FL_F(R32_FLOAT)
    FL_F(R32_UINT)
    FL_F(R24G8_TYPELESS)
    FL_F(D24_UNORM_S8_UINT)
    FL_F(R24_UNORM_X8_TYPELESS)
    FL_F(R8G8_TYPELESS)
    FL_F(R8G8_UNORM)
    FL_F(R16_TYPELESS)
    FL_F(R16_FLOAT)
    FL_F(D16_UNORM)
    FL_F(R16_UNORM)
    FL_F(R16_UINT)
    FL_F(R8_TYPELESS)
    FL_F(R8_UNORM)
    FL_F(R8_UINT)
    FL_F(A8_UNORM)
    FL_F(R9G9B9E5_SHAREDEXP)
    FL_F(BC1_TYPELESS)
    FL_F(BC1_UNORM)
    FL_F(BC1_UNORM_SRGB)
    FL_F(BC2_TYPELESS)
    FL_F(BC2_UNORM)
    FL_F(BC2_UNORM_SRGB)
    FL_F(BC3_TYPELESS)
    FL_F(BC3_UNORM)
    FL_F(BC3_UNORM_SRGB)
    FL_F(BC4_TYPELESS)
    FL_F(BC4_UNORM)
    FL_F(BC4_SNORM)
    FL_F(BC5_TYPELESS)
    FL_F(BC5_UNORM)
    FL_F(BC5_SNORM)
    FL_F(B8G8R8A8_UNORM)
    FL_F(B8G8R8X8_UNORM)
    FL_F(B8G8R8A8_TYPELESS)
    FL_F(B8G8R8A8_UNORM_SRGB)
    FL_F(B8G8R8X8_TYPELESS)
    FL_F(B8G8R8X8_UNORM_SRGB)
    FL_F(BC6H_TYPELESS)
    FL_F(BC6H_UF16)
    FL_F(BC6H_SF16)
    FL_F(BC7_TYPELESS)
    FL_F(BC7_UNORM)
    FL_F(BC7_UNORM_SRGB)
    default:
      return nullptr;
  }
}
#undef FL_F

std::string Fmt(DXGI_FORMAT f) {
  if (const char* n = FmtName(f)) return n;
  char b[24];
  snprintf(b, sizeof(b), "format-%u", static_cast<unsigned>(f));
  return b;
}

// A typeless storage format's usual reading (the view's own format wins when there is one).
DXGI_FORMAT Typed(DXGI_FORMAT f) {
  switch (f) {
    case DXGI_FORMAT_R32G32B32A32_TYPELESS: return DXGI_FORMAT_R32G32B32A32_FLOAT;
    case DXGI_FORMAT_R16G16B16A16_TYPELESS: return DXGI_FORMAT_R16G16B16A16_FLOAT;
    case DXGI_FORMAT_R32G32_TYPELESS: return DXGI_FORMAT_R32G32_FLOAT;
    case DXGI_FORMAT_R10G10B10A2_TYPELESS: return DXGI_FORMAT_R10G10B10A2_UNORM;
    case DXGI_FORMAT_R8G8B8A8_TYPELESS: return DXGI_FORMAT_R8G8B8A8_UNORM;
    case DXGI_FORMAT_R16G16_TYPELESS: return DXGI_FORMAT_R16G16_FLOAT;
    case DXGI_FORMAT_R32_TYPELESS: return DXGI_FORMAT_R32_FLOAT;
    case DXGI_FORMAT_R8G8_TYPELESS: return DXGI_FORMAT_R8G8_UNORM;
    case DXGI_FORMAT_R16_TYPELESS: return DXGI_FORMAT_R16_FLOAT;
    case DXGI_FORMAT_R8_TYPELESS: return DXGI_FORMAT_R8_UNORM;
    case DXGI_FORMAT_B8G8R8A8_TYPELESS: return DXGI_FORMAT_B8G8R8A8_UNORM;
    case DXGI_FORMAT_B8G8R8X8_TYPELESS: return DXGI_FORMAT_B8G8R8X8_UNORM;
    default: return f;
  }
}

// Bytes a pixel of the formats a snapshot can be read from (0: not one of them).
UINT Bpp(DXGI_FORMAT f) {
  switch (Typed(f)) {
    case DXGI_FORMAT_R32G32B32A32_FLOAT: return 16;
    case DXGI_FORMAT_R32G32B32_FLOAT: return 12;
    case DXGI_FORMAT_R16G16B16A16_FLOAT:
    case DXGI_FORMAT_R16G16B16A16_UNORM:
    case DXGI_FORMAT_R32G32_FLOAT: return 8;
    case DXGI_FORMAT_R10G10B10A2_UNORM:
    case DXGI_FORMAT_R11G11B10_FLOAT:
    case DXGI_FORMAT_R8G8B8A8_UNORM:
    case DXGI_FORMAT_R8G8B8A8_UNORM_SRGB:
    case DXGI_FORMAT_R16G16_FLOAT:
    case DXGI_FORMAT_R16G16_UNORM:
    case DXGI_FORMAT_R32_FLOAT:
    case DXGI_FORMAT_B8G8R8A8_UNORM:
    case DXGI_FORMAT_B8G8R8A8_UNORM_SRGB:
    case DXGI_FORMAT_B8G8R8X8_UNORM:
    case DXGI_FORMAT_B8G8R8X8_UNORM_SRGB:
    case DXGI_FORMAT_R9G9B9E5_SHAREDEXP: return 4;
    case DXGI_FORMAT_R8G8_UNORM:
    case DXGI_FORMAT_R16_FLOAT:
    case DXGI_FORMAT_R16_UNORM: return 2;
    case DXGI_FORMAT_R8_UNORM:
    case DXGI_FORMAT_A8_UNORM: return 1;
    default: return 0;
  }
}

float Half(uint16_t h) {
  const int e = (h >> 10) & 31, m = h & 1023;
  float v;
  if (e == 0) v = std::ldexp(static_cast<float>(m), -24);
  else if (e == 31) v = m ? std::numeric_limits<float>::quiet_NaN() : std::numeric_limits<float>::infinity();
  else v = std::ldexp(static_cast<float>(m | 1024), e - 25);
  return (h & 0x8000) ? -v : v;
}

// The 11- and 10-bit floats of R11G11B10 (no sign; 5-bit exponent, bias 15).
float Small(uint32_t v, int mantBits) {
  const uint32_t m = v & ((1u << mantBits) - 1), e = (v >> mantBits) & 31;
  if (e == 0) return std::ldexp(static_cast<float>(m), -14 - mantBits);
  if (e == 31) return m ? std::numeric_limits<float>::quiet_NaN() : std::numeric_limits<float>::infinity();
  return std::ldexp(static_cast<float>(m | (1u << mantBits)), static_cast<int>(e) - 15 - mantBits);
}

// One pixel as RGBA floats; `channels` = how many the format has (1 and 2 are shown as grey / red-green).
void Pixel(DXGI_FORMAT f, const uint8_t* p, float o[4], int* channels, bool* isFloat) {
  uint32_t u = 0;
  uint16_t s[4] = {};
  *channels = 4;
  *isFloat = false;
  o[0] = o[1] = o[2] = 0.0f;
  o[3] = 1.0f;
  switch (Typed(f)) {
    case DXGI_FORMAT_R32G32B32A32_FLOAT: memcpy(o, p, 16); *isFloat = true; break;
    case DXGI_FORMAT_R32G32B32_FLOAT: memcpy(o, p, 12); *channels = 3; *isFloat = true; break;
    case DXGI_FORMAT_R32G32_FLOAT: memcpy(o, p, 8); *channels = 2; *isFloat = true; break;
    case DXGI_FORMAT_R32_FLOAT: memcpy(o, p, 4); *channels = 1; *isFloat = true; break;
    case DXGI_FORMAT_R16G16B16A16_FLOAT:
      memcpy(s, p, 8);
      for (int i = 0; i < 4; ++i) o[i] = Half(s[i]);
      *isFloat = true;
      break;
    case DXGI_FORMAT_R16G16_FLOAT:
      memcpy(s, p, 4);
      o[0] = Half(s[0]);
      o[1] = Half(s[1]);
      *channels = 2;
      *isFloat = true;
      break;
    case DXGI_FORMAT_R16_FLOAT:
      memcpy(s, p, 2);
      o[0] = Half(s[0]);
      *channels = 1;
      *isFloat = true;
      break;
    case DXGI_FORMAT_R16G16B16A16_UNORM:
      memcpy(s, p, 8);
      for (int i = 0; i < 4; ++i) o[i] = static_cast<float>(s[i]) / 65535.0f;
      break;
    case DXGI_FORMAT_R16G16_UNORM:
      memcpy(s, p, 4);
      o[0] = static_cast<float>(s[0]) / 65535.0f;
      o[1] = static_cast<float>(s[1]) / 65535.0f;
      *channels = 2;
      break;
    case DXGI_FORMAT_R16_UNORM:
      memcpy(s, p, 2);
      o[0] = static_cast<float>(s[0]) / 65535.0f;
      *channels = 1;
      break;
    case DXGI_FORMAT_R10G10B10A2_UNORM:
      memcpy(&u, p, 4);
      o[0] = static_cast<float>(u & 1023) / 1023.0f;
      o[1] = static_cast<float>((u >> 10) & 1023) / 1023.0f;
      o[2] = static_cast<float>((u >> 20) & 1023) / 1023.0f;
      o[3] = static_cast<float>(u >> 30) / 3.0f;
      break;
    case DXGI_FORMAT_R11G11B10_FLOAT:
      memcpy(&u, p, 4);
      o[0] = Small(u & 2047, 6);
      o[1] = Small((u >> 11) & 2047, 6);
      o[2] = Small(u >> 22, 5);
      *channels = 3;
      *isFloat = true;
      break;
    case DXGI_FORMAT_R9G9B9E5_SHAREDEXP: {
      memcpy(&u, p, 4);
      const float scale = std::ldexp(1.0f, static_cast<int>(u >> 27) - 24);
      o[0] = static_cast<float>(u & 511) * scale;
      o[1] = static_cast<float>((u >> 9) & 511) * scale;
      o[2] = static_cast<float>((u >> 18) & 511) * scale;
      *channels = 3;
      *isFloat = true;
      break;
    }
    case DXGI_FORMAT_R8G8B8A8_UNORM:
    case DXGI_FORMAT_R8G8B8A8_UNORM_SRGB:
      for (int i = 0; i < 4; ++i) o[i] = static_cast<float>(p[i]) / 255.0f;
      break;
    case DXGI_FORMAT_B8G8R8A8_UNORM:
    case DXGI_FORMAT_B8G8R8A8_UNORM_SRGB:
    case DXGI_FORMAT_B8G8R8X8_UNORM:
    case DXGI_FORMAT_B8G8R8X8_UNORM_SRGB:
      o[0] = static_cast<float>(p[2]) / 255.0f;
      o[1] = static_cast<float>(p[1]) / 255.0f;
      o[2] = static_cast<float>(p[0]) / 255.0f;
      o[3] = static_cast<float>(p[3]) / 255.0f;
      break;
    case DXGI_FORMAT_R8G8_UNORM:
      o[0] = static_cast<float>(p[0]) / 255.0f;
      o[1] = static_cast<float>(p[1]) / 255.0f;
      *channels = 2;
      break;
    case DXGI_FORMAT_R8_UNORM:
    case DXGI_FORMAT_A8_UNORM:
      o[0] = static_cast<float>(p[0]) / 255.0f;
      *channels = 1;
      break;
    default: break;
  }
}

uint8_t ToByte(float c) {
  c = c < 0.0f ? 0.0f : c > 1.0f ? 1.0f : c;
  return static_cast<uint8_t>(c * 255.0f + 0.5f);
}

float SrgbEncode(float c) {
  c = c < 0.0f ? 0.0f : c > 1.0f ? 1.0f : c;
  return c <= 0.0031308f ? c * 12.92f : 1.055f * std::pow(c, 1.0f / 2.4f) - 0.055f;
}

// ---- a capture (render thread) ----------------------------------------------------------------------------------------
struct Snap {
  int n = 0;
  std::string name;  // file name, without the folder
  std::string what;  // what it is, for the text
  ID3D11Texture2D* staging = nullptr;
  UINT w = 0, h = 0, bpp = 0;
  DXGI_FORMAT fmt = DXGI_FORMAT_UNKNOWN;  // read as
  std::vector<uint8_t> px;                // tight rows, after the read-back
};

struct Res {
  int id = 0;
  bool tex2d = false, rt = false, uav = false, ds = false, bb = false;
  uint64_t version = 1, snapped = 0;  // a write bumps the version; a read of an unsaved version saves it
  D3D11_TEXTURE2D_DESC td{};
};

// Rows of a screen-size target as a draw left it: the same rows of every such target after every draw of frame 1, so
// the draw that first writes a pixel (an artifact too faint for an 8-bit picture) can be found from the raw values.
struct Strip {
  uint64_t call = 0;
  int res = 0;
  ID3D11Texture2D* staging = nullptr;
  UINT w = 0, rows = 0, bpp = 0;
  DXGI_FORMAT fmt = DXGI_FORMAT_UNKNOWN;  // read as
  std::vector<uint8_t> px;                // tight rows, after the read-back
};

struct Result {
  std::wstring dir, txt;
  std::string text;
  std::vector<Snap> snaps;
  std::vector<Strip> strips;
  UINT screenH = 0;
};

std::unordered_map<ID3D11Resource*, Res> r_res;            // each AddRef'd until the capture ends
std::unordered_map<ID3D11DeviceChild*, int> r_states;      // samplers and state objects, AddRef'd too
std::unordered_map<ID3D11Resource*, bool> r_bbCache;       // is it a back buffer
std::string r_out;
std::vector<Snap> r_snaps;
std::vector<Strip> r_strips;
size_t r_snapBytes = 0, r_stripBytes = 0;
int r_stripSkipped = 0;
UINT r_screenW = 0, r_screenH = 0;  // the back buffer's size, from the first one seen
int r_snapSkipped = 0, r_nextState = 0;
bool r_init = false, r_prevBb = false, r_timed = false, r_logged = false, r_finalDone = false;
int r_frame = 0;
uint64_t r_seq = 0, r_calls = 0, r_draws = 0, r_dispatches = 0;
ULONGLONG r_armedAt = 0, r_startAt = 0;
// The back buffer as it was after its last draw of frame 1 (a flip-model back buffer is undefined after Present).
ID3D11Texture2D* r_lastBb = nullptr;
DXGI_FORMAT r_lastBbFmt = DXGI_FORMAT_UNKNOWN;
bool r_haveBb = false;
// The draw being logged: what it writes, and its first target.
ID3D11Resource* r_written[16] = {};
int r_nWritten = 0;
ID3D11Resource* r_rt0 = nullptr;
UINT r_rt0Sub = 0;
DXGI_FORMAT r_rt0Fmt = DXGI_FORMAT_UNKNOWN;
bool r_rt0Bb = false, r_compute = false;

void Ap(const char* fmt, ...) {
  char b[2048];
  va_list ap;
  va_start(ap, fmt);
  int n = vsnprintf(b, sizeof(b), fmt, ap);
  va_end(ap);
  if (n < 0) n = 0;
  if (n >= static_cast<int>(sizeof(b))) n = static_cast<int>(sizeof(b)) - 1;
  r_out.append(b, static_cast<size_t>(n));
  r_out += "\r\n";
}

std::string Str(const char* fmt, ...) {
  char b[1024];
  va_list ap;
  va_start(ap, fmt);
  int n = vsnprintf(b, sizeof(b), fmt, ap);
  va_end(ap);
  if (n < 0) n = 0;
  if (n >= static_cast<int>(sizeof(b))) n = static_cast<int>(sizeof(b)) - 1;
  return std::string(b, static_cast<size_t>(n));
}

const char* UsageName(D3D11_USAGE u) {
  switch (u) {
    case D3D11_USAGE_DEFAULT: return "default";
    case D3D11_USAGE_IMMUTABLE: return "immutable";
    case D3D11_USAGE_DYNAMIC: return "dynamic";
    case D3D11_USAGE_STAGING: return "staging";
  }
  return "?";
}

std::string BindText(UINT b) {
  std::string s;
  const std::pair<UINT, const char*> names[] = {
      {D3D11_BIND_VERTEX_BUFFER, "vb"},       {D3D11_BIND_INDEX_BUFFER, "ib"},  {D3D11_BIND_CONSTANT_BUFFER, "cb"},
      {D3D11_BIND_SHADER_RESOURCE, "srv"},    {D3D11_BIND_STREAM_OUTPUT, "so"}, {D3D11_BIND_RENDER_TARGET, "rt"},
      {D3D11_BIND_DEPTH_STENCIL, "ds"},       {D3D11_BIND_UNORDERED_ACCESS, "uav"},
  };
  for (const auto& [bit, name] : names)
    if (b & bit) {
      if (!s.empty()) s += '|';
      s += name;
    }
  return s.empty() ? "none" : s;
}

bool IsBb(ID3D11Resource* r) {
  if (!r) return false;
  auto it = r_bbCache.find(r);
  if (it != r_bbCache.end()) return it->second;
  bool bb = false;
  IDXGIResource* d = nullptr;
  if (SUCCEEDED(r->QueryInterface(__uuidof(IDXGIResource), reinterpret_cast<void**>(&d))) && d) {
    DXGI_USAGE u = 0;
    if (SUCCEEDED(d->GetUsage(&u))) bb = (u & DXGI_USAGE_BACK_BUFFER) != 0;
    d->Release();
  }
  if (bb && !r_screenW) {
    ID3D11Texture2D* t = nullptr;
    if (SUCCEEDED(r->QueryInterface(__uuidof(ID3D11Texture2D), reinterpret_cast<void**>(&t))) && t) {
      D3D11_TEXTURE2D_DESC td{};
      t->GetDesc(&td);
      t->Release();
      r_screenW = td.Width;
      r_screenH = td.Height;
    }
  }
  r_bbCache[r] = bb;
  return bb;
}

// A resource's record; the first time, its description goes into the text and it is held until the capture ends.
Res& Info(ID3D11Resource* r) {
  auto it = r_res.find(r);
  if (it != r_res.end()) return it->second;
  Res x;
  x.id = static_cast<int>(r_res.size()) + 1;
  D3D11_RESOURCE_DIMENSION dim = D3D11_RESOURCE_DIMENSION_UNKNOWN;
  r->GetType(&dim);
  std::string d;
  if (dim == D3D11_RESOURCE_DIMENSION_TEXTURE2D) {
    ID3D11Texture2D* t = nullptr;
    if (SUCCEEDED(r->QueryInterface(__uuidof(ID3D11Texture2D), reinterpret_cast<void**>(&t))) && t) {
      t->GetDesc(&x.td);
      t->Release();
      x.tex2d = true;
      x.rt = (x.td.BindFlags & D3D11_BIND_RENDER_TARGET) != 0;
      x.uav = (x.td.BindFlags & D3D11_BIND_UNORDERED_ACCESS) != 0;
      x.ds = (x.td.BindFlags & D3D11_BIND_DEPTH_STENCIL) != 0;
      x.bb = IsBb(r);
      d = Str("Texture2D %ux%u mips %u array %u %s ms %u usage %s bind %s cpu 0x%X misc 0x%X%s", x.td.Width,
              x.td.Height, x.td.MipLevels, x.td.ArraySize, Fmt(x.td.Format).c_str(), x.td.SampleDesc.Count,
              UsageName(x.td.Usage), BindText(x.td.BindFlags).c_str(), x.td.CPUAccessFlags, x.td.MiscFlags,
              x.bb ? " BACK BUFFER" : "");
    }
  } else if (dim == D3D11_RESOURCE_DIMENSION_BUFFER) {
    ID3D11Buffer* b = nullptr;
    if (SUCCEEDED(r->QueryInterface(__uuidof(ID3D11Buffer), reinterpret_cast<void**>(&b))) && b) {
      D3D11_BUFFER_DESC bd{};
      b->GetDesc(&bd);
      b->Release();
      x.uav = (bd.BindFlags & D3D11_BIND_UNORDERED_ACCESS) != 0;
      d = Str("Buffer %u bytes usage %s bind %s misc 0x%X stride %u", bd.ByteWidth, UsageName(bd.Usage),
              BindText(bd.BindFlags).c_str(), bd.MiscFlags, bd.StructureByteStride);
    }
  } else if (dim == D3D11_RESOURCE_DIMENSION_TEXTURE3D) {
    ID3D11Texture3D* t = nullptr;
    if (SUCCEEDED(r->QueryInterface(__uuidof(ID3D11Texture3D), reinterpret_cast<void**>(&t))) && t) {
      D3D11_TEXTURE3D_DESC td{};
      t->GetDesc(&td);
      t->Release();
      d = Str("Texture3D %ux%ux%u mips %u %s usage %s bind %s", td.Width, td.Height, td.Depth, td.MipLevels,
              Fmt(td.Format).c_str(), UsageName(td.Usage), BindText(td.BindFlags).c_str());
    }
  } else if (dim == D3D11_RESOURCE_DIMENSION_TEXTURE1D) {
    ID3D11Texture1D* t = nullptr;
    if (SUCCEEDED(r->QueryInterface(__uuidof(ID3D11Texture1D), reinterpret_cast<void**>(&t))) && t) {
      D3D11_TEXTURE1D_DESC td{};
      t->GetDesc(&td);
      t->Release();
      d = Str("Texture1D %u mips %u array %u %s usage %s bind %s", td.Width, td.MipLevels, td.ArraySize,
              Fmt(td.Format).c_str(), UsageName(td.Usage), BindText(td.BindFlags).c_str());
    }
  }
  if (d.empty()) d = "(unknown kind)";
  Ap("  + R%d %s", x.id, d.c_str());
  r->AddRef();
  return r_res.emplace(r, x).first->second;
}

std::string R(ID3D11Resource* r) { return r ? Str("R%d", Info(r).id) : std::string("-"); }

const char* AddressName(D3D11_TEXTURE_ADDRESS_MODE a) {
  switch (a) {
    case D3D11_TEXTURE_ADDRESS_WRAP: return "wrap";
    case D3D11_TEXTURE_ADDRESS_MIRROR: return "mirror";
    case D3D11_TEXTURE_ADDRESS_CLAMP: return "clamp";
    case D3D11_TEXTURE_ADDRESS_BORDER: return "border";
    case D3D11_TEXTURE_ADDRESS_MIRROR_ONCE: return "mirror-once";
  }
  return "?";
}

const char* FilterName(D3D11_FILTER f) {
  switch (f) {
    case D3D11_FILTER_MIN_MAG_MIP_POINT: return "point";
    case D3D11_FILTER_MIN_MAG_POINT_MIP_LINEAR: return "point, mips linear";
    case D3D11_FILTER_MIN_POINT_MAG_LINEAR_MIP_POINT: return "min point, mag linear, mip point";
    case D3D11_FILTER_MIN_POINT_MAG_MIP_LINEAR: return "min point, mag + mip linear";
    case D3D11_FILTER_MIN_LINEAR_MAG_MIP_POINT: return "min linear, mag + mip point";
    case D3D11_FILTER_MIN_LINEAR_MAG_POINT_MIP_LINEAR: return "min linear, mag point, mip linear";
    case D3D11_FILTER_MIN_MAG_LINEAR_MIP_POINT: return "bilinear, mip point";
    case D3D11_FILTER_MIN_MAG_MIP_LINEAR: return "trilinear";
    case D3D11_FILTER_ANISOTROPIC: return "anisotropic";
    case D3D11_FILTER_COMPARISON_MIN_MAG_MIP_POINT: return "compare, point";
    case D3D11_FILTER_COMPARISON_MIN_MAG_LINEAR_MIP_POINT: return "compare, bilinear";
    case D3D11_FILTER_COMPARISON_MIN_MAG_MIP_LINEAR: return "compare, trilinear";
    case D3D11_FILTER_COMPARISON_ANISOTROPIC: return "compare, anisotropic";
    default: return "other";
  }
}

std::string LodText(float v) { return v >= 3.0e38f ? std::string("max") : Str("%.2f", v); }

// A state object's or sampler's id; the first time, its description goes into the text.
std::string StateId(ID3D11DeviceChild* o, char kind) {
  if (!o) return "-";
  auto it = r_states.find(o);
  const char* prefix = kind == 'S' ? "S" : kind == 'B' ? "B" : kind == 'R' ? "RS" : "DS";
  if (it != r_states.end()) return Str("%s%d", prefix, it->second);
  const int id = ++r_nextState;
  std::string d;
  if (kind == 'S') {
    D3D11_SAMPLER_DESC s{};
    static_cast<ID3D11SamplerState*>(o)->GetDesc(&s);
    d = Str("filter 0x%X (%s) address %s %s %s bias %.3f aniso %u compare %u lod %s..%s border %.2f %.2f %.2f %.2f",
            static_cast<unsigned>(s.Filter), FilterName(s.Filter), AddressName(s.AddressU), AddressName(s.AddressV),
            AddressName(s.AddressW), s.MipLODBias, s.MaxAnisotropy, static_cast<unsigned>(s.ComparisonFunc),
            LodText(s.MinLOD).c_str(), LodText(s.MaxLOD).c_str(), s.BorderColor[0], s.BorderColor[1],
            s.BorderColor[2], s.BorderColor[3]);
  } else if (kind == 'B') {
    D3D11_BLEND_DESC b{};
    static_cast<ID3D11BlendState*>(o)->GetDesc(&b);
    const auto& t = b.RenderTarget[0];
    d = Str("alpha-to-coverage %d independent %d rt0 blend %d src %d dst %d op %d alpha src %d dst %d op %d mask 0x%X",
            b.AlphaToCoverageEnable, b.IndependentBlendEnable, t.BlendEnable, t.SrcBlend, t.DestBlend, t.BlendOp,
            t.SrcBlendAlpha, t.DestBlendAlpha, t.BlendOpAlpha, t.RenderTargetWriteMask);
  } else if (kind == 'R') {
    D3D11_RASTERIZER_DESC r{};
    static_cast<ID3D11RasterizerState*>(o)->GetDesc(&r);
    d = Str("fill %d cull %d ccw %d depth bias %d clamp %.3f slope %.3f depth clip %d scissor %d msaa %d aa lines %d",
            r.FillMode, r.CullMode, r.FrontCounterClockwise, r.DepthBias, r.DepthBiasClamp, r.SlopeScaledDepthBias,
            r.DepthClipEnable, r.ScissorEnable, r.MultisampleEnable, r.AntialiasedLineEnable);
  } else {
    D3D11_DEPTH_STENCIL_DESC s{};
    static_cast<ID3D11DepthStencilState*>(o)->GetDesc(&s);
    d = Str("depth %d write %d func %d stencil %d", s.DepthEnable, s.DepthWriteMask, s.DepthFunc, s.StencilEnable);
  }
  Ap("  + %s%d %s", prefix, id, d.c_str());
  o->AddRef();
  r_states.emplace(o, id);
  return Str("%s%d", prefix, id);
}

std::string ShaderText(const char* stage, void* s) {
  if (!s) return "";
  const uint64_t h = ShaderHash(s);
  return h ? Str(" %s=%016llX", stage, static_cast<unsigned long long>(h)) : Str(" %s=?%p", stage, s);
}

// A shader resource view: "R12{BC7_UNORM_SRGB m0+11}"; its resource, the subresource it starts at and its format.
std::string SrvText(ID3D11ShaderResourceView* v, ID3D11Resource** res, UINT* sub, DXGI_FORMAT* fmt) {
  *res = nullptr;
  *sub = 0;
  *fmt = DXGI_FORMAT_UNKNOWN;
  ID3D11Resource* r = nullptr;
  v->GetResource(&r);
  if (!r) return "?";
  D3D11_SHADER_RESOURCE_VIEW_DESC d{};
  v->GetDesc(&d);
  Res& info = Info(r);
  std::string s = Str("R%d{%s", info.id, Fmt(d.Format).c_str());
  const UINT mips = info.tex2d ? info.td.MipLevels : 1;
  switch (d.ViewDimension) {
    case D3D11_SRV_DIMENSION_TEXTURE2D:
      s += Str(" m%u+%d", d.Texture2D.MostDetailedMip, static_cast<int>(d.Texture2D.MipLevels));
      *sub = d.Texture2D.MostDetailedMip;
      break;
    case D3D11_SRV_DIMENSION_TEXTURE2DARRAY:
      s += Str(" m%u+%d a%u+%u", d.Texture2DArray.MostDetailedMip, static_cast<int>(d.Texture2DArray.MipLevels),
               d.Texture2DArray.FirstArraySlice, d.Texture2DArray.ArraySize);
      *sub = D3D11CalcSubresource(d.Texture2DArray.MostDetailedMip, d.Texture2DArray.FirstArraySlice, mips);
      break;
    case D3D11_SRV_DIMENSION_TEXTURECUBE:
      s += Str(" cube m%u+%d", d.TextureCube.MostDetailedMip, static_cast<int>(d.TextureCube.MipLevels));
      *sub = d.TextureCube.MostDetailedMip;
      break;
    case D3D11_SRV_DIMENSION_TEXTURE2DMS: s += " ms"; break;
    case D3D11_SRV_DIMENSION_TEXTURE3D:
      s += Str(" 3d m%u+%d", d.Texture3D.MostDetailedMip, static_cast<int>(d.Texture3D.MipLevels));
      break;
    case D3D11_SRV_DIMENSION_BUFFER: s += Str(" buf %u+%u", d.Buffer.FirstElement, d.Buffer.NumElements); break;
    case D3D11_SRV_DIMENSION_BUFFEREX:
      s += Str(" bufex %u+%u", d.BufferEx.FirstElement, d.BufferEx.NumElements);
      break;
    default: s += Str(" dim %d", static_cast<int>(d.ViewDimension)); break;
  }
  s += "}";
  *res = r;
  *fmt = d.Format;
  r->Release();  // held by r_res
  return s;
}

std::string RtvText(ID3D11RenderTargetView* v, ID3D11Resource** res, UINT* sub, DXGI_FORMAT* fmt) {
  *res = nullptr;
  *sub = 0;
  *fmt = DXGI_FORMAT_UNKNOWN;
  ID3D11Resource* r = nullptr;
  v->GetResource(&r);
  if (!r) return "?";
  D3D11_RENDER_TARGET_VIEW_DESC d{};
  v->GetDesc(&d);
  Res& info = Info(r);
  std::string s = Str("R%d{%s", info.id, Fmt(d.Format).c_str());
  if (d.ViewDimension == D3D11_RTV_DIMENSION_TEXTURE2D) {
    s += Str(" m%u", d.Texture2D.MipSlice);
    *sub = d.Texture2D.MipSlice;
  } else if (d.ViewDimension == D3D11_RTV_DIMENSION_TEXTURE2DARRAY) {
    s += Str(" m%u a%u+%u", d.Texture2DArray.MipSlice, d.Texture2DArray.FirstArraySlice, d.Texture2DArray.ArraySize);
    *sub = D3D11CalcSubresource(d.Texture2DArray.MipSlice, d.Texture2DArray.FirstArraySlice,
                                info.tex2d ? info.td.MipLevels : 1);
  } else if (d.ViewDimension == D3D11_RTV_DIMENSION_TEXTURE2DMS) {
    s += " ms";
  }
  s += "}";
  if (info.bb) s += "*BB";
  *res = r;
  *fmt = d.Format;
  r->Release();
  return s;
}

void SaveSnap(ID3D11DeviceContext* c, ID3D11Resource* r, const D3D11_TEXTURE2D_DESC& td, UINT sub,
              DXGI_FORMAT viewFmt, const std::string& name, const std::string& what) {
  if (static_cast<int>(r_snaps.size()) >= g_opt.maxSnaps) {
    ++r_snapSkipped;
    return;
  }
  const UINT mips = td.MipLevels ? td.MipLevels : 1;
  const UINT mip = sub % mips;
  const UINT w = std::max(1u, td.Width >> mip), h = std::max(1u, td.Height >> mip);
  const DXGI_FORMAT readAs = Typed(viewFmt != DXGI_FORMAT_UNKNOWN ? viewFmt : td.Format);
  const UINT bpp = Bpp(td.Format);
  if (!bpp || Bpp(readAs) != bpp) {
    Ap("    (not saved: %s, a format the log cannot turn into a picture)", Fmt(readAs).c_str());
    return;
  }
  const size_t bytes = static_cast<size_t>(w) * h * bpp;
  if (r_snapBytes + bytes > (static_cast<size_t>(g_opt.maxMb) << 20)) {
    ++r_snapSkipped;
    return;
  }
  ID3D11Device* dev = nullptr;
  c->GetDevice(&dev);
  if (!dev) return;
  D3D11_TEXTURE2D_DESC sd{};
  sd.Width = w;
  sd.Height = h;
  sd.MipLevels = 1;
  sd.ArraySize = 1;
  sd.Format = td.Format;
  sd.SampleDesc.Count = 1;
  sd.Usage = D3D11_USAGE_STAGING;
  sd.CPUAccessFlags = D3D11_CPU_ACCESS_READ;
  ID3D11Texture2D* st = nullptr;
  ID3D11Texture2D* tmp = nullptr;
  if (SUCCEEDED(dev->CreateTexture2D(&sd, nullptr, &st)) && st) {
    g_flSelf = true;
    if (td.SampleDesc.Count > 1) {
      D3D11_TEXTURE2D_DESC rd = sd;
      rd.Usage = D3D11_USAGE_DEFAULT;
      rd.CPUAccessFlags = 0;
      if (SUCCEEDED(dev->CreateTexture2D(&rd, nullptr, &tmp)) && tmp) {
        c->ResolveSubresource(tmp, 0, r, sub, readAs);
        c->CopyResource(st, tmp);
      }
    } else {
      c->CopySubresourceRegion(st, 0, 0, 0, 0, r, sub, nullptr);
    }
    g_flSelf = false;
  }
  if (tmp) tmp->Release();
  dev->Release();
  if (!st) {
    Ap("    (not saved: no staging texture)");
    return;
  }
  Snap s;
  s.n = static_cast<int>(r_snaps.size()) + 1;
  s.name = Str("s%03d-%s.png", s.n, name.c_str());
  s.what = what;
  s.staging = st;
  s.w = w;
  s.h = h;
  s.bpp = bpp;
  s.fmt = readAs;
  r_snapBytes += bytes;
  Ap("    snap s%03d: %s (%ux%u %s) -> %s", s.n, what.c_str(), w, h, Fmt(readAs).c_str(), s.name.c_str());
  r_snaps.push_back(std::move(s));
}

void SnapFinal(ID3D11DeviceContext* c) {
  if (r_finalDone || !r_haveBb || !r_lastBb) return;
  r_finalDone = true;
  D3D11_TEXTURE2D_DESC d{};
  r_lastBb->GetDesc(&d);
  SaveSnap(c, r_lastBb, d, 0, r_lastBbFmt, "final-frame1", "the back buffer after the game's last draw to it in frame 1");
}

// Row y of `rows` evenly spread over a target `h` tall (the same rows every time, so strips line up).
UINT StripRow(UINT k, UINT rows, UINT h) { return static_cast<UINT>((2ull * k + 1) * h / (2ull * rows)); }

void SaveStrip(ID3D11DeviceContext* c, ID3D11Resource* r, DXGI_FORMAT viewFmt) {
  if (!g_opt.rows || r_frame != 1 || !r || !r_screenW) return;
  Res& info = Info(r);
  const D3D11_TEXTURE2D_DESC& td = info.td;
  if (!info.tex2d || info.ds || td.Width != r_screenW || td.Height != r_screenH || td.SampleDesc.Count != 1 ||
      td.MipLevels != 1 || td.ArraySize != 1)
    return;
  const DXGI_FORMAT readAs = Typed(viewFmt != DXGI_FORMAT_UNKNOWN ? viewFmt : td.Format);
  const UINT bpp = Bpp(td.Format);
  if (!bpp || Bpp(readAs) != bpp) return;
  const UINT rows = std::min<UINT>(static_cast<UINT>(g_opt.rows), td.Height);
  const size_t bytes = static_cast<size_t>(td.Width) * rows * bpp;
  if (r_strips.size() >= kMaxStrips || r_stripBytes + bytes > (kStripMb << 20)) {
    ++r_stripSkipped;
    return;
  }
  ID3D11Device* dev = nullptr;
  c->GetDevice(&dev);
  if (!dev) return;
  D3D11_TEXTURE2D_DESC sd{};
  sd.Width = td.Width;
  sd.Height = rows;
  sd.MipLevels = 1;
  sd.ArraySize = 1;
  sd.Format = td.Format;
  sd.SampleDesc.Count = 1;
  sd.Usage = D3D11_USAGE_STAGING;
  sd.CPUAccessFlags = D3D11_CPU_ACCESS_READ;
  ID3D11Texture2D* st = nullptr;
  if (SUCCEEDED(dev->CreateTexture2D(&sd, nullptr, &st)) && st) {
    g_flSelf = true;
    for (UINT k = 0; k < rows; ++k) {
      const UINT y = StripRow(k, rows, td.Height);
      const D3D11_BOX box{0, y, 0, td.Width, y + 1, 1};
      c->CopySubresourceRegion(st, 0, 0, k, 0, r, 0, &box);
    }
    g_flSelf = false;
  }
  dev->Release();
  if (!st) return;
  Strip s;
  s.call = r_seq;
  s.res = info.id;
  s.staging = st;
  s.w = td.Width;
  s.rows = rows;
  s.bpp = bpp;
  s.fmt = readAs;
  r_stripBytes += bytes;
  r_strips.push_back(std::move(s));
}

void ReleaseAll() {
  for (auto& [r, info] : r_res) r->Release();
  for (auto& [o, id] : r_states) o->Release();
  for (auto& s : r_snaps)
    if (s.staging) s.staging->Release();
  for (auto& s : r_strips)
    if (s.staging) s.staging->Release();
  r_strips.clear();
  if (r_lastBb) r_lastBb->Release();
  r_lastBb = nullptr;
  r_res.clear();
  r_states.clear();
  r_bbCache.clear();
  r_snaps.clear();
  r_out.clear();
  r_init = false;
}

DWORD WINAPI Writer(void* arg);

void Finish(ID3D11DeviceContext* c, const char* why) {
  if (r_frame == 1) SnapFinal(c);
  // Read every snapshot back (the one stall of a capture).
  size_t read = 0;
  for (auto& s : r_snaps) {
    D3D11_MAPPED_SUBRESOURCE m{};
    if (s.staging && SUCCEEDED(c->Map(s.staging, 0, D3D11_MAP_READ, 0, &m)) && m.pData) {
      const size_t row = static_cast<size_t>(s.w) * s.bpp;
      s.px.resize(row * s.h);
      for (UINT y = 0; y < s.h; ++y)
        memcpy(s.px.data() + row * y, static_cast<const uint8_t*>(m.pData) + static_cast<size_t>(m.RowPitch) * y, row);
      c->Unmap(s.staging, 0);
      ++read;
    }
    if (s.staging) s.staging->Release();
    s.staging = nullptr;
  }
  for (auto& s : r_strips) {
    D3D11_MAPPED_SUBRESOURCE m{};
    if (s.staging && SUCCEEDED(c->Map(s.staging, 0, D3D11_MAP_READ, 0, &m)) && m.pData) {
      const size_t row = static_cast<size_t>(s.w) * s.bpp;
      s.px.resize(row * s.rows);
      for (UINT y = 0; y < s.rows; ++y)
        memcpy(s.px.data() + row * y, static_cast<const uint8_t*>(m.pData) + static_cast<size_t>(m.RowPitch) * y, row);
      c->Unmap(s.staging, 0);
    }
    if (s.staging) s.staging->Release();
    s.staging = nullptr;
  }
  Ap("");
  Ap("capture ended: %s. %llu calls (%llu draws, %llu dispatches), %zu resources, %d states and samplers, %zu snapshots "
     "(%zu MB)%s, %zu row strips (%zu MB)%s",
     why, static_cast<unsigned long long>(r_calls), static_cast<unsigned long long>(r_draws),
     static_cast<unsigned long long>(r_dispatches), r_res.size(), r_nextState, r_snaps.size(), r_snapBytes >> 20,
     r_snapSkipped ? Str(", %d more not saved (max_snaps / max_mb)", r_snapSkipped).c_str() : "", r_strips.size(),
     r_stripBytes >> 20, r_stripSkipped ? Str(", %d more not kept (the strip cap)", r_stripSkipped).c_str() : "");
  auto* out = new Result();
  const std::wstring dir = LogDir();
  out->dir = dir + L"\\" + g_stamp;
  out->txt = dir + L"\\" + g_stamp + L".txt";
  out->text.swap(r_out);
  out->snaps.swap(r_snaps);
  out->strips.swap(r_strips);
  out->screenH = r_screenH;
  Log("frame log: captured %llu calls in %d frame(s), %zu snapshots read back (%zu); writing %ls",
      static_cast<unsigned long long>(r_calls), r_timed ? 0 : std::min(r_frame, g_opt.frames), out->snaps.size(), read,
      out->txt.c_str());
  ReleaseAll();
  g_flOn = false;
  InterlockedExchange(&g_state, kWriting);
  HANDLE t = CreateThread(nullptr, 0, &Writer, out, 0, nullptr);
  if (t) {
    CloseHandle(t);
  } else {
    delete out;
    Log("frame log: no thread to write it; dropped");
    InterlockedExchange(&g_state, kIdle);
  }
}

void InitCapture() {
  ReleaseAll();
  r_out.reserve(1 << 20);
  r_snapBytes = r_stripBytes = 0;
  r_snapSkipped = r_stripSkipped = 0;
  r_screenW = r_screenH = 0;
  r_nextState = 0;
  r_prevBb = r_timed = r_logged = r_finalDone = r_haveBb = false;
  r_frame = 0;
  r_seq = r_calls = r_draws = r_dispatches = 0;
  r_armedAt = GetTickCount64();
  r_init = true;
  char stamp[40];
  snprintf(stamp, sizeof(stamp), "%ls", g_stamp);
  Ap("EDEXO frame log %s (edexo_hud.dll; docs/plan-1.4.8.md item 15). Asked by %s; frames %d, every draw's target %s, "
     "at most %d snapshots / %d MB; %d rows of each screen-size target after every draw of frame 1 (strips.txt).",
     stamp, g_by, g_opt.frames, g_opt.every ? "saved (frame 1)" : "not saved", g_opt.maxSnaps, g_opt.maxMb,
     g_opt.rows);
  Ap("Lines: #call f<frame> Call(args) vs/ps/cs=<fingerprint, FNV-1a 64 of the bytecode the device got> topo, "
     "rt=[targets] ds=<depth target> vp <x y wxh>, RS/B/DS states (+ref), t=[pixel shader textures] s=[samplers] "
     "vt=[vertex shader textures]. R<n>{view format m<first mip>+<mip count>} = resource n; \"*BB\" = a back buffer. "
     "\"+\" lines describe a resource or state the first time it is seen. A snapshot is a render target as the draw "
     "read it (frame 1).");
}

void Begin() {
  r_startAt = GetTickCount64();
  r_frame = 1;
  InterlockedExchange(&g_state, kCapturing);
  Ap("capture started %s", r_timed ? "by time (no back-buffer frame boundary in 1.5 s): 250 ms of calls"
                                   : "at a frame's first draw (the first after the back buffer)");
  Ap("---- frame 1 ----");
  Log("frame log: capturing (%s)", r_timed ? "by time" : "by frames");
}

void EndFrame(ID3D11DeviceContext* c) {
  if (r_frame == 1) SnapFinal(c);
  ++r_frame;
  if (r_frame > g_opt.frames) {
    char why[48];
    snprintf(why, sizeof(why), "%d whole frames", g_opt.frames);
    Finish(c, why);
    return;
  }
  Ap("---- frame %d (the game drew to the back buffer, then to another target) ----", r_frame);
}

void Written(ID3D11Resource* r) {
  if (r && r_nWritten < 16) r_written[r_nWritten++] = r;
}

void ReadInput(ID3D11DeviceContext* c, ID3D11Resource* r, UINT sub, DXGI_FORMAT fmt, const char* slot) {
  if (!r || r_frame != 1) return;
  Res& info = Info(r);
  if (!info.tex2d || info.ds || !(info.rt || info.uav) || info.snapped == info.version) return;
  info.snapped = info.version;
  if (TexFixIsOurs(r)) {  // a clean copy of a game picture (texfix.h): described above, never saved
    Ap("    (R%d: the texture fix's clean copy of a game picture, not saved)", info.id);
    return;
  }
  SaveSnap(c, r, info.td, sub, fmt, Str("R%d-read-%06llu-%s", info.id, static_cast<unsigned long long>(r_seq), slot),
           Str("R%d as call #%llu read it (%s)", info.id, static_cast<unsigned long long>(r_seq), slot));
}

void LogDraw(ID3D11DeviceContext* c, const char* kind, const UINT* a, int n, bool compute, ID3D11Buffer* indirect) {
  ++r_seq;
  ++r_calls;
  if (compute) ++r_dispatches;
  else ++r_draws;
  r_nWritten = 0;
  r_rt0 = nullptr;
  r_rt0Bb = false;
  r_compute = compute;
  std::string line = Str("#%llu f%d %s(", static_cast<unsigned long long>(r_seq), r_frame, kind);
  for (int i = 0; i < n; ++i) line += Str(i ? ", %u" : "%u", a[i]);
  if (indirect) line += (n ? ", " : "") + R(indirect);
  line += ")";
  struct Input {
    ID3D11Resource* r;
    UINT sub;
    DXGI_FORMAT fmt;
    char slot[8];
  };
  std::vector<Input> inputs;
  auto srvs = [&](ID3D11ShaderResourceView* const* v, UINT count, const char* tag, const char* prefix) {
    std::string s;
    for (UINT i = 0; i < count; ++i) {
      if (!v[i]) continue;
      Input in{};
      const std::string t = SrvText(v[i], &in.r, &in.sub, &in.fmt);
      s += Str("%s%s%u=%s", s.empty() ? "" : " ", prefix, i, t.c_str());
      snprintf(in.slot, sizeof(in.slot), "%s%u", prefix, i);
      inputs.push_back(in);
    }
    if (!s.empty()) line += Str(" %s=[%s]", tag, s.c_str());
  };
  ID3D11ShaderResourceView* t[16] = {};
  ID3D11SamplerState* smp[16] = {};
  if (compute) {
    ID3D11ComputeShader* cs = nullptr;
    UINT k = 0;
    c->CSGetShader(&cs, nullptr, &k);
    line += ShaderText("cs", cs);
    if (cs) cs->Release();
    c->CSGetShaderResources(0, 16, t);
    srvs(t, 16, "t", "t");
    ID3D11UnorderedAccessView* u[8] = {};
    c->CSGetUnorderedAccessViews(0, 8, u);
    std::string us;
    for (UINT i = 0; i < 8; ++i) {
      if (!u[i]) continue;
      ID3D11Resource* r = nullptr;
      u[i]->GetResource(&r);
      if (r) {
        us += Str("%su%u=%s", us.empty() ? "" : " ", i, R(r).c_str());
        Written(r);
        r->Release();
      }
      u[i]->Release();
    }
    if (!us.empty()) line += Str(" u=[%s]", us.c_str());
    c->CSGetSamplers(0, 16, smp);
  } else {
    ID3D11VertexShader* vs = nullptr;
    ID3D11PixelShader* ps = nullptr;
    ID3D11GeometryShader* gs = nullptr;
    ID3D11HullShader* hs = nullptr;
    UINT k = 0;
    c->VSGetShader(&vs, nullptr, &k);
    k = 0;
    c->PSGetShader(&ps, nullptr, &k);
    k = 0;
    c->GSGetShader(&gs, nullptr, &k);
    k = 0;
    c->HSGetShader(&hs, nullptr, &k);
    line += ShaderText("vs", vs) + ShaderText("ps", ps) + ShaderText("gs", gs) + ShaderText("hs", hs);
    if (vs) vs->Release();
    if (ps) ps->Release();
    if (gs) gs->Release();
    if (hs) hs->Release();
    D3D11_PRIMITIVE_TOPOLOGY topo = D3D11_PRIMITIVE_TOPOLOGY_UNDEFINED;
    c->IAGetPrimitiveTopology(&topo);
    line += Str(" topo %d", static_cast<int>(topo));
    ID3D11RenderTargetView* rtv[8] = {};
    ID3D11DepthStencilView* dsv = nullptr;
    c->OMGetRenderTargets(8, rtv, &dsv);
    std::string rs;
    for (UINT i = 0; i < 8; ++i) {
      if (!rtv[i]) continue;
      ID3D11Resource* r = nullptr;
      UINT sub = 0;
      DXGI_FORMAT f = DXGI_FORMAT_UNKNOWN;
      rs += Str("%s%s", rs.empty() ? "" : " ", RtvText(rtv[i], &r, &sub, &f).c_str());
      Written(r);
      if (i == 0 && r) {
        r_rt0 = r;
        r_rt0Sub = sub;
        r_rt0Fmt = f;
        r_rt0Bb = Info(r).bb;
      }
      rtv[i]->Release();
    }
    line += Str(" rt=[%s]", rs.c_str());
    if (dsv) {
      ID3D11Resource* r = nullptr;
      dsv->GetResource(&r);
      if (r) {
        line += " ds=" + R(r);
        Written(r);
        r->Release();
      }
      dsv->Release();
    }
    D3D11_VIEWPORT vp[16];
    UINT nvp = 16;
    c->RSGetViewports(&nvp, vp);
    if (nvp)
      line += Str(" vp %.0f %.0f %.0fx%.0f%s", vp[0].TopLeftX, vp[0].TopLeftY, vp[0].Width, vp[0].Height,
                  nvp > 1 ? Str(" (+%u)", nvp - 1).c_str() : "");
    ID3D11RasterizerState* rast = nullptr;
    c->RSGetState(&rast);
    ID3D11BlendState* bs = nullptr;
    float factor[4];
    UINT mask = 0;
    c->OMGetBlendState(&bs, factor, &mask);
    ID3D11DepthStencilState* dss = nullptr;
    UINT ref = 0;
    c->OMGetDepthStencilState(&dss, &ref);
    line += " " + StateId(rast, 'R') + " " + StateId(bs, 'B') + " " + StateId(dss, 'D') + Str(" ref %u", ref);
    if (rast) rast->Release();
    if (bs) bs->Release();
    if (dss) dss->Release();
    c->PSGetShaderResources(0, 16, t);
    srvs(t, 16, "t", "t");
    for (auto*& v : t)
      if (v) v->Release(), v = nullptr;
    ID3D11ShaderResourceView* vt[8] = {};
    c->VSGetShaderResources(0, 8, vt);
    srvs(vt, 8, "vt", "vt");
    for (auto* v : vt)
      if (v) v->Release();
    c->PSGetSamplers(0, 16, smp);
  }
  for (auto*& v : t)
    if (v) v->Release(), v = nullptr;
  std::string ss;
  for (UINT i = 0; i < 16; ++i) {
    if (!smp[i]) continue;
    ss += Str("%ss%u=%s", ss.empty() ? "" : " ", i, StateId(smp[i], 'S').c_str());
    smp[i]->Release();
  }
  if (!ss.empty()) line += Str(" s=[%s]", ss.c_str());
  Ap("%s", line.c_str());
  for (const Input& in : inputs) ReadInput(c, in.r, in.sub, in.fmt, in.slot);
}

void BeforeDraw(ID3D11DeviceContext* c, const char* kind, const UINT* a, int n, bool compute, ID3D11Buffer* indirect) {
  r_logged = false;
  const LONG st = g_state;
  if (st != kArmed && st != kCapturing) return;
  if (!r_init) InitCapture();
  bool bb = false;
  if (!compute) {
    ID3D11RenderTargetView* rtv = nullptr;
    c->OMGetRenderTargets(1, &rtv, nullptr);
    if (rtv) {
      ID3D11Resource* r = nullptr;
      rtv->GetResource(&r);
      if (r) {
        bb = IsBb(r);
        r->Release();
      }
      rtv->Release();
    }
  }
  const bool boundary = !compute && r_prevBb && !bb;
  if (!compute) r_prevBb = bb;
  if (st == kArmed) {
    if (!boundary) {
      if (GetTickCount64() - r_armedAt < kArmedWaitMs) return;
      r_timed = true;
    }
    Begin();
  } else {
    if (boundary && !r_timed) {
      EndFrame(c);
      if (g_state != kCapturing) return;
    }
    if (r_timed && GetTickCount64() - r_startAt > kTimedMs) {
      Finish(c, "the 250 ms window ended");
      return;
    }
    if (r_calls >= kMaxCalls) {
      Finish(c, "cut at 60000 calls");
      return;
    }
  }
  LogDraw(c, kind, a, n, compute, indirect);
  r_logged = true;
}

void AfterDraw(ID3D11DeviceContext* c) {
  if (!r_logged || g_state != kCapturing) return;
  r_logged = false;
  for (int i = 0; i < r_nWritten; ++i) ++Info(r_written[i]).version;
  if (r_frame == 1)
    for (int i = 0; i < r_nWritten; ++i)
      SaveStrip(c, r_written[i], r_written[i] == r_rt0 ? r_rt0Fmt : DXGI_FORMAT_UNKNOWN);
  if (r_frame != 1 || r_compute || !r_rt0) return;
  Res& rt = Info(r_rt0);
  if (g_opt.every && rt.tex2d && !rt.ds) {
    rt.snapped = rt.version;
    SaveSnap(c, r_rt0, rt.td, r_rt0Sub, r_rt0Fmt,
             Str("R%d-after-%06llu", rt.id, static_cast<unsigned long long>(r_seq)),
             Str("R%d after call #%llu", rt.id, static_cast<unsigned long long>(r_seq)));
  }
  if (r_rt0Bb && rt.tex2d && rt.td.SampleDesc.Count == 1) {
    if (!r_lastBb) {
      ID3D11Device* dev = nullptr;
      c->GetDevice(&dev);
      if (dev) {
        D3D11_TEXTURE2D_DESC d = rt.td;
        d.Width = std::max(1u, d.Width >> (r_rt0Sub % std::max(1u, d.MipLevels)));
        d.Height = std::max(1u, d.Height >> (r_rt0Sub % std::max(1u, d.MipLevels)));
        d.MipLevels = 1;
        d.ArraySize = 1;
        d.Usage = D3D11_USAGE_DEFAULT;
        d.BindFlags = 0;
        d.CPUAccessFlags = 0;
        d.MiscFlags = 0;
        dev->CreateTexture2D(&d, nullptr, &r_lastBb);
        dev->Release();
      }
    }
    if (r_lastBb) {
      g_flSelf = true;
      c->CopySubresourceRegion(r_lastBb, 0, 0, 0, 0, r_rt0, r_rt0Sub, nullptr);
      g_flSelf = false;
      r_haveBb = true;
      r_lastBbFmt = r_rt0Fmt;
    }
  }
}

// The calls that are not draws: logged while capturing, and what they write counts as written.
bool Capturing() { return g_state == kCapturing && r_init; }

void Line(const std::string& what) {
  ++r_seq;
  ++r_calls;
  Ap("#%llu f%d %s", static_cast<unsigned long long>(r_seq), r_frame, what.c_str());
}

void Bump(ID3D11Resource* r) {
  if (r) ++Info(r).version;
}

void ClearRtvImpl(ID3D11RenderTargetView* v, const float* col) {
  if (!Capturing() || !v) return;
  ID3D11Resource* r = nullptr;
  UINT sub = 0;
  DXGI_FORMAT f = DXGI_FORMAT_UNKNOWN;
  const std::string t = RtvText(v, &r, &sub, &f);
  Line(Str("ClearRenderTargetView %s to (%.4g %.4g %.4g %.4g)", t.c_str(), col[0], col[1], col[2], col[3]));
  Bump(r);
}

void ClearDsvImpl(ID3D11DepthStencilView* v, UINT flags, float depth, UINT stencil) {
  if (!Capturing() || !v) return;
  ID3D11Resource* r = nullptr;
  v->GetResource(&r);
  if (!r) return;
  Line(Str("ClearDepthStencilView %s flags %u depth %.4g stencil %u", R(r).c_str(), flags, depth, stencil));
  Bump(r);
  r->Release();
}

void ClearUavImpl(ID3D11UnorderedAccessView* v, bool isFloat) {
  if (!Capturing() || !v) return;
  ID3D11Resource* r = nullptr;
  v->GetResource(&r);
  if (!r) return;
  Line(Str("ClearUnorderedAccessView%s %s", isFloat ? "Float" : "Uint", R(r).c_str()));
  Bump(r);
  r->Release();
}

void CopyImpl(const char* kind, ID3D11Resource* dst, UINT dstSub, UINT x, UINT y, UINT z, ID3D11Resource* src,
              UINT srcSub, const D3D11_BOX* box, DXGI_FORMAT fmt) {
  if (!Capturing() || !dst) return;
  std::string s = Str("%s %s", kind, R(dst).c_str());
  if (dstSub != ~0u) s += Str("[%u]", dstSub);
  if (x || y || z) s += Str(" at %u %u %u", x, y, z);
  s += " <- " + R(src);
  if (srcSub != ~0u) s += Str("[%u]", srcSub);
  if (box) s += Str(" box %u %u %u - %u %u %u", box->left, box->top, box->front, box->right, box->bottom, box->back);
  if (fmt != DXGI_FORMAT_UNKNOWN) s += " as " + Fmt(fmt);
  Line(s);
  Bump(dst);
}

void UpdateImpl(ID3D11Resource* dst, UINT sub, const D3D11_BOX* box) {
  if (!Capturing() || !dst) return;
  std::string s = Str("UpdateSubresource %s[%u]", R(dst).c_str(), sub);
  if (box) s += Str(" box %u %u %u - %u %u %u", box->left, box->top, box->front, box->right, box->bottom, box->back);
  Line(s);
  Bump(dst);
}

void GenerateMipsImpl(ID3D11ShaderResourceView* v) {
  if (!Capturing() || !v) return;
  ID3D11Resource* r = nullptr;
  UINT sub = 0;
  DXGI_FORMAT f = DXGI_FORMAT_UNKNOWN;
  const std::string t = SrvText(v, &r, &sub, &f);
  Line("GenerateMips " + t);
  Bump(r);
}

void ExecuteImpl() {
  if (!Capturing()) return;
  Line("ExecuteCommandList (work recorded on another context: its calls are not in this log)");
}

/** What a capture holds let go, even after a fault (its references kept the back buffer: ResizeBuffers failed). */
void SafeReleaseAll() {
  __try {
    ReleaseAll();
  } __except (EXCEPTION_EXECUTE_HANDLER) {
    Log("frame log: could not let go of the capture's objects after the fault");
  }
}

void Fault(const char* where) {
  Log("frame log FAULT in %s: this capture is dropped (the game goes on)", where);
  g_flOn = false;
  SafeReleaseAll();  // review 2026-12-18: what it held stayed AddRef'd (the back buffer among them)
  r_init = false;    // the next capture starts clean
  InterlockedExchange(&g_state, kIdle);
}

// ---- asking for a capture -------------------------------------------------------------------------------------------
/** The developer's keys on (a `framelog-keys` file beside the log; FrameLogCheckFile, read by the overlay's worker). */
volatile bool g_keysOn = false;

void Arm(const Options& o, const char* by) {
  if (InterlockedCompareExchange(&g_state, kArming, kIdle) != kIdle) {
    Log("frame log: %s asked for a capture while one is running; ignored", by);
    return;
  }
  g_opt = o;
  SYSTEMTIME t;
  GetLocalTime(&t);
  swprintf_s(g_stamp, L"framelog-%04u%02u%02u-%02u%02u%02u", t.wYear, t.wMonth, t.wDay, t.wHour, t.wMinute, t.wSecond);
  strncpy_s(g_by, by, _TRUNCATE);
  r_init = false;
  InterlockedExchange(&g_state, kArmed);
  g_flOn = true;
  Log("frame log: asked for by %s (frames %d%s); starts at the next frame", by, o.frames,
      o.every ? ", every draw's target" : "");
}

// ---- writing it (a thread per capture) ----------------------------------------------------------------------------------
bool WritePng(IWICImagingFactory* wic, const std::wstring& path, UINT w, UINT h, std::vector<uint8_t>& rgba) {
  IWICStream* stream = nullptr;
  IWICBitmapEncoder* enc = nullptr;
  IWICBitmapFrameEncode* frame = nullptr;
  IPropertyBag2* props = nullptr;
  bool ok = false;
  WICPixelFormatGUID pf = GUID_WICPixelFormat32bppRGBA;
  if (SUCCEEDED(wic->CreateStream(&stream)) && SUCCEEDED(stream->InitializeFromFilename(path.c_str(), GENERIC_WRITE)) &&
      SUCCEEDED(wic->CreateEncoder(GUID_ContainerFormatPng, nullptr, &enc)) &&
      SUCCEEDED(enc->Initialize(stream, WICBitmapEncoderNoCache)) && SUCCEEDED(enc->CreateNewFrame(&frame, &props)) &&
      SUCCEEDED(frame->Initialize(props)) && SUCCEEDED(frame->SetSize(w, h)) && SUCCEEDED(frame->SetPixelFormat(&pf))) {
    if (pf == GUID_WICPixelFormat32bppBGRA)
      for (size_t i = 0; i + 3 < rgba.size(); i += 4) std::swap(rgba[i], rgba[i + 2]);
    ok = (pf == GUID_WICPixelFormat32bppRGBA || pf == GUID_WICPixelFormat32bppBGRA) &&
         SUCCEEDED(frame->WritePixels(h, w * 4, static_cast<UINT>(rgba.size()), rgba.data())) &&
         SUCCEEDED(frame->Commit()) && SUCCEEDED(enc->Commit());
  }
  if (props) props->Release();
  if (frame) frame->Release();
  if (enc) enc->Release();
  if (stream) stream->Release();
  return ok;
}

bool WriteBytes(const std::wstring& path, const void* data, size_t size) {
  HANDLE h = CreateFileW(path.c_str(), GENERIC_WRITE, FILE_SHARE_READ, nullptr, CREATE_ALWAYS, FILE_ATTRIBUTE_NORMAL,
                         nullptr);
  if (h == INVALID_HANDLE_VALUE) return false;
  bool ok = true;
  const auto* p = static_cast<const uint8_t*>(data);
  while (ok && size) {
    const DWORD chunk = static_cast<DWORD>(std::min<size_t>(size, 1u << 30));
    DWORD wrote = 0;
    ok = WriteFile(h, p, chunk, &wrote, nullptr) && wrote == chunk;
    p += chunk;
    size -= chunk;
  }
  CloseHandle(h);
  return ok;
}

// A float snapshot's raw values as a DDS (DX10 header): an 8-bit picture loses what a dark HDR scene holds.
bool WriteDds(const std::wstring& path, const Snap& s) {
  uint32_t head[32 + 5] = {};
  head[0] = 0x20534444;                         // "DDS "
  head[1] = 124;                                // header size
  head[2] = 0x1 | 0x2 | 0x4 | 0x8 | 0x1000;     // caps, height, width, pitch, pixel format
  head[3] = s.h;
  head[4] = s.w;
  head[5] = s.w * s.bpp;
  head[19] = 32;                                // pixel format size
  head[20] = 0x4;                               // four-cc
  head[21] = 0x30315844;                        // "DX10"
  head[27] = 0x1000;                            // texture
  head[32] = static_cast<uint32_t>(s.fmt);      // DX10: DXGI format
  head[33] = 3;                                 // 2D
  head[35] = 1;                                 // array size
  std::vector<uint8_t> all(sizeof(head) + s.px.size());
  memcpy(all.data(), head, sizeof(head));
  memcpy(all.data() + sizeof(head), s.px.data(), s.px.size());
  return WriteBytes(path, all.data(), all.size());
}

// The strips: strips.bin (their raw rows, one after another) and strips.txt (what each one is and where it starts).
void WriteStrips(const std::wstring& dir, const std::vector<Strip>& strips, UINT screenH) {
  std::string txt = "# strip call resource format width rows bytes-per-pixel offset; rows y =";
  if (!strips.empty())
    for (UINT k = 0; k < strips[0].rows; ++k) txt += Str(" %u", StripRow(k, strips[0].rows, screenH));
  txt += "\r\n";
  size_t total = 0;
  for (const Strip& s : strips) total += s.px.size();
  std::vector<uint8_t> bin;
  bin.reserve(total);
  int n = 0;
  for (const Strip& s : strips) {
    if (s.px.empty()) continue;
    txt += Str("%d %llu R%d %s %u %u %u %zu\r\n", ++n, static_cast<unsigned long long>(s.call), s.res,
               Fmt(s.fmt).c_str(), s.w, s.rows, s.bpp, bin.size());
    bin.insert(bin.end(), s.px.begin(), s.px.end());
  }
  WriteBytes(dir + L"\\strips.bin", bin.data(), bin.size());
  WriteBytes(dir + L"\\strips.txt", txt.data(), txt.size());
}

// The snapshot as a picture, and its line for the text.
std::string Convert(IWICImagingFactory* wic, const std::wstring& dir, Snap& s) {
  if (s.px.empty()) return Str("s%03d %s: not read back", s.n, s.what.c_str());
  const size_t count = static_cast<size_t>(s.w) * s.h;
  double sum[4] = {};
  float lo[4], hi[4];
  for (int i = 0; i < 4; ++i) lo[i] = std::numeric_limits<float>::infinity(), hi[i] = -lo[i];
  unsigned long long nan = 0, inf = 0, finite[4] = {};
  int channels = 4;
  bool isFloat = false;
  float v[4];
  for (size_t i = 0; i < count; ++i) {
    Pixel(s.fmt, s.px.data() + i * s.bpp, v, &channels, &isFloat);
    bool anyNan = false, anyInf = false;
    for (int k = 0; k < 4; ++k) {
      if (std::isnan(v[k])) anyNan = true;
      else if (std::isinf(v[k])) anyInf = true;
      else {
        lo[k] = std::min(lo[k], v[k]);
        hi[k] = std::max(hi[k], v[k]);
        sum[k] += v[k];
        ++finite[k];
      }
    }
    nan += anyNan;
    inf += anyInf && !anyNan;
  }
  const float top = std::max({hi[0], channels > 1 ? hi[1] : 0.0f, channels > 2 ? hi[2] : 0.0f});
  const bool toneMap = isFloat && top > 1.0f;
  std::vector<uint8_t> rgba(count * 4);
  for (size_t i = 0; i < count; ++i) {
    Pixel(s.fmt, s.px.data() + i * s.bpp, v, &channels, &isFloat);
    uint8_t* o = rgba.data() + i * 4;
    o[3] = 255;
    const bool bad = std::isnan(v[0]) || std::isnan(v[1]) || std::isnan(v[2]) || std::isnan(v[3]);
    if (bad) {
      o[0] = 255, o[1] = 0, o[2] = 255;
      continue;
    }
    if (std::isinf(v[0]) || std::isinf(v[1]) || std::isinf(v[2])) {
      o[0] = 255, o[1] = 255, o[2] = 0;
      continue;
    }
    if (channels == 1) v[1] = v[2] = v[0];
    for (int k = 0; k < 3; ++k) {
      float c = v[k];
      if (isFloat) {
        if (toneMap) c = c > 0.0f ? c / (1.0f + c) : 0.0f;
        c = SrgbEncode(c);
      }
      o[k] = ToByte(c);
    }
  }
  const std::wstring png = dir + L"\\" + std::wstring(s.name.begin(), s.name.end());
  const bool ok = WritePng(wic, png, s.w, s.h, rgba);
  bool dds = false;
  if (isFloat) dds = WriteDds(png.substr(0, png.size() - 4) + L".dds", s);
  auto mean = [&](int k) { return finite[k] ? sum[k] / static_cast<double>(finite[k]) : 0.0; };
  auto f = [](float x) { return std::isinf(x) ? 0.0f : x; };
  return Str("s%03d %s: %ux%u %s%s; min (%.4g %.4g %.4g %.4g) max (%.4g %.4g %.4g %.4g) mean (%.4g %.4g %.4g %.4g) "
             "nan %llu inf %llu%s%s",
             s.n, s.what.c_str(), s.w, s.h, Fmt(s.fmt).c_str(), toneMap ? ", tone-mapped (values above 1)" : "",
             f(lo[0]), f(lo[1]), f(lo[2]), f(lo[3]), f(hi[0]), f(hi[1]), f(hi[2]), f(hi[3]), mean(0), mean(1), mean(2),
             mean(3), nan, inf, ok ? "" : " (the PNG could not be written)", dds ? "; raw values in the .dds" : "");
}

DWORD WINAPI Writer(void* arg) {
  Result* r = static_cast<Result*>(arg);
  HRESULT co = CoInitializeEx(nullptr, COINIT_MULTITHREADED);
  IWICImagingFactory* wic = nullptr;
  CoCreateInstance(CLSID_WICImagingFactory, nullptr, CLSCTX_INPROC_SERVER, IID_PPV_ARGS(&wic));
  std::string tail;
  if (!r->strips.empty()) {
    CreateDirectoryW(r->dir.c_str(), nullptr);
    WriteStrips(r->dir, r->strips, r->screenH);
    std::vector<Strip>().swap(r->strips);
  }
  if (!r->snaps.empty()) {
    CreateDirectoryW(r->dir.c_str(), nullptr);
    tail = "\r\nsnapshots (per channel over finite values; NaN pixels painted magenta, infinities yellow):\r\n";
    for (Snap& s : r->snaps) {
      tail += (wic ? Convert(wic, r->dir, s) : Str("s%03d: no imaging (WIC) on this PC", s.n)) + "\r\n";
      std::vector<uint8_t>().swap(s.px);
    }
  }
  r->text += tail;
  HANDLE h = CreateFileW(r->txt.c_str(), GENERIC_WRITE, FILE_SHARE_READ, nullptr, CREATE_ALWAYS, FILE_ATTRIBUTE_NORMAL,
                         nullptr);
  bool ok = false;
  if (h != INVALID_HANDLE_VALUE) {
    DWORD wrote = 0;
    ok = WriteFile(h, r->text.data(), static_cast<DWORD>(r->text.size()), &wrote, nullptr) &&
         wrote == r->text.size();
    CloseHandle(h);
  }
  Log("frame log written: %ls (%zu snapshots)%s", r->txt.c_str(), r->snaps.size(), ok ? "" : " - the text could not be written");
  if (wic) wic->Release();
  if (SUCCEEDED(co)) CoUninitialize();
  delete r;
  // A sound in the game when it is done (not in the build's test, which sets its own log folder).
  if (!GetEnvironmentVariableW(L"EDEXO_HUD_LOG_DIR", nullptr, 0)) MessageBeep(MB_ICONASTERISK);
  InterlockedExchange(&g_state, kIdle);
  return 0;
}

}  // namespace

// ---- the entry points --------------------------------------------------------------------------------------------------
void FrameLogReady() {
  static volatile LONG once = 0;
  if (InterlockedExchange(&once, 1)) return;
  Log("frame log ready: a file named `framelog` beside this log captures the next frames into framelog-<time>.txt; "
      "with a file named `framelog-keys` here, Ctrl+Shift+F11 in the game does too (Ctrl+Alt+F11: also every draw's "
      "target)");
}

void FrameLogShader(void* shader, uint64_t hash) {
  if (!shader) return;
  AcquireSRWLockExclusive(&g_shLock);
  if (!g_shaders) g_shaders = new std::unordered_map<void*, uint64_t>();
  (*g_shaders)[shader] = hash;
  ReleaseSRWLockExclusive(&g_shLock);
}

uint64_t FrameLogShaderHash(void* shader) { return ShaderHash(shader); }

/** The game in front: keys pressed in another program never start a capture. */
static bool GameInFront() {
  HWND w = GetForegroundWindow();
  DWORD pid = 0;
  if (w) GetWindowThreadProcessId(w, &pid);
  return pid == GetCurrentProcessId();
}

void FrameLogKeys() {
  static bool was = false;
  /*
    The keys are the developer's (review 2026-12-18: live for every player, GetAsyncKeyState sees keys pressed in any
    program, and a capture is a render-thread stall and up to 1.5 GB on disk): only with a `framelog-keys` file beside
    the log (FrameLogCheckFile), and only with the game in front.
  */
  if (!g_keysOn) {
    was = false;
    return;
  }
  if (GetAsyncKeyState(VK_F11) >= 0) {
    was = false;
    return;
  }
  const bool ctrl = GetAsyncKeyState(VK_CONTROL) < 0, shift = GetAsyncKeyState(VK_SHIFT) < 0,
             alt = GetAsyncKeyState(VK_MENU) < 0;
  const bool now = ctrl && (shift || alt);
  if (now && !was && GameInFront()) {
    Options o;
    o.every = alt && !shift;
    Arm(o, o.every ? "Ctrl+Alt+F11" : "Ctrl+Shift+F11");
  }
  was = now;
}

void FrameLogCheckFile(const std::wstring& dir) {
  g_keysOn = GetFileAttributesW((dir + L"\\framelog-keys").c_str()) != INVALID_FILE_ATTRIBUTES;
  const std::wstring path = dir + L"\\framelog";
  if (GetFileAttributesW(path.c_str()) == INVALID_FILE_ATTRIBUTES) return;
  Options o;
  HANDLE h = CreateFileW(path.c_str(), GENERIC_READ, FILE_SHARE_READ | FILE_SHARE_DELETE, nullptr, OPEN_EXISTING, 0,
                         nullptr);
  if (h != INVALID_HANDLE_VALUE) {
    char buf[1024] = {};
    DWORD got = 0;
    ReadFile(h, buf, sizeof(buf) - 1, &got, nullptr);
    CloseHandle(h);
    std::string text(buf, got);
    size_t at = 0;
    while (at < text.size()) {
      size_t end = text.find('\n', at);
      if (end == std::string::npos) end = text.size();
      const std::string line = text.substr(at, end - at);
      at = end + 1;
      char key[32] = {};
      int value = 0;
      if (sscanf_s(line.c_str(), " %31[a-z_] = %d", key, static_cast<unsigned>(sizeof(key)), &value) != 2) continue;
      const std::string k = key;
      if (k == "frames") o.frames = std::clamp(value, 1, 10);
      else if (k == "every") o.every = value != 0;
      else if (k == "max_snaps") o.maxSnaps = std::clamp(value, 1, 1000);
      else if (k == "max_mb") o.maxMb = std::clamp(value, 16, 8192);
      else if (k == "rows") o.rows = std::clamp(value, 0, 256);
    }
  }
  DeleteFileW(path.c_str());
  Arm(o, "the framelog file");
}

void FrameLogBeforeDraw(ID3D11DeviceContext* c, const char* kind, const UINT* args, int n, bool compute,
                        ID3D11Buffer* indirect) {
  __try {
    BeforeDraw(c, kind, args, n, compute, indirect);
  } __except (EXCEPTION_EXECUTE_HANDLER) {
    Fault("a draw");
  }
}

void FrameLogAfterDraw(ID3D11DeviceContext* c) {
  __try {
    AfterDraw(c);
  } __except (EXCEPTION_EXECUTE_HANDLER) {
    Fault("after a draw");
  }
}

void FrameLogClearRtv(ID3D11DeviceContext*, ID3D11RenderTargetView* v, const float colour[4]) {
  __try {
    ClearRtvImpl(v, colour);
  } __except (EXCEPTION_EXECUTE_HANDLER) {
    Fault("ClearRenderTargetView");
  }
}

void FrameLogClearDsv(ID3D11DeviceContext*, ID3D11DepthStencilView* v, UINT flags, float depth, UINT stencil) {
  __try {
    ClearDsvImpl(v, flags, depth, stencil);
  } __except (EXCEPTION_EXECUTE_HANDLER) {
    Fault("ClearDepthStencilView");
  }
}

void FrameLogClearUav(ID3D11DeviceContext*, ID3D11UnorderedAccessView* v, bool isFloat) {
  __try {
    ClearUavImpl(v, isFloat);
  } __except (EXCEPTION_EXECUTE_HANDLER) {
    Fault("ClearUnorderedAccessView");
  }
}

void FrameLogCopy(ID3D11DeviceContext*, const char* kind, ID3D11Resource* dst, UINT dstSub, UINT x, UINT y, UINT z,
                  ID3D11Resource* src, UINT srcSub, const D3D11_BOX* box, DXGI_FORMAT fmt) {
  __try {
    CopyImpl(kind, dst, dstSub, x, y, z, src, srcSub, box, fmt);
  } __except (EXCEPTION_EXECUTE_HANDLER) {
    Fault(kind);
  }
}

void FrameLogUpdate(ID3D11DeviceContext*, ID3D11Resource* dst, UINT sub, const D3D11_BOX* box) {
  __try {
    UpdateImpl(dst, sub, box);
  } __except (EXCEPTION_EXECUTE_HANDLER) {
    Fault("UpdateSubresource");
  }
}

void FrameLogGenerateMips(ID3D11DeviceContext*, ID3D11ShaderResourceView* v) {
  __try {
    GenerateMipsImpl(v);
  } __except (EXCEPTION_EXECUTE_HANDLER) {
    Fault("GenerateMips");
  }
}

void FrameLogExecute(ID3D11DeviceContext*) {
  __try {
    ExecuteImpl();
  } __except (EXCEPTION_EXECUTE_HANDLER) {
    Fault("ExecuteCommandList");
  }
}

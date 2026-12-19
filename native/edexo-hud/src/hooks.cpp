// edexo_hud.dll P1: watch the game's device and log the cockpit panels it draws (HUD float, owner test only;
// docs/spec-hud-float-14122026.md §12.1, §13). Nothing is drawn or changed: every call goes on to the original.
//
// How the cockpit panels are found (the method of the MIT projects arturbac/edworld and the EDVR unofficial patch,
// written here from their description, not copied):
// - Device::CreateVertexShader: each vertex shader gets a fingerprint, FNV-1a 64 over its bytecode with EDWorld's basis
//   (one digit short of the published one, on purpose), so the panel shaders they list are recognised by name.
// - A shader not on the list is watched for its first 64 draws: if the pixel shader's t2 (or t1) holds a texture with
//   the shape of a known cockpit panel surface, it is taken as a panel shader too (EDHM replaces some shaders, which
//   changes their fingerprint, and a game update can change them all).
// - Each panel draw on the game's immediate context is counted; a gap of more than 2.5 ms between panel draws starts a
//   new frame. Every 10 s the log gets what was seen, and one panel's vertex constants cb0 rows 4..7 (the rows that place
//   it on the screen), copied to a staging buffer and read later without waiting (no stall).
#include <windows.h>
#include <d3d11.h>

#include <cstdint>
#include <map>
#include <tuple>
#include <unordered_map>
#include <vector>

#include "hooks.h"
#include "log.h"
#include "framelog.h"
#include "gggdetect.h"
#include "texfix.h"
#include "geometry.h"
#include "overlay.h"

namespace {

// ---- the panel shaders EDWorld lists (src/shader_ids.h), by their fingerprint ----------------------------------------
constexpr uint64_t kKnownPanelVs[] = {
    0x81216C77F90DEDD6ull,  // the cockpit holo panel family
    0x1989E6D3B405FDE0ull,  // the same with the game's "GUI effects" off
    0x925ACEDA0153AA5Bull,  // near a war settlement
};

// The shapes of the cockpit panel surfaces (width / height; EDWorld: 3072x660, 2200x1800, 1024x1534 scaled to the
// resolution, 2048x1280).
constexpr double kPanelAspects[] = {3072.0 / 660.0, 2200.0 / 1800.0, 1024.0 / 1534.0, 2048.0 / 1280.0};
constexpr UINT kMinSurfaceWidth = 256;
constexpr UINT kProbeDraws = 64;
constexpr double kFrameGapUs = 2500.0;
constexpr ULONGLONG kSummaryMs = 10000;
constexpr LONG kMaxFaults = 8;

uint64_t Fingerprint(const void* data, SIZE_T size) {
  uint64_t h = 1469598103934665603ull;  // EDWorld's basis, kept as theirs so their fingerprints match
  const auto* p = static_cast<const unsigned char*>(data);
  for (SIZE_T i = 0; i < size; ++i) {
    h ^= p[i];
    h *= 1099511628211ull;
  }
  return h;
}

bool IsKnownPanel(uint64_t h) {
  for (uint64_t k : kKnownPanelVs)
    if (k == h) return true;
  return false;
}

struct VsInfo {
  uint64_t hash = 0;
  bool known = false;
  bool adopted = false;
  UINT probes = 0;
};

// ---- state (the game draws on one thread; shaders may be created on others) -------------------------------------------
SRWLOCK g_vsLock = SRWLOCK_INIT;
// Every vertex shader's bytecode by fingerprint, for a dump (geometry.cpp saves the panel's; ~100 shaders, small).
std::unordered_map<uint64_t, std::vector<uint8_t>>* g_vsCode = nullptr;
std::unordered_map<ID3D11VertexShader*, VsInfo>* g_vs = nullptr;  // never freed: lives as long as the game
ID3D11Device* g_dev = nullptr;
ID3D11DeviceContext* g_ctx = nullptr;
VsInfo* g_cur = nullptr;  // the vertex shader bound on the game's context
volatile LONG g_faults = 0;
volatile bool g_off = false;
LONG g_vsCreated = 0;
LONG g_vsKnownCreated = 0;
int g_adoptedLogged = 0;

// Per summary window.
struct Combo {
  uint64_t hash;
  UINT slot, w, h, fmt;
  bool operator<(const Combo& o) const { return std::tie(hash, slot, w, h, fmt) < std::tie(o.hash, o.slot, o.w, o.h, o.fmt); }
};
struct ComboStats {
  uint64_t draws = 0;
  UINT lastIndexCount = 0, lastInstances = 0;
  bool adopted = false;
};
std::map<Combo, ComboStats>* g_combos = nullptr;
uint64_t g_draws = 0, g_panelDraws = 0, g_panelFrames = 0;
DrawArgs g_args;  // the draw being looked at (the hooks set it; geometry.cpp logs it)
uint64_t g_drawsTotal = 0;  // since the device, never reset (the test harness reads it)
double g_lastPanelUs = -1e18;
ULONGLONG g_lastSummary = 0;
LARGE_INTEGER g_qpf{};

// The cb0 sample.
ID3D11Buffer* g_staging = nullptr;
UINT g_stagingBytes = 0;
bool g_samplePending = false, g_sampleWanted = true;
Combo g_sampleOf{};
int g_sampleTries = 0;

double NowUs() {
  LARGE_INTEGER t;
  QueryPerformanceCounter(&t);
  return static_cast<double>(t.QuadPart) * 1e6 / static_cast<double>(g_qpf.QuadPart);
}

void Fault(const char* where) {
  LONG n = InterlockedIncrement(&g_faults);
  Log("FAULT in %s (%ld of %ld)", where, n, kMaxFaults);
  if (n >= kMaxFaults) {
    g_off = true;
    Log("too many faults: watching stops for this session (the game goes on untouched)");
  }
}

// ---- originals --------------------------------------------------------------------------------------------------------
using CreateIL_t = HRESULT(STDMETHODCALLTYPE*)(ID3D11Device*, const D3D11_INPUT_ELEMENT_DESC*, UINT, const void*,
                                               SIZE_T, ID3D11InputLayout**);
using CreateVS_t = HRESULT(STDMETHODCALLTYPE*)(ID3D11Device*, const void*, SIZE_T, ID3D11ClassLinkage*,
                                               ID3D11VertexShader**);
using VSSetShader_t = void(STDMETHODCALLTYPE*)(ID3D11DeviceContext*, ID3D11VertexShader*,
                                               ID3D11ClassInstance* const*, UINT);
using DrawIndexed_t = void(STDMETHODCALLTYPE*)(ID3D11DeviceContext*, UINT, UINT, INT);
using Draw_t = void(STDMETHODCALLTYPE*)(ID3D11DeviceContext*, UINT, UINT);
using DrawIndexedInstanced_t = void(STDMETHODCALLTYPE*)(ID3D11DeviceContext*, UINT, UINT, UINT, INT, UINT);
using DrawInstanced_t = void(STDMETHODCALLTYPE*)(ID3D11DeviceContext*, UINT, UINT, UINT, UINT);
// The frame log's (framelog.h): the other shader kinds, indirect draws, dispatches, clears and copies.
using CreateTex2D_t = HRESULT(STDMETHODCALLTYPE*)(ID3D11Device*, const D3D11_TEXTURE2D_DESC*,
                                                  const D3D11_SUBRESOURCE_DATA*, ID3D11Texture2D**);
using CreatePS_t = HRESULT(STDMETHODCALLTYPE*)(ID3D11Device*, const void*, SIZE_T, ID3D11ClassLinkage*,
                                               ID3D11PixelShader**);
using CreateCS_t = HRESULT(STDMETHODCALLTYPE*)(ID3D11Device*, const void*, SIZE_T, ID3D11ClassLinkage*,
                                               ID3D11ComputeShader**);
using PSSetShader_t = void(STDMETHODCALLTYPE*)(ID3D11DeviceContext*, ID3D11PixelShader*,
                                               ID3D11ClassInstance* const*, UINT);
using DrawIndirect_t = void(STDMETHODCALLTYPE*)(ID3D11DeviceContext*, ID3D11Buffer*, UINT);
using Dispatch_t = void(STDMETHODCALLTYPE*)(ID3D11DeviceContext*, UINT, UINT, UINT);
using CopyRegion_t = void(STDMETHODCALLTYPE*)(ID3D11DeviceContext*, ID3D11Resource*, UINT, UINT, UINT, UINT,
                                              ID3D11Resource*, UINT, const D3D11_BOX*);
using CopyResource_t = void(STDMETHODCALLTYPE*)(ID3D11DeviceContext*, ID3D11Resource*, ID3D11Resource*);
using Update_t = void(STDMETHODCALLTYPE*)(ID3D11DeviceContext*, ID3D11Resource*, UINT, const D3D11_BOX*, const void*,
                                          UINT, UINT);
using ClearRtv_t = void(STDMETHODCALLTYPE*)(ID3D11DeviceContext*, ID3D11RenderTargetView*, const FLOAT[4]);
using ClearUavUint_t = void(STDMETHODCALLTYPE*)(ID3D11DeviceContext*, ID3D11UnorderedAccessView*, const UINT[4]);
using ClearUavFloat_t = void(STDMETHODCALLTYPE*)(ID3D11DeviceContext*, ID3D11UnorderedAccessView*, const FLOAT[4]);
using ClearDsv_t = void(STDMETHODCALLTYPE*)(ID3D11DeviceContext*, ID3D11DepthStencilView*, UINT, FLOAT, UINT8);
using GenerateMips_t = void(STDMETHODCALLTYPE*)(ID3D11DeviceContext*, ID3D11ShaderResourceView*);
using Resolve_t = void(STDMETHODCALLTYPE*)(ID3D11DeviceContext*, ID3D11Resource*, UINT, ID3D11Resource*, UINT,
                                           DXGI_FORMAT);
using Execute_t = void(STDMETHODCALLTYPE*)(ID3D11DeviceContext*, ID3D11CommandList*, BOOL);

// Vtable slots (d3d11.h order: IUnknown 0-2, ID3D11DeviceChild 3-6 for the context).
constexpr int kSlotCreateTexture2D = 5;
constexpr int kSlotCreateInputLayout = 11;
constexpr int kSlotCreateVertexShader = 12;
constexpr int kSlotCreatePixelShader = 15;
constexpr int kSlotCreateComputeShader = 18;
constexpr int kSlotPSSetShader = 9;
constexpr int kSlotVSSetShader = 11;
constexpr int kSlotDrawIndexed = 12;
constexpr int kSlotDraw = 13;
constexpr int kSlotDrawIndexedInstanced = 20;
constexpr int kSlotDrawInstanced = 21;
constexpr int kSlotDrawIndexedInstancedIndirect = 39;
constexpr int kSlotDrawInstancedIndirect = 40;
constexpr int kSlotDispatch = 41;
constexpr int kSlotDispatchIndirect = 42;
constexpr int kSlotCopySubresourceRegion = 46;
constexpr int kSlotCopyResource = 47;
constexpr int kSlotUpdateSubresource = 48;
constexpr int kSlotClearRenderTargetView = 50;
constexpr int kSlotClearUavUint = 51;
constexpr int kSlotClearUavFloat = 52;
constexpr int kSlotClearDepthStencilView = 53;
constexpr int kSlotGenerateMips = 54;
constexpr int kSlotResolveSubresource = 57;
constexpr int kSlotExecuteCommandList = 58;

/*
  A live copy of an object's vtable (EDVR's "LiveCopy", as EDWorld describes it). Windows' d3d11 rewrites the draw
  entries of its own context table after the first frame (seen in the self-test: after 72 draws Draw and DrawIndexed
  were no longer ours, VSSetShader still was), so a slot patched in place is lost. Instead the object gets its own
  table: every entry is a stub that jumps through Windows' table at call time (so its rewrites still apply), and only
  our slots point at our functions, which also call Windows' current entry. Entry -1 is Windows' own entry -1 (MSVC's
  RTTI locator: typeid / dynamic_cast through the object still work, review 2026-12-18); entry -2 holds Windows' table.
*/
constexpr int kDeviceSlots = 80;    // ID3D11Device5 has 64 methods; the rest are never called
constexpr int kContextSlots = 160;  // ID3D11DeviceContext4 has 156
constexpr int kStubBytes = 16;

// Windows' current function for `slot` of an object whose table is one of our live copies.
template <typename T>
T Orig(void* object, int slot) {
  void** copy = *static_cast<void***>(object);
  void** original = static_cast<void**>(copy[-2]);
  return reinterpret_cast<T>(original[slot]);
}

// How many of `want` entries from `table` on can be read (the rest of its memory region).
int Readable(void** table, int want) {
  MEMORY_BASIC_INFORMATION mbi{};
  if (!VirtualQuery(table, &mbi, sizeof(mbi)) || mbi.State != MEM_COMMIT) return 0;
  const auto end = static_cast<unsigned char*>(mbi.BaseAddress) + mbi.RegionSize;
  const auto avail = static_cast<int>((end - reinterpret_cast<unsigned char*>(table)) / static_cast<ptrdiff_t>(sizeof(void*)));
  return avail < want ? avail : want;
}

struct Hook {
  int slot;
  void* fn;
};

// Give `object` a live copy of its table with `hooks` in it. Returns the copy, or null (the object is left as it was).
void** LiveCopy(void* object, int slots, const Hook* hooks, int hookCount, const char* what) {
  void** original = *static_cast<void***>(object);
  const int n = Readable(original, slots);
  int needed = 0;
  for (int i = 0; i < hookCount; ++i)
    if (hooks[i].slot >= needed) needed = hooks[i].slot + 1;
  if (n < needed) {
    Log("ERROR: %s table not readable (%d entries)", what, n);
    return nullptr;
  }
  auto* stubs = static_cast<unsigned char*>(VirtualAlloc(nullptr, static_cast<SIZE_T>(n) * kStubBytes,
                                                          MEM_COMMIT | MEM_RESERVE, PAGE_READWRITE));
  auto** block = static_cast<void**>(VirtualAlloc(nullptr, static_cast<SIZE_T>(n + 2) * sizeof(void*),
                                                  MEM_COMMIT | MEM_RESERVE, PAGE_READWRITE));
  if (!stubs || !block) {
    Log("ERROR: no memory for the %s table copy", what);
    if (stubs) VirtualFree(stubs, 0, MEM_RELEASE);
    if (block) VirtualFree(block, 0, MEM_RELEASE);
    return nullptr;
  }
  for (int i = 0; i < n; ++i) {
    unsigned char* p = stubs + static_cast<ptrdiff_t>(i) * kStubBytes;
    const auto addr = reinterpret_cast<unsigned long long>(&original[i]);
    p[0] = 0x48;  // mov rax, [addr]
    p[1] = 0xA1;
    memcpy(p + 2, &addr, 8);
    p[10] = 0xFF;  // jmp rax
    p[11] = 0xE0;
    p[12] = p[13] = p[14] = p[15] = 0xCC;
  }
  DWORD old = 0;
  VirtualProtect(stubs, static_cast<SIZE_T>(n) * kStubBytes, PAGE_EXECUTE_READ, &old);
  FlushInstructionCache(GetCurrentProcess(), stubs, static_cast<SIZE_T>(n) * kStubBytes);
  block[0] = original;
  block[1] = Readable(original - 1, 1) == 1 ? original[-1] : nullptr;
  void** copy = block + 2;
  for (int i = 0; i < n; ++i) copy[i] = stubs + static_cast<ptrdiff_t>(i) * kStubBytes;
  for (int i = 0; i < hookCount; ++i) copy[hooks[i].slot] = hooks[i].fn;
  InterlockedExchangePointer(reinterpret_cast<PVOID*>(object), copy);
  HMODULE owner = nullptr;
  wchar_t path[MAX_PATH] = L"?";
  if (GetModuleHandleExW(GET_MODULE_HANDLE_EX_FLAG_FROM_ADDRESS | GET_MODULE_HANDLE_EX_FLAG_UNCHANGED_REFCOUNT,
                         static_cast<LPCWSTR>(original[hooks[0].slot]), &owner))
    GetModuleFileNameW(owner, path, MAX_PATH);
  Log("hooked %s: live table copy of %d entries, %d ours (its functions in %ls)", what, n, hookCount, path);
  return copy;
}

// ---- the work, outside the fault guard's functions (they hold no C++ objects) -------------------------------------------
void RecordVs(ID3D11Device* dev, const void* code, SIZE_T size, ID3D11VertexShader* vs) {
  if (dev != g_dev || !vs || !code) return;
  VsInfo info;
  info.hash = Fingerprint(code, size);
  info.known = IsKnownPanel(info.hash);
  AcquireSRWLockExclusive(&g_vsLock);
  (*g_vs)[vs] = info;
  // The bytecode only of the known panel shaders (the geometry dump saves it): every shader's, for the whole session,
  // was memory for nothing (review 2026-12-18).
  if (info.known) {
    if (!g_vsCode) g_vsCode = new std::unordered_map<uint64_t, std::vector<uint8_t>>();
    auto& kept = (*g_vsCode)[info.hash];
    if (kept.empty()) kept.assign(static_cast<const uint8_t*>(code), static_cast<const uint8_t*>(code) + size);
  }
  ReleaseSRWLockExclusive(&g_vsLock);
  FrameLogShader(vs, info.hash);
  InterlockedIncrement(&g_vsCreated);
  if (info.known) {
    InterlockedIncrement(&g_vsKnownCreated);
    Log("panel vertex shader created: %016llX (%zu bytes)", info.hash, static_cast<size_t>(size));
  }
}

void SetVs(ID3D11DeviceContext* ctx, ID3D11VertexShader* vs) {
  if (ctx != g_ctx) return;
  VsInfo* found = nullptr;
  if (vs) {
    AcquireSRWLockShared(&g_vsLock);
    auto it = g_vs->find(vs);
    if (it != g_vs->end()) found = &it->second;
    ReleaseSRWLockShared(&g_vsLock);
  }
  g_cur = found;
}

// The pixel shader's t1/t2 texture, if it has the shape of a cockpit panel surface: its slot, size and format.
bool PanelSurface(ID3D11DeviceContext* ctx, UINT* slot, UINT* w, UINT* h, UINT* fmt,
                  ID3D11Texture2D** surface = nullptr) {
  ID3D11ShaderResourceView* srv[2] = {};
  ctx->PSGetShaderResources(1, 2, srv);
  bool ok = false;
  for (int i = 1; i >= 0 && !ok; --i) {  // t2 first, then t1
    if (!srv[i]) continue;
    ID3D11Resource* res = nullptr;
    srv[i]->GetResource(&res);
    if (!res) continue;
    ID3D11Texture2D* tex = nullptr;
    if (SUCCEEDED(res->QueryInterface(__uuidof(ID3D11Texture2D), reinterpret_cast<void**>(&tex))) && tex) {
      D3D11_TEXTURE2D_DESC d;
      tex->GetDesc(&d);
      if (d.Width >= kMinSurfaceWidth && d.Height > 0) {
        const double a = static_cast<double>(d.Width) / static_cast<double>(d.Height);
        for (double k : kPanelAspects)
          if (a > k * 0.98 && a < k * 1.02) {
            ok = true;
            *slot = static_cast<UINT>(i + 1);
            *w = d.Width;
            *h = d.Height;
            *fmt = static_cast<UINT>(d.Format);
            if (surface) {
              tex->AddRef();
              *surface = tex;
            }
            break;
          }
      }
      tex->Release();
    }
    res->Release();
  }
  for (auto* s : srv)
    if (s) s->Release();
  return ok;
}

void TrySample(ID3D11DeviceContext* ctx);

void Summary() {
  const ULONGLONG now = GetTickCount64();
  if (now - g_lastSummary < kSummaryMs) return;
  const double secs = static_cast<double>(now - g_lastSummary) / 1000.0;
  g_lastSummary = now;
  UINT adopted = 0;
  AcquireSRWLockShared(&g_vsLock);
  for (auto& kv : *g_vs)
    if (kv.second.adopted) ++adopted;
  ReleaseSRWLockShared(&g_vsLock);
  Log("summary %.1fs: draws %llu, panel draws %llu in %llu panel frames (%.2f a frame); vertex shaders %ld, %ld on "
      "the list, %u taken by surface",
      secs, g_draws, g_panelDraws, g_panelFrames,
      g_panelFrames ? static_cast<double>(g_panelDraws) / static_cast<double>(g_panelFrames) : 0.0, g_vsCreated,
      g_vsKnownCreated, adopted);
  int shown = 0;
  for (auto& [c, s] : *g_combos) {
    if (++shown > 16) break;
    Log("  panel %016llX%s t%u %ux%u fmt %u: %llu draws (last: %u indices, %u instances)", c.hash,
        s.adopted ? " (by surface)" : "", c.slot, c.w, c.h, c.fmt, s.draws, s.lastIndexCount, s.lastInstances);
  }
  if (g_draws && !g_panelDraws) Log("  no cockpit panel drawn (a menu, the galaxy map, on foot, or not found yet)");
  OverlayLogStats();
  TexFixLogStats();
  g_combos->clear();
  g_draws = g_panelDraws = g_panelFrames = 0;
  g_sampleWanted = true;
}

bool PanelDraw(ID3D11DeviceContext* ctx, UINT indexCount, UINT instances) {
  UINT slot = 0, w = 0, h = 0, fmt = 0;
  ID3D11Texture2D* surface = nullptr;
  PanelSurface(ctx, &slot, &w, &h, &fmt, &surface);
  const double now = NowUs();
  if (now - g_lastPanelUs > kFrameGapUs) ++g_panelFrames;
  g_lastPanelUs = now;
  ++g_panelDraws;
  Combo c{g_cur->hash, slot, w, h, fmt};
  ComboStats& s = (*g_combos)[c];
  ++s.draws;
  s.lastIndexCount = indexCount;
  s.lastInstances = instances;
  s.adopted = g_cur->adopted;
  // One sample of the vertex constants a window, from the HUD surface (2200x1800 shape) when there is one.
  if (g_sampleWanted && !g_samplePending && w && (static_cast<double>(w) / static_cast<double>(h) > 1.2 &&
                                                  static_cast<double>(w) / static_cast<double>(h) < 1.25)) {
    ID3D11Buffer* cb = nullptr;
    ctx->VSGetConstantBuffers(0, 1, &cb);
    if (cb) {
      D3D11_BUFFER_DESC d;
      cb->GetDesc(&d);
      if (d.ByteWidth >= 128) {
        if (!g_staging || g_stagingBytes != d.ByteWidth) {
          if (g_staging) g_staging->Release();
          g_staging = nullptr;
          D3D11_BUFFER_DESC sd{};
          sd.ByteWidth = d.ByteWidth;
          sd.Usage = D3D11_USAGE_STAGING;
          sd.CPUAccessFlags = D3D11_CPU_ACCESS_READ;
          if (SUCCEEDED(g_dev->CreateBuffer(&sd, nullptr, &g_staging))) g_stagingBytes = d.ByteWidth;
        }
        if (g_staging) {
          ctx->CopyResource(g_staging, cb);
          g_samplePending = true;
          g_sampleWanted = false;
          g_sampleOf = c;
          g_sampleTries = 0;
        }
      }
      cb->Release();
    }
  }
  bool swapped = false;
  if (surface) {
    GeomOnPanelDraw(g_dev, ctx, g_args, w, h, slot, g_cur->hash);  // only while a dump round is open
    swapped = OverlayBeforePanelDraw(g_dev, ctx, surface, slot, g_args);  // before the game's own draw of this panel
    surface->Release();
  }
  return swapped;
}

void TrySample(ID3D11DeviceContext* ctx) {
  if (!g_samplePending || !g_staging) return;
  D3D11_MAPPED_SUBRESOURCE m{};
  HRESULT hr = ctx->Map(g_staging, 0, D3D11_MAP_READ, D3D11_MAP_FLAG_DO_NOT_WAIT, &m);
  if (hr == DXGI_ERROR_WAS_STILL_DRAWING) {
    if (++g_sampleTries > 5000) g_samplePending = false;
    return;
  }
  g_samplePending = false;
  if (FAILED(hr) || !m.pData) {
    Log("  cb0 sample: map failed (0x%08lX)", static_cast<unsigned long>(hr));
    return;
  }
  const float* f = static_cast<const float*>(m.pData) + 16;  // rows 4..7
  Log("  cb0 rows 4..7 of %016llX %ux%u: (%.4f %.4f %.4f %.4f) (%.4f %.4f %.4f %.4f) (%.4f %.4f %.4f %.4f) "
      "(%.4f %.4f %.4f %.4f)",
      g_sampleOf.hash, g_sampleOf.w, g_sampleOf.h, f[0], f[1], f[2], f[3], f[4], f[5], f[6], f[7], f[8], f[9], f[10],
      f[11], f[12], f[13], f[14], f[15]);
  ctx->Unmap(g_staging, 0);
}

bool OnDraw(ID3D11DeviceContext* ctx, UINT indexCount, UINT instances) {
  if (ctx != g_ctx || g_off) return false;
  ++g_draws;
  ++g_drawsTotal;
  if ((g_draws & 63) == 0) TrySample(ctx);  // a waiting sample is asked for every 64 draws, never waited on
  if ((g_draws & 255) == 0) FrameLogKeys();
  GGG_ONLY(if (g_gggPending > 0 && (g_draws & 127) == 0) GggPoll(ctx);)  // owner build: palettes read back
  Summary();
  VsInfo* vi = g_cur;
  if (!vi) return false;
  if (vi->known || vi->adopted) return PanelDraw(ctx, indexCount, instances);
  if (vi->probes < kProbeDraws) {
    ++vi->probes;
    UINT slot = 0, w = 0, h = 0, fmt = 0;
    if (PanelSurface(ctx, &slot, &w, &h, &fmt)) {
      vi->adopted = true;
      if (++g_adoptedLogged <= 50)
        Log("panel vertex shader taken by its surface: %016llX (t%u %ux%u fmt %u)", vi->hash, slot, w, h, fmt);
      return PanelDraw(ctx, indexCount, instances);
    }
  }
  return false;
}

// ---- the hooks: the fault guard, then the original ---------------------------------------------------------------------
void GuardRecordVs(ID3D11Device* dev, const void* code, SIZE_T size, ID3D11VertexShader* vs) {
  __try {
    RecordVs(dev, code, size, vs);
  } __except (EXCEPTION_EXECUTE_HANDLER) {
    Fault("CreateVertexShader");
  }
}

void GuardSetVs(ID3D11DeviceContext* ctx, ID3D11VertexShader* vs) {
  __try {
    SetVs(ctx, vs);
  } __except (EXCEPTION_EXECUTE_HANDLER) {
    Fault("VSSetShader");
  }
}

bool GuardDraw(ID3D11DeviceContext* ctx, UINT indexCount, UINT instances) {
  __try {
    return OnDraw(ctx, indexCount, instances);
  } __except (EXCEPTION_EXECUTE_HANDLER) {
    g_overlayBusy = false;  // else every hook stays off for the session (review 2026-12-18)
    Fault("draw");
    return false;
  }
}

void GuardAfterDraw(ID3D11DeviceContext* ctx) {
  __try {
    OverlayAfterPanelDraw(ctx);
  } __except (EXCEPTION_EXECUTE_HANDLER) {
    g_overlayBusy = false;
    Fault("after draw");
  }
}

void GuardRecordLayout(ID3D11InputLayout* il, const D3D11_INPUT_ELEMENT_DESC* e, UINT n) {
  __try {
    GeomRecordLayout(il, e, n);
  } __except (EXCEPTION_EXECUTE_HANDLER) {
    Fault("CreateInputLayout");
  }
}

HRESULT STDMETHODCALLTYPE H_CreateIL(ID3D11Device* dev, const D3D11_INPUT_ELEMENT_DESC* e, UINT n, const void* code,
                                     SIZE_T size, ID3D11InputLayout** out) {
  HRESULT hr = Orig<CreateIL_t>(dev, kSlotCreateInputLayout)(dev, e, n, code, size, out);
  if (SUCCEEDED(hr) && out && *out && !g_off && !g_overlayBusy) GuardRecordLayout(*out, e, n);
  return hr;
}

HRESULT STDMETHODCALLTYPE H_CreateVS(ID3D11Device* dev, const void* code, SIZE_T size, ID3D11ClassLinkage* link,
                                     ID3D11VertexShader** out) {
  HRESULT hr = Orig<CreateVS_t>(dev, kSlotCreateVertexShader)(dev, code, size, link, out);
  if (SUCCEEDED(hr) && out && !g_off && !g_overlayBusy) GuardRecordVs(dev, code, size, *out);
  return hr;
}

void STDMETHODCALLTYPE H_VSSetShader(ID3D11DeviceContext* ctx, ID3D11VertexShader* vs,
                                     ID3D11ClassInstance* const* inst, UINT n) {
  if (!g_off && !g_overlayBusy) GuardSetVs(ctx, vs);
  Orig<VSSetShader_t>(ctx, kSlotVSSetShader)(ctx, vs, inst, n);
}

// The frame log sees a call only while a capture is asked for or running, and never the overlay's or its own.
inline bool Fl(ID3D11DeviceContext* ctx) { return g_flOn && !g_flSelf && !g_overlayBusy && !g_off && ctx == g_ctx; }
// The texture fix (texfix.h) at a draw of one of its pixel shaders: 1 samplers swapped, 2 the draw skipped (mode hide).
// The game wrote a resource on its own context (the texture fix makes a clean copy of it again).
inline bool Tw(ID3D11DeviceContext* ctx) { return !g_overlayBusy && !g_off && ctx == g_ctx; }

inline int Tf(ID3D11DeviceContext* ctx) {
  return g_tfActive && !g_overlayBusy && !g_flSelf && !g_off && ctx == g_ctx ? TexFixBefore(ctx) : 0;
}

void STDMETHODCALLTYPE H_PSSetShader(ID3D11DeviceContext* ctx, ID3D11PixelShader* ps, ID3D11ClassInstance* const* inst,
                                     UINT n) {
  if (ctx == g_ctx && !g_off) TexFixPixelShader(ps ? FrameLogShaderHash(ps) : 0);
  Orig<PSSetShader_t>(ctx, kSlotPSSetShader)(ctx, ps, inst, n);
}

void STDMETHODCALLTYPE H_DrawIndexed(ID3D11DeviceContext* ctx, UINT count, UINT start, INT base) {
  const int tf = Tf(ctx);
  if (tf == 2) return;  // texture fix, mode hide (a test)
  g_args = {"DrawIndexed", count, 1, start, 0, base, true};
  const bool fl = Fl(ctx);
  if (fl) {
    const UINT a[] = {count, start, static_cast<UINT>(base)};
    FrameLogBeforeDraw(ctx, "DrawIndexed", a, 3, false, nullptr);
  }
  const bool swapped = !g_off && !g_overlayBusy && GuardDraw(ctx, count, 1);
  Orig<DrawIndexed_t>(ctx, kSlotDrawIndexed)(ctx, count, start, base);
  if (swapped) GuardAfterDraw(ctx);
  if (fl) FrameLogAfterDraw(ctx);
  if (tf == 1) TexFixAfter(ctx);
}

void STDMETHODCALLTYPE H_Draw(ID3D11DeviceContext* ctx, UINT count, UINT start) {
  const int tf = Tf(ctx);
  if (tf == 2) return;  // texture fix, mode hide (a test)
  g_args = {"Draw", count, 1, start, 0, 0, false};
  const bool fl = Fl(ctx);
  if (fl) {
    const UINT a[] = {count, start};
    FrameLogBeforeDraw(ctx, "Draw", a, 2, false, nullptr);
  }
  const bool swapped = !g_off && !g_overlayBusy && GuardDraw(ctx, count, 1);
  Orig<Draw_t>(ctx, kSlotDraw)(ctx, count, start);
  if (swapped) GuardAfterDraw(ctx);
  if (fl) FrameLogAfterDraw(ctx);
  if (tf == 1) TexFixAfter(ctx);
}

void STDMETHODCALLTYPE H_DrawIndexedInstanced(ID3D11DeviceContext* ctx, UINT count, UINT instances, UINT start,
                                              INT base, UINT startInstance) {
  const int tf = Tf(ctx);
  if (tf == 2) return;  // texture fix, mode hide (a test)
  g_args = {"DrawIndexedInstanced", count, instances, start, startInstance, base, true};
  const bool fl = Fl(ctx);
  if (fl) {
    const UINT a[] = {count, instances, start, static_cast<UINT>(base), startInstance};
    FrameLogBeforeDraw(ctx, "DrawIndexedInstanced", a, 5, false, nullptr);
  }
  const bool swapped = !g_off && !g_overlayBusy && GuardDraw(ctx, count, instances);
  Orig<DrawIndexedInstanced_t>(ctx, kSlotDrawIndexedInstanced)(ctx, count, instances, start, base, startInstance);
  if (swapped) GuardAfterDraw(ctx);
  if (fl) FrameLogAfterDraw(ctx);
  if (tf == 1) TexFixAfter(ctx);
}

void STDMETHODCALLTYPE H_DrawInstanced(ID3D11DeviceContext* ctx, UINT count, UINT instances, UINT start,
                                       UINT startInstance) {
  const int tf = Tf(ctx);
  if (tf == 2) return;  // texture fix, mode hide (a test)
  g_args = {"DrawInstanced", count, instances, start, startInstance, 0, false};
  // Owner build: a planet picture's draw (a full-screen triangle) gives the GGG detector its palette (gggdetect.h).
  GGG_ONLY(if (g_gggOn && count == 3 && instances == 1 && start == 0 && startInstance == 0 && ctx == g_ctx &&
               !g_overlayBusy && !g_flSelf && !g_off) GggBeforeDraw(ctx);)
  const bool fl = Fl(ctx);
  if (fl) {
    const UINT a[] = {count, instances, start, startInstance};
    FrameLogBeforeDraw(ctx, "DrawInstanced", a, 4, false, nullptr);
  }
  const bool swapped = !g_off && !g_overlayBusy && GuardDraw(ctx, count, instances);
  Orig<DrawInstanced_t>(ctx, kSlotDrawInstanced)(ctx, count, instances, start, startInstance);
  GGG_ONLY(if (g_gggAfter) GggAfterDraw(ctx);)  // owner build: the recorded planet picture's targets copied
  if (swapped) GuardAfterDraw(ctx);
  if (fl) FrameLogAfterDraw(ctx);
  if (tf == 1) TexFixAfter(ctx);
}

// ---- the frame log's hooks: straight on to the original, logged only during a capture ------------------------------------
void GuardRecordShader(ID3D11Device* dev, const void* code, SIZE_T size, void* shader) {
  __try {
    if (dev == g_dev && shader && code) FrameLogShader(shader, Fingerprint(code, size));
  } __except (EXCEPTION_EXECUTE_HANDLER) {
    Fault("CreatePixelShader / CreateComputeShader");
  }
}

// The frame log's watch: a square picture made starts it (framelog.h). Only while a watch runs (g_flOn).
void GuardTextureCreated(ID3D11Device* dev, const D3D11_TEXTURE2D_DESC* d) {
  __try {
    if (dev == g_dev && d) FrameLogTextureCreated(*d);
  } __except (EXCEPTION_EXECUTE_HANDLER) {
    Fault("CreateTexture2D");
  }
}

HRESULT STDMETHODCALLTYPE H_CreateTex2D(ID3D11Device* dev, const D3D11_TEXTURE2D_DESC* d, const D3D11_SUBRESOURCE_DATA* init,
                                        ID3D11Texture2D** out) {
  HRESULT hr = Orig<CreateTex2D_t>(dev, kSlotCreateTexture2D)(dev, d, init, out);
  if (SUCCEEDED(hr) && out && *out && g_flOn && !g_flSelf && !g_off) GuardTextureCreated(dev, d);
  return hr;
}

HRESULT STDMETHODCALLTYPE H_CreatePS(ID3D11Device* dev, const void* code, SIZE_T size, ID3D11ClassLinkage* link,
                                     ID3D11PixelShader** out) {
  HRESULT hr = Orig<CreatePS_t>(dev, kSlotCreatePixelShader)(dev, code, size, link, out);
  if (SUCCEEDED(hr) && out && *out && !g_off) GuardRecordShader(dev, code, size, *out);
  return hr;
}

HRESULT STDMETHODCALLTYPE H_CreateCS(ID3D11Device* dev, const void* code, SIZE_T size, ID3D11ClassLinkage* link,
                                     ID3D11ComputeShader** out) {
  HRESULT hr = Orig<CreateCS_t>(dev, kSlotCreateComputeShader)(dev, code, size, link, out);
  if (SUCCEEDED(hr) && out && *out && !g_off) GuardRecordShader(dev, code, size, *out);
  return hr;
}

void STDMETHODCALLTYPE H_DrawIndexedInstancedIndirect(ID3D11DeviceContext* ctx, ID3D11Buffer* buf, UINT offset) {
  const int tf = Tf(ctx);
  if (tf == 2) return;  // texture fix, mode hide (a test)
  const bool fl = Fl(ctx);
  if (fl) FrameLogBeforeDraw(ctx, "DrawIndexedInstancedIndirect", &offset, 1, false, buf);
  Orig<DrawIndirect_t>(ctx, kSlotDrawIndexedInstancedIndirect)(ctx, buf, offset);
  if (fl) FrameLogAfterDraw(ctx);
  if (tf == 1) TexFixAfter(ctx);
}

void STDMETHODCALLTYPE H_DrawInstancedIndirect(ID3D11DeviceContext* ctx, ID3D11Buffer* buf, UINT offset) {
  const int tf = Tf(ctx);
  if (tf == 2) return;  // texture fix, mode hide (a test)
  const bool fl = Fl(ctx);
  if (fl) FrameLogBeforeDraw(ctx, "DrawInstancedIndirect", &offset, 1, false, buf);
  Orig<DrawIndirect_t>(ctx, kSlotDrawInstancedIndirect)(ctx, buf, offset);
  if (fl) FrameLogAfterDraw(ctx);
  if (tf == 1) TexFixAfter(ctx);
}

void STDMETHODCALLTYPE H_Dispatch(ID3D11DeviceContext* ctx, UINT x, UINT y, UINT z) {
  const bool fl = Fl(ctx);
  if (fl) {
    const UINT a[] = {x, y, z};
    FrameLogBeforeDraw(ctx, "Dispatch", a, 3, true, nullptr);
  }
  Orig<Dispatch_t>(ctx, kSlotDispatch)(ctx, x, y, z);
  if (fl) FrameLogAfterDraw(ctx);
}

void STDMETHODCALLTYPE H_DispatchIndirect(ID3D11DeviceContext* ctx, ID3D11Buffer* buf, UINT offset) {
  const bool fl = Fl(ctx);
  if (fl) FrameLogBeforeDraw(ctx, "DispatchIndirect", &offset, 1, true, buf);
  Orig<DrawIndirect_t>(ctx, kSlotDispatchIndirect)(ctx, buf, offset);
  if (fl) FrameLogAfterDraw(ctx);
}

void STDMETHODCALLTYPE H_CopySubresourceRegion(ID3D11DeviceContext* ctx, ID3D11Resource* dst, UINT dstSub, UINT x,
                                               UINT y, UINT z, ID3D11Resource* src, UINT srcSub, const D3D11_BOX* box) {
  if (Fl(ctx))
    FrameLogCopy(ctx, "CopySubresourceRegion", dst, dstSub, x, y, z, src, srcSub, box, DXGI_FORMAT_UNKNOWN);
  if (Tw(ctx)) TexFixWritten(dst);
  Orig<CopyRegion_t>(ctx, kSlotCopySubresourceRegion)(ctx, dst, dstSub, x, y, z, src, srcSub, box);
}

void STDMETHODCALLTYPE H_CopyResource(ID3D11DeviceContext* ctx, ID3D11Resource* dst, ID3D11Resource* src) {
  if (Fl(ctx)) FrameLogCopy(ctx, "CopyResource", dst, ~0u, 0, 0, 0, src, ~0u, nullptr, DXGI_FORMAT_UNKNOWN);
  if (Tw(ctx)) TexFixWritten(dst);
  Orig<CopyResource_t>(ctx, kSlotCopyResource)(ctx, dst, src);
}

void STDMETHODCALLTYPE H_UpdateSubresource(ID3D11DeviceContext* ctx, ID3D11Resource* dst, UINT sub,
                                           const D3D11_BOX* box, const void* data, UINT row, UINT depth) {
  if (Fl(ctx)) FrameLogUpdate(ctx, dst, sub, box);
  if (Tw(ctx)) TexFixWritten(dst);
  Orig<Update_t>(ctx, kSlotUpdateSubresource)(ctx, dst, sub, box, data, row, depth);
}

void STDMETHODCALLTYPE H_ClearRenderTargetView(ID3D11DeviceContext* ctx, ID3D11RenderTargetView* v,
                                               const FLOAT colour[4]) {
  if (Fl(ctx)) FrameLogClearRtv(ctx, v, colour);
  Orig<ClearRtv_t>(ctx, kSlotClearRenderTargetView)(ctx, v, colour);
}

void STDMETHODCALLTYPE H_ClearUavUint(ID3D11DeviceContext* ctx, ID3D11UnorderedAccessView* v, const UINT values[4]) {
  if (Fl(ctx)) FrameLogClearUav(ctx, v, false);
  Orig<ClearUavUint_t>(ctx, kSlotClearUavUint)(ctx, v, values);
}

void STDMETHODCALLTYPE H_ClearUavFloat(ID3D11DeviceContext* ctx, ID3D11UnorderedAccessView* v,
                                       const FLOAT values[4]) {
  if (Fl(ctx)) FrameLogClearUav(ctx, v, true);
  Orig<ClearUavFloat_t>(ctx, kSlotClearUavFloat)(ctx, v, values);
}

void STDMETHODCALLTYPE H_ClearDepthStencilView(ID3D11DeviceContext* ctx, ID3D11DepthStencilView* v, UINT flags,
                                               FLOAT depth, UINT8 stencil) {
  if (Fl(ctx)) FrameLogClearDsv(ctx, v, flags, depth, stencil);
  Orig<ClearDsv_t>(ctx, kSlotClearDepthStencilView)(ctx, v, flags, depth, stencil);
}

void STDMETHODCALLTYPE H_GenerateMips(ID3D11DeviceContext* ctx, ID3D11ShaderResourceView* v) {
  if (Fl(ctx)) FrameLogGenerateMips(ctx, v);
  if (Tw(ctx) && v) {
    ID3D11Resource* r = nullptr;
    v->GetResource(&r);
    TexFixWritten(r);
    if (r) r->Release();
  }
  Orig<GenerateMips_t>(ctx, kSlotGenerateMips)(ctx, v);
}

void STDMETHODCALLTYPE H_ResolveSubresource(ID3D11DeviceContext* ctx, ID3D11Resource* dst, UINT dstSub,
                                            ID3D11Resource* src, UINT srcSub, DXGI_FORMAT fmt) {
  if (Fl(ctx)) FrameLogCopy(ctx, "ResolveSubresource", dst, dstSub, 0, 0, 0, src, srcSub, nullptr, fmt);
  Orig<Resolve_t>(ctx, kSlotResolveSubresource)(ctx, dst, dstSub, src, srcSub, fmt);
}

void STDMETHODCALLTYPE H_ExecuteCommandList(ID3D11DeviceContext* ctx, ID3D11CommandList* list, BOOL restore) {
  if (Fl(ctx)) FrameLogExecute(ctx);
  Orig<Execute_t>(ctx, kSlotExecuteCommandList)(ctx, list, restore);
}

void** g_devCopy = nullptr;  // the live copies given to the watched device and its context
void** g_ctxCopy = nullptr;

}  // namespace

void OnDeviceCreated(HRESULT hr, ID3D11Device* dev, ID3D11DeviceContext* ctx, D3D_DRIVER_TYPE type, UINT flags,
                     const char* via) {
  Log("%s: hr 0x%08lX, driver type %d, flags 0x%X, device %p", via, static_cast<unsigned long>(hr),
      static_cast<int>(type), flags, static_cast<void*>(dev));
  if (FAILED(hr) || !dev) return;
  if (type != D3D_DRIVER_TYPE_HARDWARE && type != D3D_DRIVER_TYPE_UNKNOWN) {
    Log("  not a hardware device: not watched");
    return;
  }
  if (!g_vs) {
    g_vs = new std::unordered_map<ID3D11VertexShader*, VsInfo>();
    g_combos = new std::map<Combo, ComboStats>();
    QueryPerformanceFrequency(&g_qpf);
    g_lastSummary = GetTickCount64();
  }
  ID3D11DeviceContext* immediate = ctx;
  if (!immediate) {
    dev->GetImmediateContext(&immediate);
    if (immediate) immediate->Release();  // the device keeps it; only its address is kept here
  }
  if (!immediate) {
    Log("  no immediate context: not watched");
    return;
  }
  /*
    Once the watched device has drawn it is the game's: a later device made on another thread (an overlay's or a
    recorder's test device, made while the game renders) is not watched. Switching to it cleared the render thread's
    state under it (review 2026-12-18). Before the first draw any later device replaces the watched one (a tool's device
    made before the game's); after it, only one made on the watched device's own thread (the game making its again).
  */
  static DWORD devThread = 0;
  if (g_dev && g_drawsTotal > 0 && GetCurrentThreadId() != devThread) {
    Log("  another thread's device after the first draw: not watched (still watching %p)", static_cast<void*>(g_dev));
    return;
  }
  // Each watched object gets its own live table, so a newer device (another kind or not) is simply watched instead;
  // an older one keeps its copy, whose functions still reach its own Windows table.
  if (g_dev) Log("  a newer device: watching it instead of %p", static_cast<void*>(g_dev));
  /*
    Pinned before any table points into this DLL or its threads start: a host that frees the DLL (a tool loading
    d3d11.dll for a test device and freeing it) must not leave the game calling code that is gone.
  */
  static bool pinned = false;
  if (!pinned) {
    HMODULE self = nullptr;
    pinned = GetModuleHandleExW(GET_MODULE_HANDLE_EX_FLAG_PIN | GET_MODULE_HANDLE_EX_FLAG_FROM_ADDRESS,
                                reinterpret_cast<LPCWSTR>(&OnDeviceCreated), &self) != FALSE;
    Log("  pinned in memory: %s", pinned ? "yes" : "NO (not watched)");
    if (!pinned) return;
  }
  const Hook devHooks[] = {{kSlotCreateTexture2D, reinterpret_cast<void*>(&H_CreateTex2D)},
                           {kSlotCreateInputLayout, reinterpret_cast<void*>(&H_CreateIL)},
                           {kSlotCreateVertexShader, reinterpret_cast<void*>(&H_CreateVS)},
                           {kSlotCreatePixelShader, reinterpret_cast<void*>(&H_CreatePS)},
                           {kSlotCreateComputeShader, reinterpret_cast<void*>(&H_CreateCS)}};
  const Hook ctxHooks[] = {
      {kSlotVSSetShader, reinterpret_cast<void*>(&H_VSSetShader)},
      {kSlotPSSetShader, reinterpret_cast<void*>(&H_PSSetShader)},
      {kSlotDrawIndexed, reinterpret_cast<void*>(&H_DrawIndexed)},
      {kSlotDraw, reinterpret_cast<void*>(&H_Draw)},
      {kSlotDrawIndexedInstanced, reinterpret_cast<void*>(&H_DrawIndexedInstanced)},
      {kSlotDrawInstanced, reinterpret_cast<void*>(&H_DrawInstanced)},
      {kSlotDrawIndexedInstancedIndirect, reinterpret_cast<void*>(&H_DrawIndexedInstancedIndirect)},
      {kSlotDrawInstancedIndirect, reinterpret_cast<void*>(&H_DrawInstancedIndirect)},
      {kSlotDispatch, reinterpret_cast<void*>(&H_Dispatch)},
      {kSlotDispatchIndirect, reinterpret_cast<void*>(&H_DispatchIndirect)},
      {kSlotCopySubresourceRegion, reinterpret_cast<void*>(&H_CopySubresourceRegion)},
      {kSlotCopyResource, reinterpret_cast<void*>(&H_CopyResource)},
      {kSlotUpdateSubresource, reinterpret_cast<void*>(&H_UpdateSubresource)},
      {kSlotClearRenderTargetView, reinterpret_cast<void*>(&H_ClearRenderTargetView)},
      {kSlotClearUavUint, reinterpret_cast<void*>(&H_ClearUavUint)},
      {kSlotClearUavFloat, reinterpret_cast<void*>(&H_ClearUavFloat)},
      {kSlotClearDepthStencilView, reinterpret_cast<void*>(&H_ClearDepthStencilView)},
      {kSlotGenerateMips, reinterpret_cast<void*>(&H_GenerateMips)},
      {kSlotResolveSubresource, reinterpret_cast<void*>(&H_ResolveSubresource)},
      {kSlotExecuteCommandList, reinterpret_cast<void*>(&H_ExecuteCommandList)},
  };
  AcquireSRWLockExclusive(&g_vsLock);
  g_vs->clear();
  ReleaseSRWLockExclusive(&g_vsLock);
  g_cur = nullptr;
  if (g_staging) {
    g_staging->Release();
    g_staging = nullptr;
    g_samplePending = false;
  }
  void** devCopy = LiveCopy(dev, kDeviceSlots, devHooks, 4,
                            "Device (CreateInputLayout, CreateVertexShader; frame log: Create Pixel/ComputeShader, CreateTexture2D)");
  void** ctxCopy = LiveCopy(immediate, kContextSlots, ctxHooks, static_cast<int>(sizeof(ctxHooks) / sizeof(ctxHooks[0])),
                            "Context (VSSetShader, Draw x4; texture fix: PSSetShader; frame log: indirect draws, dispatches, clears, copies)");
  if (!devCopy || !ctxCopy) {
    Log("  not watched (a table could not be copied)");
    return;
  }
  g_dev = dev;
  devThread = GetCurrentThreadId();
  g_ctx = immediate;
  g_devCopy = devCopy;
  g_ctxCopy = ctxCopy;
  Log("  watching device %p, context %p", static_cast<void*>(dev), static_cast<void*>(immediate));
  OverlayStart();
  FrameLogReady();
}

// For the test harness: whether the context it holds still has our table, and how many draws were seen.
extern "C" void WINAPI EdexoHud_Debug(void* ctx) {
  if (!ctx) return;
  void** now = *static_cast<void***>(ctx);
  Log("debug: draws seen %llu; context table %p, ours %p (%s); Draw slot ours %d", g_drawsTotal,
      static_cast<void*>(now), static_cast<void*>(g_ctxCopy), now == g_ctxCopy ? "same" : "REPLACED",
      now[kSlotDraw] == reinterpret_cast<void*>(&H_Draw));
}

// geometry.cpp: a vertex shader's bytecode by fingerprint (false when it was not seen created).
bool VsCodeOf(uint64_t hash, std::vector<uint8_t>* out) {
  bool ok = false;
  AcquireSRWLockShared(&g_vsLock);
  if (g_vsCode) {
    auto it = g_vsCode->find(hash);
    if (it != g_vsCode->end()) {
      *out = it->second;
      ok = true;
    }
  }
  ReleaseSRWLockShared(&g_vsLock);
  return ok;
}

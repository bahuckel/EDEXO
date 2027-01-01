// edexo_hud.dll: watch the game's device and find the cockpit panels it draws. Every call goes on to the original;
// the picture (overlay.cpp), the texture fix (texfix.cpp), the gas giant scanner (giants.cpp) and the game's HUD colour
// (guicolour.cpp) do their work from here.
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
#include "aa.h"
#include "ext.h"
#include "fileout.h"
#include "giants.h"
#include "guicolour.h"
#include "texfix.h"
#include "geometry.h"
#include "hudlayer.h"
#include "hudread.h"
#include "overlay.h"
#include "screen.h"

namespace {

// ---- the panel shaders EDWorld lists (src/shader_ids.h), by their fingerprint ----------------------------------------
constexpr uint64_t kKnownPanelVs[] = {
    0x81216C77F90DEDD6ull,  // the cockpit holo panel family
    0x1989E6D3B405FDE0ull,  // the same with the game's "GUI effects" off
    0x925ACEDA0153AA5Bull,  // near a war settlement
};

// The shader of the cockpit HUD's pictures that are no panels (4 to 15 a frame, some before the first panel). In 56 saved
// frames of the game it drew nothing else. The build's test harness names one of its own.
uint64_t g_hudPictureVs = 0x0465548F9DE478A3ull;

// The shapes of the cockpit panel surfaces (width / height; EDWorld: 3072x660, 2200x1800, 1024x1534 scaled to the
// resolution, 2048x1280).
constexpr double kPanelAspects[] = {3072.0 / 660.0, 2200.0 / 1800.0, 1024.0 / 1534.0, 2048.0 / 1280.0};
constexpr UINT kMinSurfaceWidth = 256;
constexpr UINT kProbeDraws = 64;
constexpr double kFrameGapUs = 2500.0;
constexpr ULONGLONG kSummaryMs = 10000;
constexpr ULONGLONG kSummaryAgainMs = 300000;
constexpr LONG kMaxFaults = 8;

// EDWorld's basis, kept as theirs so their fingerprints match (fileout.h).
uint64_t Fingerprint(const void* data, SIZE_T size) { return Fnv1a(data, size); }

bool IsKnownPanel(uint64_t h) {
  for (uint64_t k : kKnownPanelVs)
    if (k == h) return true;
  return false;
}

struct VsInfo {
  uint64_t hash = 0;
  bool known = false;
  bool adopted = false;
  bool hudPicture = false;
  UINT probes = 0;
};

// ---- state (the game draws on one thread; shaders may be created on others) -------------------------------------------
SRWLOCK g_vsLock = SRWLOCK_INIT;
// The known panel shaders' bytecode by fingerprint, for a dump (geometry.cpp saves the panel's).
std::unordered_map<uint64_t, std::vector<uint8_t>>* g_vsCode = nullptr;
std::unordered_map<ID3D11VertexShader*, VsInfo>* g_vs = nullptr;  // never freed: lives as long as the game
ID3D11Device* g_dev = nullptr;
ID3D11DeviceContext* g_ctx = nullptr;
volatile LONG g_forgetOld = 0;  // a newer device is watched: what was made on the one before still has to go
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

void ForgetOld() {
  __try {
    OverlayForgetDevice();
    ReadForgetDevice();
    TexFixForgetDevice();
    GiantsForgetDevice();
    AaForgetDevice();
    ColourForgetDevice();
  } __except (EXCEPTION_EXECUTE_HANDLER) {
    Fault("forgetting the device before");
  }
}

/*
  Whether it is the context watched, asked before anything else of ours. The first time on a newer one, what was made on
  the device before goes: here, on the thread that draws, as the game may have made the device on another.
*/
inline bool Mine(ID3D11DeviceContext* ctx) {
  if (ctx != g_ctx) return false;
  if (g_forgetOld && InterlockedExchange(&g_forgetOld, 0)) ForgetOld();
  return true;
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
// The texture fix's (texfix.h): pixel shaders, indirect draws, and what writes a resource.
using CreatePS_t = HRESULT(STDMETHODCALLTYPE*)(ID3D11Device*, const void*, SIZE_T, ID3D11ClassLinkage*,
                                               ID3D11PixelShader**);
using PSSetShader_t = void(STDMETHODCALLTYPE*)(ID3D11DeviceContext*, ID3D11PixelShader*,
                                               ID3D11ClassInstance* const*, UINT);
using DrawIndirect_t = void(STDMETHODCALLTYPE*)(ID3D11DeviceContext*, ID3D11Buffer*, UINT);
using CopyRegion_t = void(STDMETHODCALLTYPE*)(ID3D11DeviceContext*, ID3D11Resource*, UINT, UINT, UINT, UINT,
                                              ID3D11Resource*, UINT, const D3D11_BOX*);
using CopyResource_t = void(STDMETHODCALLTYPE*)(ID3D11DeviceContext*, ID3D11Resource*, ID3D11Resource*);
using Update_t = void(STDMETHODCALLTYPE*)(ID3D11DeviceContext*, ID3D11Resource*, UINT, const D3D11_BOX*, const void*,
                                          UINT, UINT);
using GenerateMips_t = void(STDMETHODCALLTYPE*)(ID3D11DeviceContext*, ID3D11ShaderResourceView*);
// The antialiasing's (aa.h): what the game draws into, and where in it.
using SetTargets_t = void(STDMETHODCALLTYPE*)(ID3D11DeviceContext*, UINT, ID3D11RenderTargetView* const*,
                                              ID3D11DepthStencilView*);
using SetTargetsUavs_t = void(STDMETHODCALLTYPE*)(ID3D11DeviceContext*, UINT, ID3D11RenderTargetView* const*,
                                                  ID3D11DepthStencilView*, UINT, UINT,
                                                  ID3D11UnorderedAccessView* const*, const UINT*);
using SetViewports_t = void(STDMETHODCALLTYPE*)(ID3D11DeviceContext*, UINT, const D3D11_VIEWPORT*);
// The HUD's layer (hudlayer.h): what would find it in the target's place.
using SetBlend_t = void(STDMETHODCALLTYPE*)(ID3D11DeviceContext*, ID3D11BlendState*, const FLOAT*, UINT);
using ClearTarget_t = void(STDMETHODCALLTYPE*)(ID3D11DeviceContext*, ID3D11RenderTargetView*, const FLOAT*);
using RunList_t = void(STDMETHODCALLTYPE*)(ID3D11DeviceContext*, ID3D11CommandList*, BOOL);
using ClearState_t = void(STDMETHODCALLTYPE*)(ID3D11DeviceContext*);
// The game's HUD colour (guicolour.h): the constants it hands over.
using Map_t = HRESULT(STDMETHODCALLTYPE*)(ID3D11DeviceContext*, ID3D11Resource*, UINT, D3D11_MAP, UINT,
                                          D3D11_MAPPED_SUBRESOURCE*);
using Unmap_t = void(STDMETHODCALLTYPE*)(ID3D11DeviceContext*, ID3D11Resource*, UINT);

// Vtable slots (d3d11.h order: IUnknown 0-2, ID3D11DeviceChild 3-6 for the context).
constexpr int kSlotCreateInputLayout = 11;
constexpr int kSlotCreateVertexShader = 12;
constexpr int kSlotCreatePixelShader = 15;
constexpr int kSlotPSSetShader = 9;
constexpr int kSlotVSSetShader = 11;
constexpr int kSlotDrawIndexed = 12;
constexpr int kSlotDraw = 13;
constexpr int kSlotMap = 14;
constexpr int kSlotUnmap = 15;
constexpr int kSlotDrawIndexedInstanced = 20;
constexpr int kSlotDrawInstanced = 21;
constexpr int kSlotOMSetRenderTargets = 33;
constexpr int kSlotOMSetRenderTargetsAndUavs = 34;
constexpr int kSlotOMSetBlendState = 35;
constexpr int kSlotDrawIndexedInstancedIndirect = 39;
constexpr int kSlotDrawInstancedIndirect = 40;
constexpr int kSlotRSSetViewports = 44;
constexpr int kSlotCopySubresourceRegion = 46;
constexpr int kSlotCopyResource = 47;
constexpr int kSlotUpdateSubresource = 48;
constexpr int kSlotClearRenderTargetView = 50;
constexpr int kSlotGenerateMips = 54;
constexpr int kSlotExecuteCommandList = 58;
constexpr int kSlotClearState = 110;

/*
  A live copy of an object's vtable (EDVR's "LiveCopy", as EDWorld describes it). Windows' d3d11 rewrites the draw
  entries of its own context table after the first frame (seen in the self-test: after 72 draws Draw and DrawIndexed
  were no longer ours, VSSetShader still was), so a slot patched in place is lost. Instead the object gets its own
  table: every entry is a stub that jumps through Windows' table at call time (so its rewrites still apply), and only
  our slots point at our functions, which also call Windows' current entry. Entry -1 is Windows' own entry -1 (MSVC's
  RTTI locator: typeid / dynamic_cast through the object still work).
*/
constexpr int kDeviceSlots = 80;    // ID3D11Device5 has 64 methods; the rest are never called
constexpr int kContextSlots = 160;  // ID3D11DeviceContext4 has 156
constexpr int kStubBytes = 16;

/*
  Windows' table of every object given a copy, newest first (a new object may get a freed one's address). Kept by object,
  not in the copy: a mod in front of us may give the object a table of its own after us, copied from ours (ED-UP with
  context_hook_mode private or live), and our functions, called from there, read Windows' table from before that one,
  where there is none: a crash at the first call (seen in a test). Never freed, as the copies are not.
*/
struct OwnTable {
  void* object;
  void** table;
  OwnTable* next;
};
OwnTable* volatile g_ownTables = nullptr;

void KeepOwnTable(void* object, void** table) {
  auto* own = new OwnTable{object, table, nullptr};
  do {
    own->next = g_ownTables;
  } while (InterlockedCompareExchangePointer(reinterpret_cast<PVOID volatile*>(&g_ownTables), own, own->next) != own->next);
}

// How many of `want` entries from `table` on can be read (the rest of its memory region).
int Readable(void** table, int want) {
  MEMORY_BASIC_INFORMATION mbi{};
  if (!VirtualQuery(table, &mbi, sizeof(mbi)) || mbi.State != MEM_COMMIT) return 0;
  const auto end = static_cast<unsigned char*>(mbi.BaseAddress) + mbi.RegionSize;
  const auto avail = static_cast<int>((end - reinterpret_cast<unsigned char*>(table)) / static_cast<ptrdiff_t>(sizeof(void*)));
  return avail < want ? avail : want;
}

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
  auto** block = static_cast<void**>(VirtualAlloc(nullptr, static_cast<SIZE_T>(n + 1) * sizeof(void*),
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
  block[0] = Readable(original - 1, 1) == 1 ? original[-1] : nullptr;
  void** copy = block + 1;
  for (int i = 0; i < n; ++i) copy[i] = stubs + static_cast<ptrdiff_t>(i) * kStubBytes;
  for (int i = 0; i < hookCount; ++i) copy[hooks[i].slot] = hooks[i].fn;
  KeepOwnTable(object, original);  // before our functions can be called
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
  info.hudPicture = info.hash == g_hudPictureVs;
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
  InterlockedIncrement(&g_vsCreated);
  if (info.known) {
    InterlockedIncrement(&g_vsKnownCreated);
    Log("panel vertex shader created: %016llX (%zu bytes)", info.hash, static_cast<size_t>(size));
  }
}

void SetVs(ID3D11DeviceContext* ctx, ID3D11VertexShader* vs) {
  if (!Mine(ctx)) return;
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

// A panel's corners come as the game's panels' do. By the picture's shape alone, a pass over the whole screen would be
// taken for one where the screen has the shape of a panel (16:10).
bool PanelLayout(ID3D11DeviceContext* ctx) {
  ID3D11InputLayout* il = nullptr;
  ctx->IAGetInputLayout(&il);
  if (!il) return false;
  const bool panel = GeomLayoutIsPanel(il);
  il->Release();
  return panel;
}

// What the game drew, for support: when the panels it draws change, else every five minutes.
void Summary() {
  static uint64_t loggedPanels = 0;
  static ULONGLONG loggedAt = 0;
  const ULONGLONG now = GetTickCount64();
  if (now - g_lastSummary < kSummaryMs) return;
  const double secs = static_cast<double>(now - g_lastSummary) / 1000.0;
  g_lastSummary = now;
  uint64_t panels = 1;  // which panels, not how often each was drawn
  for (auto& [c, s] : *g_combos) panels = panels * 1099511628211ull ^ (c.hash + c.slot + (uint64_t{c.w} << 32) + c.h + c.fmt);
  if (panels == loggedPanels && now - loggedAt < kSummaryAgainMs) {
    OverlayLogStats(false);
    TexFixLogStats(false);
    AaLogStats(false);
    ColourLogStats(false);
    ReadLogStats(false);
    g_combos->clear();
    g_draws = g_panelDraws = g_panelFrames = 0;
    return;
  }
  loggedPanels = panels;
  loggedAt = now;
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
  OverlayLogStats(true);
  TexFixLogStats(true);
  AaLogStats(true);
  ColourLogStats(true);
  ReadLogStats(true);
  g_combos->clear();
  g_draws = g_panelDraws = g_panelFrames = 0;
}

// The HUD's figures for EDEXO (hudread.h): a fault there ends that, and nothing else.
void GuardReadDraw(ID3D11DeviceContext* ctx) {
  __try {
    ReadHudDraw(ctx);
  } __except (EXCEPTION_EXECUTE_HANDLER) {
    g_overlayBusy = false;
    ReadLost();
    Fault("HUD reading");
  }
}

void GuardReadTargets(ID3D11DeviceContext* ctx, UINT n, ID3D11RenderTargetView* const* rtv) {
  __try {
    ReadTargets(ctx, n, rtv);
  } __except (EXCEPTION_EXECUTE_HANDLER) {
    g_overlayBusy = false;
    ReadLost();
    Fault("HUD reading, targets");
  }
}

bool PanelDraw(ID3D11DeviceContext* ctx, UINT indexCount, UINT instances) {
  UINT slot = 0, w = 0, h = 0, fmt = 0;
  ID3D11Texture2D* surface = nullptr;
  if (g_readLive) GuardReadDraw(ctx);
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
  bool swapped = false;
  if (surface) {
    GeomOnPanelDraw(g_dev, ctx, g_args, w, h, slot, g_cur->hash);  // only while a dump round is open
    swapped = OverlayBeforePanelDraw(g_dev, ctx, surface, slot, g_args);  // before the game's own draw of this panel
    surface->Release();
  }
  return swapped;
}

bool OnDraw(ID3D11DeviceContext* ctx, UINT indexCount, UINT instances) {
  if (!Mine(ctx) || g_off) return false;
  ++g_draws;
  ++g_drawsTotal;
  if (g_giantsPending > 0 && (g_drawsTotal & 127) == 0) GiantsPoll(ctx);
  Summary();
  if (g_screenWanted) OverlayOnScreen(g_dev, ctx);
  VsInfo* vi = g_cur;
  if (!vi) return false;
  if (vi->hudPicture) {
    if (g_readLive) GuardReadDraw(ctx);
    OverlayBeforeHudPicture(ctx);
  }
  if (vi->known || vi->adopted) return PanelDraw(ctx, indexCount, instances);
  if (vi->probes < kProbeDraws) {
    ++vi->probes;
    UINT slot = 0, w = 0, h = 0, fmt = 0;
    if (PanelLayout(ctx) && PanelSurface(ctx, &slot, &w, &h, &fmt)) {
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
    g_overlayBusy = false;  // else every hook stays off for the session
    HudLayerLost(ctx);
    Fault("draw");
    return false;
  }
}

void GuardScreenTargets(UINT n, ID3D11RenderTargetView* const* rtv, const ID3D11DepthStencilView* dsv) {
  __try {
    ScreenTargets(n, rtv, dsv);
  } __except (EXCEPTION_EXECUTE_HANDLER) {
    Fault("OMSetRenderTargets");
  }
}

void GuardAfterDraw(ID3D11DeviceContext* ctx) {
  __try {
    OverlayAfterPanelDraw(ctx);
  } __except (EXCEPTION_EXECUTE_HANDLER) {
    g_overlayBusy = false;
    HudLayerLost(ctx);
    Fault("after draw");
  }
}

bool GuardLayerBegin(ID3D11DeviceContext* ctx) {
  __try {
    return HudLayerBegin(ctx);
  } __except (EXCEPTION_EXECUTE_HANDLER) {
    HudLayerLost(ctx);
    Fault("HUD layer");
    return false;
  }
}

void GuardLayerEnd(ID3D11DeviceContext* ctx) {
  __try {
    HudLayerEnd(ctx);
  } __except (EXCEPTION_EXECUTE_HANDLER) {
    HudLayerLost(ctx);
    Fault("HUD layer, after");
  }
}

ID3D11RenderTargetView* GuardLayerTargets(ID3D11DeviceContext* ctx, UINT n, ID3D11RenderTargetView* const* rtv, bool more) {
  __try {
    return HudLayerTargets(ctx, n, rtv, more);
  } __except (EXCEPTION_EXECUTE_HANDLER) {
    HudLayerLost(ctx);
    Fault("HUD layer, targets");
    return nullptr;
  }
}

ID3D11BlendState* GuardLayerBlending(ID3D11DeviceContext* ctx, ID3D11BlendState* state, const float* factor, UINT mask) {
  __try {
    return HudLayerBlending(ctx, state, factor, mask);
  } __except (EXCEPTION_EXECUTE_HANDLER) {
    HudLayerLost(ctx);
    Fault("HUD layer, blending");
    return state;
  }
}

// Something of the game's that the layer may stand in the way of (hudlayer.h).
enum class LayerNews { kMisfit, kTouched, kCleared };
void GuardLayerNews(ID3D11DeviceContext* ctx, LayerNews what, ID3D11Resource* res, ID3D11RenderTargetView* rtv) {
  __try {
    if (what == LayerNews::kMisfit) HudLayerMisfit(ctx);
    else if (what == LayerNews::kTouched) HudLayerTouched(ctx, res);
    else HudLayerCleared(ctx, rtv);
  } __except (EXCEPTION_EXECUTE_HANDLER) {
    HudLayerLost(ctx);
    Fault("HUD layer, on the way");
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
  if (SUCCEEDED(hr) && out && *out && !g_off) GuardRecordLayout(*out, e, n);
  return hr;
}

HRESULT STDMETHODCALLTYPE H_CreateVS(ID3D11Device* dev, const void* code, SIZE_T size, ID3D11ClassLinkage* link,
                                     ID3D11VertexShader** out) {
  HRESULT hr = Orig<CreateVS_t>(dev, kSlotCreateVertexShader)(dev, code, size, link, out);
  if (SUCCEEDED(hr) && out && !g_off) GuardRecordVs(dev, code, size, *out);
  return hr;
}

void STDMETHODCALLTYPE H_VSSetShader(ID3D11DeviceContext* ctx, ID3D11VertexShader* vs,
                                     ID3D11ClassInstance* const* inst, UINT n) {
  if (!g_off && !g_overlayBusy) GuardSetVs(ctx, vs);
  Orig<VSSetShader_t>(ctx, kSlotVSSetShader)(ctx, vs, inst, n);
}

// The game wrote a resource on its own context (the texture fix makes a clean copy of it again).
inline bool Tw(ID3D11DeviceContext* ctx) { return !g_overlayBusy && !g_off && Mine(ctx); }

// A draw the HUD's layer cannot take in the target's place: the target is put back first (hudlayer.h).
inline void Unfit(ID3D11DeviceContext* ctx) {
  if (g_hudMisfit && Tw(ctx)) GuardLayerNews(ctx, LayerNews::kMisfit, nullptr, nullptr);
}

// Whether this draw of the game's is made once more, into the HUD's layer, just before its own (hudlayer.h).
inline bool Layer(ID3D11DeviceContext* ctx) {
  Unfit(ctx);
  return g_hudLayerOpen && Tw(ctx) && GuardLayerBegin(ctx);
}

// The texture fix (texfix.h) at a draw of one of its pixel shaders: whether its textures were swapped.
inline bool Tf(ID3D11DeviceContext* ctx) {
  return g_tfActive && !g_overlayBusy && !g_off && Mine(ctx) && TexFixBefore(ctx);
}

// The antialiasing (aa.h) at a draw of the game's, before anything else of ours. A triangle or a quad drawn without
// indices covers the whole target: light, fog, a copy.
inline void Aa(ID3D11DeviceContext* ctx, bool indexed, UINT count, UINT instances) {
  if (g_aaLive && Tw(ctx)) AaBeforeDraw(ctx, indexed, !indexed && count <= 4 && instances == 1);
}

// The pixel shaders the device created, by their fingerprint (created on any thread, asked for on the render thread).
SRWLOCK g_psLock = SRWLOCK_INIT;
std::unordered_map<ID3D11PixelShader*, uint64_t>* g_ps = nullptr;

uint64_t PsHash(ID3D11PixelShader* ps) {
  uint64_t h = 0;
  AcquireSRWLockShared(&g_psLock);
  if (g_ps) {
    auto it = g_ps->find(ps);
    if (it != g_ps->end()) h = it->second;
  }
  ReleaseSRWLockShared(&g_psLock);
  return h;
}

uint64_t g_psNow = 0;  // the pixel shader bound on the game's context, by its fingerprint

void STDMETHODCALLTYPE H_PSSetShader(ID3D11DeviceContext* ctx, ID3D11PixelShader* ps, ID3D11ClassInstance* const* inst,
                                     UINT n) {
  if (Mine(ctx) && !g_off) {
    const uint64_t hash = ps ? PsHash(ps) : 0;
    TexFixPixelShader(hash);
    if (!g_overlayBusy) g_psNow = hash;
  }
  Orig<PSSetShader_t>(ctx, kSlotPSSetShader)(ctx, ps, inst, n);
}

void STDMETHODCALLTYPE H_DrawIndexed(ID3D11DeviceContext* ctx, UINT count, UINT start, INT base) {
  Aa(ctx, true, count, 1);
  const bool tf = Tf(ctx);
  g_args = {"DrawIndexed", count, 1, start, 0, base, true};
  const bool swapped = !g_off && !g_overlayBusy && GuardDraw(ctx, count, 1);
  if (Layer(ctx)) {
    Orig<DrawIndexed_t>(ctx, kSlotDrawIndexed)(ctx, count, start, base);
    GuardLayerEnd(ctx);
  }
  Orig<DrawIndexed_t>(ctx, kSlotDrawIndexed)(ctx, count, start, base);
  if (swapped) GuardAfterDraw(ctx);
  if (tf) TexFixAfter(ctx);
}

void STDMETHODCALLTYPE H_Draw(ID3D11DeviceContext* ctx, UINT count, UINT start) {
  Aa(ctx, false, count, 1);
  const bool tf = Tf(ctx);
  g_args = {"Draw", count, 1, start, 0, 0, false};
  const bool swapped = !g_off && !g_overlayBusy && GuardDraw(ctx, count, 1);
  if (Layer(ctx)) {
    Orig<Draw_t>(ctx, kSlotDraw)(ctx, count, start);
    GuardLayerEnd(ctx);
  }
  Orig<Draw_t>(ctx, kSlotDraw)(ctx, count, start);
  if (swapped) GuardAfterDraw(ctx);
  if (tf) TexFixAfter(ctx);
}

void STDMETHODCALLTYPE H_DrawIndexedInstanced(ID3D11DeviceContext* ctx, UINT count, UINT instances, UINT start,
                                              INT base, UINT startInstance) {
  Aa(ctx, true, count, instances);
  const bool tf = Tf(ctx);
  g_args = {"DrawIndexedInstanced", count, instances, start, startInstance, base, true};
  const bool swapped = !g_off && !g_overlayBusy && GuardDraw(ctx, count, instances);
  if (Layer(ctx)) {
    Orig<DrawIndexedInstanced_t>(ctx, kSlotDrawIndexedInstanced)(ctx, count, instances, start, base, startInstance);
    GuardLayerEnd(ctx);
  }
  Orig<DrawIndexedInstanced_t>(ctx, kSlotDrawIndexedInstanced)(ctx, count, instances, start, base, startInstance);
  if (swapped) GuardAfterDraw(ctx);
  if (tf) TexFixAfter(ctx);
}

void STDMETHODCALLTYPE H_DrawInstanced(ID3D11DeviceContext* ctx, UINT count, UINT instances, UINT start,
                                       UINT startInstance) {
  Aa(ctx, false, count, instances);
  if (g_giantsOn && count == 3 && instances == 1 && g_psNow && Tw(ctx)) GiantsBeforeDraw(ctx, g_psNow);
  const bool tf = Tf(ctx);
  g_args = {"DrawInstanced", count, instances, start, startInstance, 0, false};
  const bool swapped = !g_off && !g_overlayBusy && GuardDraw(ctx, count, instances);
  if (Layer(ctx)) {
    Orig<DrawInstanced_t>(ctx, kSlotDrawInstanced)(ctx, count, instances, start, startInstance);
    GuardLayerEnd(ctx);
  }
  Orig<DrawInstanced_t>(ctx, kSlotDrawInstanced)(ctx, count, instances, start, startInstance);
  if (swapped) GuardAfterDraw(ctx);
  if (tf) TexFixAfter(ctx);
}

// ---- the texture fix's hooks -------------------------------------------------------------------------------------------
void RecordPs(ID3D11Device* dev, const void* code, SIZE_T size, ID3D11PixelShader* ps) {
  if (dev != g_dev || !ps || !code) return;
  const uint64_t hash = Fingerprint(code, size);
  AcquireSRWLockExclusive(&g_psLock);
  if (!g_ps) g_ps = new std::unordered_map<ID3D11PixelShader*, uint64_t>();
  (*g_ps)[ps] = hash;
  ReleaseSRWLockExclusive(&g_psLock);
}

void GuardRecordPs(ID3D11Device* dev, const void* code, SIZE_T size, ID3D11PixelShader* ps) {
  __try {
    RecordPs(dev, code, size, ps);
  } __except (EXCEPTION_EXECUTE_HANDLER) {
    Fault("CreatePixelShader");
  }
}

HRESULT STDMETHODCALLTYPE H_CreatePS(ID3D11Device* dev, const void* code, SIZE_T size, ID3D11ClassLinkage* link,
                                     ID3D11PixelShader** out) {
  HRESULT hr = Orig<CreatePS_t>(dev, kSlotCreatePixelShader)(dev, code, size, link, out);
  if (SUCCEEDED(hr) && out && *out && !g_off) GuardRecordPs(dev, code, size, *out);
  return hr;
}

void STDMETHODCALLTYPE H_DrawIndexedInstancedIndirect(ID3D11DeviceContext* ctx, ID3D11Buffer* buf, UINT offset) {
  Aa(ctx, true, ~0u, 1);
  const bool tf = Tf(ctx);
  Unfit(ctx);
  Orig<DrawIndirect_t>(ctx, kSlotDrawIndexedInstancedIndirect)(ctx, buf, offset);
  if (tf) TexFixAfter(ctx);
}

void STDMETHODCALLTYPE H_DrawInstancedIndirect(ID3D11DeviceContext* ctx, ID3D11Buffer* buf, UINT offset) {
  Aa(ctx, false, ~0u, 1);
  const bool tf = Tf(ctx);
  Unfit(ctx);
  Orig<DrawIndirect_t>(ctx, kSlotDrawInstancedIndirect)(ctx, buf, offset);
  if (tf) TexFixAfter(ctx);
}

inline void LayerCopy(ID3D11DeviceContext* ctx, ID3D11Resource* dst, ID3D11Resource* src) {
  if (!g_hudRun) return;
  GuardLayerNews(ctx, LayerNews::kTouched, src, nullptr);
  GuardLayerNews(ctx, LayerNews::kTouched, dst, nullptr);
}

void STDMETHODCALLTYPE H_CopySubresourceRegion(ID3D11DeviceContext* ctx, ID3D11Resource* dst, UINT dstSub, UINT x,
                                               UINT y, UINT z, ID3D11Resource* src, UINT srcSub, const D3D11_BOX* box) {
  if (Tw(ctx)) {
    TexFixWritten(dst);
    if (g_aaLive && !box) AaBeforeCopy(ctx, src);
    LayerCopy(ctx, dst, src);
  }
  Orig<CopyRegion_t>(ctx, kSlotCopySubresourceRegion)(ctx, dst, dstSub, x, y, z, src, srcSub, box);
}

void STDMETHODCALLTYPE H_CopyResource(ID3D11DeviceContext* ctx, ID3D11Resource* dst, ID3D11Resource* src) {
  if (Tw(ctx)) {
    TexFixWritten(dst);
    if (g_aaLive) AaBeforeCopy(ctx, src);
    LayerCopy(ctx, dst, src);
  }
  Orig<CopyResource_t>(ctx, kSlotCopyResource)(ctx, dst, src);
}

void STDMETHODCALLTYPE H_UpdateSubresource(ID3D11DeviceContext* ctx, ID3D11Resource* dst, UINT sub,
                                           const D3D11_BOX* box, const void* data, UINT row, UINT depth) {
  if (Tw(ctx)) {
    TexFixWritten(dst);
    if (g_colourLive && data && !box && sub == 0) data = ColourUpdate(dst, data);
  }
  Orig<Update_t>(ctx, kSlotUpdateSubresource)(ctx, dst, sub, box, data, row, depth);
}

void STDMETHODCALLTYPE H_GenerateMips(ID3D11DeviceContext* ctx, ID3D11ShaderResourceView* v) {
  if (Tw(ctx) && v) {
    ID3D11Resource* r = nullptr;
    v->GetResource(&r);
    TexFixWritten(r);
    if (g_hudRun) GuardLayerNews(ctx, LayerNews::kTouched, r, nullptr);
    if (r) r->Release();
  }
  Orig<GenerateMips_t>(ctx, kSlotGenerateMips)(ctx, v);
}

// ---- the game's HUD colour's hooks ------------------------------------------------------------------------------------
HRESULT STDMETHODCALLTYPE H_Map(ID3D11DeviceContext* ctx, ID3D11Resource* res, UINT sub, D3D11_MAP how, UINT flags,
                                D3D11_MAPPED_SUBRESOURCE* out) {
  const HRESULT hr = Orig<Map_t>(ctx, kSlotMap)(ctx, res, sub, how, flags, out);
  if (g_colourLive && how == D3D11_MAP_WRITE_DISCARD && SUCCEEDED(hr) && res && out && Tw(ctx)) ColourMapped(res, out->pData);
  return hr;
}

void STDMETHODCALLTYPE H_Unmap(ID3D11DeviceContext* ctx, ID3D11Resource* res, UINT sub) {
  if (Tw(ctx)) ColourUnmapping(res);
  Orig<Unmap_t>(ctx, kSlotUnmap)(ctx, res, sub);
}

// ---- the antialiasing's hooks, and the HUD's layer's ---------------------------------------------------------------------
// The targets to set: the game's, or with the HUD's layer in the place of the first, when the game sets that one again in
// the middle of its HUD.
struct Targets {
  ID3D11RenderTargetView* other[D3D11_SIMULTANEOUS_RENDER_TARGET_COUNT];
  ID3D11RenderTargetView* const* set;
  Targets(ID3D11DeviceContext* ctx, UINT n, ID3D11RenderTargetView* const* rtv, bool more) : set(rtv) {
    if (!(g_hudRun || g_hudStood) || !Tw(ctx)) return;
    ID3D11RenderTargetView* const first = GuardLayerTargets(ctx, n, rtv, more);
    if (!first || n > D3D11_SIMULTANEOUS_RENDER_TARGET_COUNT) return;
    std::copy_n(rtv, n, other);
    other[0] = first;
    set = other;
  }
};

void STDMETHODCALLTYPE H_OMSetRenderTargets(ID3D11DeviceContext* ctx, UINT n, ID3D11RenderTargetView* const* rtv,
                                            ID3D11DepthStencilView* dsv) {
  const Targets t(ctx, n, rtv, false);
  if (g_readLive && Tw(ctx)) GuardReadTargets(ctx, n, rtv);
  Orig<SetTargets_t>(ctx, kSlotOMSetRenderTargets)(ctx, n, t.set, dsv);
  if (g_screenWanted && Tw(ctx)) GuardScreenTargets(n, rtv, dsv);
  if (g_aaLive && Tw(ctx)) AaTargets(ctx, n, rtv, dsv);
}

void STDMETHODCALLTYPE H_OMSetRenderTargetsAndUavs(ID3D11DeviceContext* ctx, UINT n, ID3D11RenderTargetView* const* rtv,
                                                   ID3D11DepthStencilView* dsv, UINT uavStart, UINT uavs,
                                                   ID3D11UnorderedAccessView* const* uav, const UINT* counts) {
  const Targets t(ctx, n, rtv, true);  // never the layer: a buffer may be written beside it
  if (g_readLive && Tw(ctx)) GuardReadTargets(ctx, n, rtv);
  Orig<SetTargetsUavs_t>(ctx, kSlotOMSetRenderTargetsAndUavs)(ctx, n, t.set, dsv, uavStart, uavs, uav, counts);
  if (g_screenWanted && Tw(ctx)) GuardScreenTargets(n, rtv, dsv);
  if (g_aaLive && Tw(ctx)) AaTargets(ctx, n, rtv, dsv);
}

void STDMETHODCALLTYPE H_OMSetBlendState(ID3D11DeviceContext* ctx, ID3D11BlendState* state, const FLOAT* factor, UINT mask) {
  if (g_hudOnce && Tw(ctx)) state = GuardLayerBlending(ctx, state, factor, mask);
  Orig<SetBlend_t>(ctx, kSlotOMSetBlendState)(ctx, state, factor, mask);
}

void STDMETHODCALLTYPE H_ClearRenderTargetView(ID3D11DeviceContext* ctx, ID3D11RenderTargetView* rtv, const FLOAT* colour) {
  if (g_hudRun && rtv && Tw(ctx)) GuardLayerNews(ctx, LayerNews::kCleared, nullptr, rtv);
  Orig<ClearTarget_t>(ctx, kSlotClearRenderTargetView)(ctx, rtv, colour);
}

void STDMETHODCALLTYPE H_ExecuteCommandList(ID3D11DeviceContext* ctx, ID3D11CommandList* list, BOOL restore) {
  if (g_hudRun && Tw(ctx)) GuardLayerNews(ctx, LayerNews::kCleared, nullptr, nullptr);
  Orig<RunList_t>(ctx, kSlotExecuteCommandList)(ctx, list, restore);
  if (!restore && g_screenWanted && Tw(ctx)) GuardScreenTargets(0, nullptr, nullptr);
}

void STDMETHODCALLTYPE H_ClearState(ID3D11DeviceContext* ctx) {
  if (g_hudRun && Tw(ctx)) GuardLayerNews(ctx, LayerNews::kCleared, nullptr, nullptr);
  Orig<ClearState_t>(ctx, kSlotClearState)(ctx);
  if (g_screenWanted && Tw(ctx)) GuardScreenTargets(0, nullptr, nullptr);
}

void STDMETHODCALLTYPE H_RSSetViewports(ID3D11DeviceContext* ctx, UINT n, const D3D11_VIEWPORT* vp) {
  Orig<SetViewports_t>(ctx, kSlotRSSetViewports)(ctx, n, vp);
  if (g_aaLive && Tw(ctx)) AaViewports(n, vp);
}

void** g_ctxCopy = nullptr;  // the live copy given to the watched device's context
void* g_drawFn = nullptr;  // what the context's table holds for Draw (EdexoHud_Debug)

}  // namespace

void** WindowsTable(void* object) {
  for (const OwnTable* own = g_ownTables; own; own = own->next)
    if (own->object == object) return own->table;
  return *static_cast<void***>(object);  // not one of ours: its own
}

bool Watched(ID3D11Device* dev) { return dev == g_dev && !g_off; }
bool Watched(ID3D11DeviceContext* ctx) { return Mine(ctx) && !g_off; }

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
    wchar_t own[24];  // the build's test harness has a shader of its own for the HUD's pictures
    if (GetEnvironmentVariableW(L"EDEXO_HUD_PICTURE_VS", own, 24)) g_hudPictureVs = _wcstoui64(own, nullptr, 16);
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
  std::vector<Hook> devHooks = {{kSlotCreateInputLayout, reinterpret_cast<void*>(&H_CreateIL)},
                           {kSlotCreateVertexShader, reinterpret_cast<void*>(&H_CreateVS)},
                           {kSlotCreatePixelShader, reinterpret_cast<void*>(&H_CreatePS)}};
  std::vector<Hook> ctxHooks = {
      {kSlotVSSetShader, reinterpret_cast<void*>(&H_VSSetShader)},
      {kSlotPSSetShader, reinterpret_cast<void*>(&H_PSSetShader)},
      {kSlotDrawIndexed, reinterpret_cast<void*>(&H_DrawIndexed)},
      {kSlotDraw, reinterpret_cast<void*>(&H_Draw)},
      {kSlotDrawIndexedInstanced, reinterpret_cast<void*>(&H_DrawIndexedInstanced)},
      {kSlotDrawInstanced, reinterpret_cast<void*>(&H_DrawInstanced)},
      {kSlotDrawIndexedInstancedIndirect, reinterpret_cast<void*>(&H_DrawIndexedInstancedIndirect)},
      {kSlotDrawInstancedIndirect, reinterpret_cast<void*>(&H_DrawInstancedIndirect)},
      {kSlotCopySubresourceRegion, reinterpret_cast<void*>(&H_CopySubresourceRegion)},
      {kSlotCopyResource, reinterpret_cast<void*>(&H_CopyResource)},
      {kSlotUpdateSubresource, reinterpret_cast<void*>(&H_UpdateSubresource)},
      {kSlotGenerateMips, reinterpret_cast<void*>(&H_GenerateMips)},
      {kSlotOMSetRenderTargets, reinterpret_cast<void*>(&H_OMSetRenderTargets)},
      {kSlotOMSetRenderTargetsAndUavs, reinterpret_cast<void*>(&H_OMSetRenderTargetsAndUavs)},
      {kSlotRSSetViewports, reinterpret_cast<void*>(&H_RSSetViewports)},
      {kSlotOMSetBlendState, reinterpret_cast<void*>(&H_OMSetBlendState)},
      {kSlotClearRenderTargetView, reinterpret_cast<void*>(&H_ClearRenderTargetView)},
      {kSlotExecuteCommandList, reinterpret_cast<void*>(&H_ExecuteCommandList)},
      {kSlotClearState, reinterpret_cast<void*>(&H_ClearState)},
      {kSlotMap, reinterpret_cast<void*>(&H_Map)},
      {kSlotUnmap, reinterpret_cast<void*>(&H_Unmap)},
  };
  ExtHooks(devHooks, ctxHooks);
  AcquireSRWLockExclusive(&g_vsLock);
  g_vs->clear();
  ReleaseSRWLockExclusive(&g_vsLock);
  g_cur = nullptr;
  void** devCopy = LiveCopy(dev, kDeviceSlots, devHooks.data(), static_cast<int>(devHooks.size()),
                            "Device (CreateInputLayout, CreateVertexShader; texture fix: CreatePixelShader)");
  void** ctxCopy = LiveCopy(immediate, kContextSlots, ctxHooks.data(), static_cast<int>(ctxHooks.size()),
                            "Context (VSSetShader, Draw x4; texture fix: PSSetShader, indirect draws, copies, updates, "
                            "mips; antialiasing: targets, viewports; HUD colour: maps; HUD layer: blending, clears, "
                            "command lists)");
  if (!devCopy || !ctxCopy) {
    Log("  not watched (a table could not be copied)");
    return;
  }
  if (g_dev) InterlockedExchange(&g_forgetOld, 1);
  g_dev = dev;
  devThread = GetCurrentThreadId();
  g_ctx = immediate;
  g_ctxCopy = ctxCopy;
  g_drawFn = ctxCopy[kSlotDraw];
  Log("  watching device %p, context %p", static_cast<void*>(dev), static_cast<void*>(immediate));
  OverlayStart();
  ReadStart();
}

// For the test harness: whether the context it holds still has our table, and how many draws were seen.
extern "C" void WINAPI EdexoHud_Debug(void* ctx) {
  if (!ctx) return;
  void** now = *static_cast<void***>(ctx);
  Log("debug: draws seen %llu; context table %p, ours %p (%s); Draw slot ours %d", g_drawsTotal,
      static_cast<void*>(now), static_cast<void*>(g_ctxCopy), now == g_ctxCopy ? "same" : "REPLACED",
      now[kSlotDraw] == g_drawFn);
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

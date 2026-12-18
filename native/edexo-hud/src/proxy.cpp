// edexo_hud.dll: EDEXO's cockpit HUD DLL (HUD float, owner test only, branch hud-float, never shipped until the owner
// says; docs/spec-hud-float-14122026.md §13). P1: it loads behind EDHM (3DMigoto's `[System] proxy_d3d11 =
// edexo_hud.dll`) or alone as the game's d3d11.dll, passes every d3d11 call on to Windows' own System32 d3d11.dll
// unchanged, and watches the device the game creates (hooks.cpp). Display-only: no memory reads, no input.
//
// The approach (exports passed through by jump thunks, device creation wrapped, vtable slots patched) follows the MIT
// projects that already do this for Elite Dangerous: arturbac/edworld and the EDVR unofficial patch
// (characterecho-sean/edvr-unofficial-patch). No code is copied from them in P1.
#include <windows.h>
#include <d3d11.h>

#include "export_names.h"
#include "hooks.h"
#include "log.h"

// The real d3d11 functions, by the index in d3d11_exports.txt; thunks.asm jumps through this table. Filled on the first
// call through any of them (EdexoHud_EnsureReal), not in DllMain: loading another DLL under the loader lock is what
// Windows warns against (review 2026-12-18). A function Windows' d3d11 lacks gets NotImplemented, never address 0.
extern "C" void* g_real[kExportCount] = {};

namespace {
HMODULE g_self = nullptr;
HMODULE g_sys = nullptr;
int g_resolved = 0;

int IndexOf(const char* name) {
  for (int i = 0; i < kExportCount; ++i)
    if (lstrcmpA(kExportNames[i], name) == 0) return i;
  return -1;
}

const int kCreateDevice = IndexOf("D3D11CreateDevice");
const int kCreateDeviceAndSwapChain = IndexOf("D3D11CreateDeviceAndSwapChain");

/** What a forwarded function Windows' d3d11 does not have answers (instead of a jump to address 0). */
HRESULT WINAPI NotImplemented() { return E_NOTIMPL; }

// Windows' own d3d11.dll by its full System32 path. With proxy_d3d11, 3DMigoto turns its load_library_redirect off, so
// this is the real one; alone as d3d11.dll our own file has another path.
void LoadReal() {
  wchar_t path[MAX_PATH];
  UINT n = GetSystemDirectoryW(path, MAX_PATH);
  if (n == 0 || n > MAX_PATH - 12) {
    Log("ERROR: no System32 folder");
  } else {
    lstrcatW(path, L"\\d3d11.dll");
    g_sys = LoadLibraryExW(path, nullptr, 0);
    if (!g_sys) Log("ERROR: could not load %ls (%lu)", path, GetLastError());
  }
  wchar_t got[MAX_PATH] = L"";
  if (g_sys) GetModuleFileNameW(g_sys, got, MAX_PATH);
  if (g_sys == g_self) {
    Log("ERROR: System32's d3d11.dll was redirected back to this DLL; nothing will work");
    g_sys = nullptr;
  } else if (g_sys && CompareStringOrdinal(got, -1, path, -1, TRUE) != CSTR_EQUAL) {
    // Another front d3d11.dll answered for System32's (a redirect): calling it would come back here without end.
    Log("ERROR: asked for %ls, got %ls (a redirect); nothing will work", path, got);
    g_sys = nullptr;
  }
  for (int i = 0; i < kExportCount; ++i) {
    void* f = g_sys ? reinterpret_cast<void*>(GetProcAddress(g_sys, kExportNames[i])) : nullptr;
    if (f) ++g_resolved;
    g_real[i] = f ? f : reinterpret_cast<void*>(&NotImplemented);
  }
  Log("real d3d11: %ls, %d of %d exports", got, g_resolved, kExportCount);
}

INIT_ONCE g_realOnce = INIT_ONCE_STATIC_INIT;
BOOL CALLBACK LoadRealOnce(PINIT_ONCE, PVOID, PVOID*) {
  LoadReal();
  return TRUE;
}

void LogHost() {
  wchar_t exe[MAX_PATH], self[MAX_PATH];
  GetModuleFileNameW(nullptr, exe, MAX_PATH);
  GetModuleFileNameW(g_self, self, MAX_PATH);
  Log("edexo_hud B2 (live HUD, own panel) loaded: %ls in %ls (pid %lu)", self, exe, GetCurrentProcessId());
  // What else is in the chain: EDHM's 3DMigoto as d3d11.dll in the game folder, ReShade as dxgi.dll.
  wchar_t dir[MAX_PATH];
  lstrcpyW(dir, exe);
  for (int i = lstrlenW(dir) - 1; i >= 0; --i)
    if (dir[i] == L'\\') {
      dir[i] = 0;
      break;
    }
  const wchar_t* const names[] = {L"d3d11.dll", L"dxgi.dll"};
  for (const wchar_t* name : names) {
    HMODULE m = GetModuleHandleW(name);
    wchar_t p[MAX_PATH] = L"(not loaded)";
    if (m) GetModuleFileNameW(m, p, MAX_PATH);
    Log("module %ls: %ls", name, p);
  }
}
}  // namespace

// thunks.asm calls this (arguments saved) when its g_real entry is still empty; the wrapped creates call it first.
extern "C" void EdexoHud_EnsureReal() { InitOnceExecuteOnce(&g_realOnce, &LoadRealOnce, nullptr, nullptr); }

extern "C" HRESULT WINAPI Hook_D3D11CreateDevice(IDXGIAdapter* adapter, D3D_DRIVER_TYPE type, HMODULE software,
                                                 UINT flags, const D3D_FEATURE_LEVEL* levels, UINT count, UINT sdk,
                                                 ID3D11Device** device, D3D_FEATURE_LEVEL* level,
                                                 ID3D11DeviceContext** context) {
  EdexoHud_EnsureReal();
  auto real = kCreateDevice >= 0 ? reinterpret_cast<PFN_D3D11_CREATE_DEVICE>(g_real[kCreateDevice]) : nullptr;
  if (!real) return E_FAIL;
  HRESULT hr = real(adapter, type, software, flags, levels, count, sdk, device, level, context);
  OnDeviceCreated(hr, device ? *device : nullptr, context ? *context : nullptr, type, flags, "D3D11CreateDevice");
  return hr;
}

extern "C" HRESULT WINAPI Hook_D3D11CreateDeviceAndSwapChain(IDXGIAdapter* adapter, D3D_DRIVER_TYPE type,
                                                             HMODULE software, UINT flags,
                                                             const D3D_FEATURE_LEVEL* levels, UINT count, UINT sdk,
                                                             const DXGI_SWAP_CHAIN_DESC* desc,
                                                             IDXGISwapChain** swapChain, ID3D11Device** device,
                                                             D3D_FEATURE_LEVEL* level,
                                                             ID3D11DeviceContext** context) {
  EdexoHud_EnsureReal();
  auto real = kCreateDeviceAndSwapChain >= 0
                  ? reinterpret_cast<PFN_D3D11_CREATE_DEVICE_AND_SWAP_CHAIN>(g_real[kCreateDeviceAndSwapChain])
                  : nullptr;
  if (!real) return E_FAIL;
  HRESULT hr = real(adapter, type, software, flags, levels, count, sdk, desc, swapChain, device, level, context);
  OnDeviceCreated(hr, device ? *device : nullptr, context ? *context : nullptr, type, flags,
                  "D3D11CreateDeviceAndSwapChain");
  return hr;
}

// For the build's own check (test harness): how many forwarded exports point at Windows' own function.
extern "C" int WINAPI EdexoHud_SelfTest() {
  EdexoHud_EnsureReal();
  if (!g_sys) return -1;
  int same = 0;
  for (int i = 0; i < kExportCount; ++i)
    if (g_real[i] && g_real[i] == reinterpret_cast<void*>(GetProcAddress(g_sys, kExportNames[i]))) ++same;
  return same;
}

BOOL WINAPI DllMain(HINSTANCE inst, DWORD reason, LPVOID reserved) {
  if (reason == DLL_PROCESS_ATTACH) {
    g_self = inst;
    DisableThreadLibraryCalls(inst);
    LogOpen();
    LogHost();  // Windows' d3d11 is loaded on the first call (EdexoHud_EnsureReal), outside the loader lock
  } else if (reason == DLL_PROCESS_DETACH) {
    // At process exit (reserved != null) other threads are gone; only close the file.
    Log("unloading (%s)", reserved ? "process exit" : "FreeLibrary");
    LogClose();
  }
  return TRUE;
}

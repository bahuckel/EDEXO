// edexo_hud.dll's watch on the game's device (HUD float P1, owner test only; docs/spec-hud-float-14122026.md §13).
#pragma once
#include <d3d11.h>

// Called after every D3D11CreateDevice(AndSwapChain) that came through this DLL. Hooks the newest hardware device.
void OnDeviceCreated(HRESULT hr, ID3D11Device* dev, ID3D11DeviceContext* ctx, D3D_DRIVER_TYPE type, UINT flags,
                     const char* via);

// One entry of an object's live table (hooks.cpp LiveCopy): the method's slot and the function that stands in for it.
struct Hook {
  int slot;
  void* fn;
};

// Windows' current function for `slot` of an object whose table is one of our live copies.
template <typename T>
T Orig(void* object, int slot) {
  void** copy = *static_cast<void***>(object);
  void** original = static_cast<void**>(copy[-2]);
  return reinterpret_cast<T>(original[slot]);
}

// Whether this is the watched device / its context, and the watching is still on.
bool Watched(ID3D11Device* dev);
bool Watched(ID3D11DeviceContext* ctx);

// edexo_hud.dll's watch on the game's device.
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

// Windows' own table of an object that got one of our live copies (hooks.cpp), whatever table the object has now.
void** WindowsTable(void* object);

// Windows' current function for `slot` of such an object.
template <typename T>
T Orig(void* object, int slot) {
  return reinterpret_cast<T>(WindowsTable(object)[slot]);
}

// Whether this is the watched device / its context, and the watching is still on.
bool Watched(ID3D11Device* dev);
bool Watched(ID3D11DeviceContext* ctx);

// edexo_hud.dll's watch on the game's device (HUD float P1, owner test only; docs/spec-hud-float-14122026.md §13).
#pragma once
#include <d3d11.h>

// Called after every D3D11CreateDevice(AndSwapChain) that came through this DLL. Hooks the newest hardware device.
void OnDeviceCreated(HRESULT hr, ID3D11Device* dev, ID3D11DeviceContext* ctx, D3D_DRIVER_TYPE type, UINT flags,
                     const char* via);

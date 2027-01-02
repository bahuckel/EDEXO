// edexo_hud.dll's antialiasing, off unless switched on: the game itself only smooths the edges of a finished frame, which
// leaves thin lines crawling when the view moves. This one uses several frames.
//
// A frame of the game's (from logs of its own draws): the scene goes into four targets and a reversed depth, light and
// glass are added to the fourth of them, the game copies that one, then draws its HUD over it, then bloom, exposure and
// its own edge filter. So: every draw of the scene is made a fraction of a pixel aside (the viewport, another fraction
// each frame), and right before that copy the scene is put together with the frames before it (aa.hlsl). The HUD comes
// after, is not moved and stays as sharp as it was; nor is a second layer on things that are there already (a plant's
// glow), which gets a small bias to still fit on the moved frame's depth. The game's camera is copied on the GPU from the
// constants its own draws use; nothing is read back, no shader of the game's is changed.
//
// Left alone: maps and menus (few draws into the four targets), scenes in a small target (reflections). Whatever does
// not fit what is described here is drawn as the game draws it.
//
// Two of these at once would shift the scene twice: with ED-UP or EDAA in the game it stays off.
//
// The setting: antialiasing.ini beside the log, `aa = 1` and `strength = 1 / 2 / 3` (light, normal, strong; 2 without the
// line); read again within a second of a change. No file: off.
#pragma once
#include <d3d11.h>

#include <string>

// The overlay's worker, every 300 ms: the settings file.
void AaCheckFile(const std::wstring& dir);

// Switched on, or still to be put away after it was: the hooks ask for the rest only then (g_overlayBusy passes by).
extern volatile bool g_aaLive;

// The render thread, after the game's own call.
void AaTargets(ID3D11DeviceContext* c, UINT n, ID3D11RenderTargetView* const* rtv, ID3D11DepthStencilView* dsv);
void AaViewports(UINT n, const D3D11_VIEWPORT* vp);
// Before a draw of the game's. `fullScreen`: a triangle or quad over the whole target, which stays where it is.
void AaBeforeDraw(ID3D11DeviceContext* c, bool indexed, bool fullScreen);
// Before the game copies all of `src`.
void AaBeforeCopy(ID3D11DeviceContext* c, ID3D11Resource* src);

void AaForgetDevice();
void AaLogStats(bool log);

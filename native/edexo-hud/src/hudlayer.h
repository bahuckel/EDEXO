// edexo_hud.dll: the game's cockpit HUD of this frame once more, in a transparent layer of its own, so that a HUD slot can
// be drawn behind it (`behind = 1`).
//
// The game draws its holo panels one after another over the finished scene, each blended over what is there. A slot's
// picture is drawn right after the panel it is placed through, so it covers every panel drawn before that one. Behind
// them it has to go between the scene and those panels, which are one picture by then. So, while a slot asks for it, each
// draw of that run is made twice: into the layer, then by the game as always. The picture is then mixed with what the
// layer holds at that pixel (overlay.hlsl), which gives the same colours as if it had been drawn first.
#pragma once
#include <d3d11.h>

// True from a frame's first cockpit HUD draw until the game draws to another target: the hooks look at this alone.
extern bool g_hudLayerOpen;

// At a draw of the cockpit HUD, before it: starts this frame's layer, empty, unless it is running already.
void HudLayerOpen(ID3D11DeviceContext* ctx);
// Before any draw of the game's while the layer is open: binds the layer in the target's place and returns true; the
// caller makes the draw, then calls HudLayerEnd, which puts the game's state back. False: nothing changed, nothing to do.
bool HudLayerBegin(ID3D11DeviceContext* ctx);
void HudLayerEnd(ID3D11DeviceContext* ctx);
// The layer with what the game has drawn of its HUD into this target so far; null when there is none.
ID3D11ShaderResourceView* HudLayerFor(ID3D11RenderTargetView* target);
// No slot asks for it any more: its memory given back.
void HudLayerDrop();
// The game made its device again: the layer and the states made for the last one's draws are let go.
void HudLayerForget();
// One line for the 10 s summary.
void HudLayerLogStats(bool log);

// edexo_hud.dll: the game's cockpit HUD of this frame in a transparent layer of its own, so that a HUD slot can be drawn
// behind it (`behind = 1`).
//
// The game draws its holo panels one after another over the finished scene, each blended over what is there. Where a
// slot's picture belongs is known only at the draw of the panel it is placed through: the panels' places are handed over
// under numbers that change with what is in view. By then the panels drawn before are part of the picture, and the slot
// has to go between the scene and them. Two ways, the same colours either way:
//
// Once: from the frame's first HUD draw on, the layer stands in for the game's target. Each slot goes straight onto the
// scene, and right after the last one the layer is laid over it: one pass instead of every draw a second time. The rest of
// the HUD goes into the target as always.
//
// Twice: the game's draws stay as they are, and each is made once more, into the layer. A slot is then mixed with what the
// layer holds at that pixel (overlay.hlsl).
//
// The game's HUD would be missing from a frame in which the layer is not laid over in time, so `once` has to be earned:
// kProve frames in a row, made twice, in which every draw could have gone into the layer alone and the game went on to
// another target by a call the hooks see. Anything else on the way (hudlayer.cpp Misfit): what the layer holds is laid
// over at once, and it is `twice` again for a while.
#pragma once
#include <d3d11.h>

// Slots it can tell apart.
constexpr int kHudLayerSlots = 8;

// The hooks look at these alone. Every draw of the game's is made into the layer too, before its own:
extern bool g_hudLayerOpen;
// The layer stands in for the game's target:
extern bool g_hudOnce;
// The blending bound cannot be used in the layer: HudLayerMisfit before the next draw.
extern bool g_hudMisfit;
// Between a frame's first HUD draw and the game's going on to another target:
extern bool g_hudRun;
// The layer stood in for the target a moment ago: another mod may have found it bound, and put it back later.
extern bool g_hudStood;

// At a draw of the cockpit HUD, before it: starts this frame's layer, empty, unless it is running already. `twice`: not
// in the target's place.
void HudLayerOpen(ID3D11DeviceContext* ctx, bool twice);
// Twice: before any draw of the game's while the layer is open: binds the layer in the target's place and returns true;
// the caller makes the draw, then calls HudLayerEnd, which puts the game's state back. False: nothing changed, nothing to do.
bool HudLayerBegin(ID3D11DeviceContext* ctx);
void HudLayerEnd(ID3D11DeviceContext* ctx);

// While g_hudRun, before the game's own call (the first also while g_hudStood):
// it sets targets (`more`: with others beside them); returned: what to set as the first of them instead, or null.
ID3D11RenderTargetView* HudLayerTargets(ID3D11DeviceContext* ctx, UINT n, ID3D11RenderTargetView* const* rtv, bool more);
// it sets its blending (only while g_hudOnce); returned: the state to be set.
ID3D11BlendState* HudLayerBlending(ID3D11DeviceContext* ctx, ID3D11BlendState* state, const float* factor, UINT mask);
// it reads or writes `res` outside of a draw: the target, perhaps.
void HudLayerTouched(ID3D11DeviceContext* ctx, ID3D11Resource* res);
// it clears a target, all of its state, or runs a recorded list (`rtv` null): the run ends here.
void HudLayerCleared(ID3D11DeviceContext* ctx, ID3D11RenderTargetView* rtv);
// a draw that g_hudMisfit is about.
void HudLayerMisfit(ID3D11DeviceContext* ctx);

// What `bound` stands for: the game's target when it is the layer, else itself.
ID3D11RenderTargetView* HudLayerStandsFor(ID3D11RenderTargetView* bound);
// Where slot `slot` goes to be behind the HUD, with `bound` as the target now: the target to draw into and the layer to
// mix it with, null for none. False: not in this frame (a slot just shown whose panel comes after the layer was laid over).
bool HudLayerSlot(int slot, ID3D11RenderTargetView* bound, ID3D11RenderTargetView** into, ID3D11ShaderResourceView** hud);
// The slots of a panel's draw are drawn: after the frame's last ones the layer has done its work.
void HudLayerSlotsDrawn(ID3D11DeviceContext* ctx);

// No slot asks for it any more: its memory given back.
void HudLayerDrop(ID3D11DeviceContext* ctx);
// The game made its device again: the layer and the states made for the last one's draws are let go.
void HudLayerForget();
// A fault in one of the above: the game's target put back, and never `once` again.
void HudLayerLost(ID3D11DeviceContext* ctx);
// One line for the 10 s summary.
void HudLayerLogStats(bool log);

// edexo_hud.dll: the part of the screen with the game's own HUD on it, handed to EDEXO, which reads its figures there (the
// pitch ladder, the heading tape, coordinates, height, gravity, the target's distance). Off unless EDEXO asks: its
// setting opens a pipe of its own for this, and without that pipe nothing here runs.
//
// Only what is on the screen, and only for EDEXO on this PC. Two kinds of picture, each so many times a second as asked:
// the HUD alone (the game's picture after its HUD less the same before it: figures on black, whatever lies behind them),
// and the picture as it is, for a target's name and distance, which the game draws before its HUD.
#pragma once
#include <d3d11.h>

// EDEXO asks for pictures, or the last ones are still to be let go: only then are the functions below called.
extern volatile bool g_readLive;

// The thread that talks to EDEXO (started once).
void ReadStart();
// Before each draw of the cockpit HUD, before anything of ours goes into the game's target.
void ReadHudDraw(ID3D11DeviceContext* ctx);
// Before the game sets its targets: with another one the HUD is done.
void ReadTargets(ID3D11DeviceContext* ctx, UINT n, ID3D11RenderTargetView* const* rtv);
// The game made its device again.
void ReadForgetDevice();
// A fault in one of the above: never again in this session.
void ReadLost();
// One line for the 10 s summary.
void ReadLogStats(bool log);

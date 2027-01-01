// edexo_hud.dll: EDEXO's picture in a cockpit panel's surface. Settings in edexo_hud.ini beside the log, read again within a second of a change;
// a file named `dump` there saves every cockpit panel surface as a PNG (then the file is removed).
#pragma once
#include <d3d11.h>

#include <cstdint>

#include "geometry.h"

// The settings file, the picture and the dump requests are watched from a thread of the DLL's own (started once).
void OverlayStart();

// At a cockpit panel draw, before the game's draw: save the surface if a dump is asked for; then, for the configured
// surface, copy it, draw EDEXO's picture into the copy and bind the copy at pixel shader slot `slot` in its place.
// Returns whether it did; then OverlayAfterPanelDraw puts the game's own view back after the game's draw.
// With `place = panel` it returns true when this draw is the anchor panel's: our own panel is drawn after it.
bool OverlayBeforePanelDraw(ID3D11Device* dev, ID3D11DeviceContext* ctx, ID3D11Texture2D* surface, UINT slot,
                            const DrawArgs& a);
void OverlayAfterPanelDraw(ID3D11DeviceContext* ctx);
// Before a draw of the cockpit HUD that is no panel (its pictures): some come before the first panel, and a slot behind
// the game's HUD goes behind them too (hudlayer.h).
void OverlayBeforeHudPicture(ID3D11DeviceContext* ctx);
// Before any draw of the game's while a slot is set on the screen (g_screenWanted, screen.h): drawn there when it is time.
void OverlayOnScreen(ID3D11Device* dev, ID3D11DeviceContext* ctx);
// The game made its device again: everything made on the last one is let go, to be made on the new one when needed.
void OverlayForgetDevice();
// One line for the 10 s summary: draws with the picture, live frames received.
void OverlayLogStats(bool log);
// A dump request is open (a `dump` file beside the log), and which one (geometry.cpp logs a round's first draws).
bool OverlayDumpWanted();
LONG OverlayDumpRound();

// True while the overlay itself is calling the context (its own draw and the state it puts back): the hooks pass those
// calls straight on.
extern volatile bool g_overlayBusy;

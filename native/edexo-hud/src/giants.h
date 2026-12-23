// The gas giant scanner: what the game paints each gas giant with, for EDEXO (src/server/giantScans.ts). Off unless
// edexo_hud.ini says `giants = 1`; it draws nothing and changes nothing.
//
// The game draws a planet's picture (FSS, System map, cockpit) as one triangle over a square target, three targets at
// once, with the planet's palette at pixel shader slot t0. A gas giant's palette is 256x1: its colours from the highest
// clouds to the lowest. (A few class I giants, about 2 %, are all painted from one and the same 256x5 palette: nothing
// in it is the body's own, so it is left alone.) At such a draw the palette and the first rows of the shader's
// constants (the body's number and shape) are copied aside, read later without waiting, and written once to
// giant_scans.tsv beside the log:
//   <UTC time> TAB <the body's number, 8 hex digits> TAB <256 colours in hex>
// The file is begun afresh each game session. Which body has that number, and what the colours mean, EDEXO works out.
#pragma once
#include <d3d11.h>

#include <cstdint>
#include <string>

extern volatile bool g_giantsOn;
// Copies on their way back from the GPU: GiantsPoll is wanted.
extern volatile long g_giantsPending;

// Before a draw of one triangle on the game's own context, while g_giantsOn; `ps` is the pixel shader's fingerprint.
void GiantsBeforeDraw(ID3D11DeviceContext* ctx, uint64_t ps);
// Takes what has arrived. On the game's render thread, now and then.
void GiantsPoll(ID3D11DeviceContext* ctx);
// The game made its device again: the copies belonged to the last one.
void GiantsForgetDevice();
// The worker, every 300 ms: the switch as the settings have it, and the file. `dir` is the log's folder.
void GiantsWorker(const std::wstring& dir, bool on);

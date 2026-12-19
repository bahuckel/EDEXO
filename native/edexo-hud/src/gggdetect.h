// The GGG detector (owner 2026-12-19, "GGG-Detector DLL will be only for my exe for now"): compiled in only with
// EDEXO_GGG (build.mjs --ggg; dist:win with EDEXO_OWNER_TOOLS=1 puts that build into win-unpacked only), so the DLL
// every other commander gets carries none of it.
//
// The game makes each planet's picture in one draw: a full-screen triangle into a square R32_FLOAT + RGBA8 + RGBA8
// target set, coloured from a 256-wide palette it builds at run time (t0, RGBA8, 1 to 64 rows; 1 row for class II /
// class III / water-based life, docs ggg-other-tools-18122026.md rounds 3-5). The palette's right end is the picture's
// layer 1 (the surface rung); a layer on a band border ("crack") is the default green. So a green palette is the
// game's own answer that a giant is green, nudged temperature or not.
//
// With a file named `ggg-detector` beside the log, every such draw's palette and its pixel shader constants (slots 0-3)
// are copied, read back a few draws later (never waited on) and written by the overlay's worker to
// ggg-palettes\<utc>-<shader>-<c0>.png / .bin with a row in ggg-palettes\palettes.tsv; one file per palette (same
// shader, slot 2's first word and palette: written once). A palette with strongly green entries (green 100 over red
// and blue) of a gas giant (palette rows <= 8) also goes to ggg-palettes\ggg-found.tsv and the log. No sound, nothing
// drawn, nothing changed in the game's frame.
//
// The finished picture too (owner 2026-12-19, for the disc's layout: belts, wisps, storms): right after the draw its
// three targets are copied and written once per (shader, c0, picture size) to ggg-palettes\pictures\<utc>-<shader>-
// <c0>-<size>px-0.f32 (target 0, R32_FLOAT, raw floats row by row), -1.png and -2.png (targets 1 and 2, RGBA8 as drawn,
// alpha included).
#pragma once
#include <d3d11.h>
#include <wincodec.h>

#include <cstdint>
#include <string>

#ifdef EDEXO_GGG
// The `ggg-detector` file is there (the worker looks every 300 ms).
extern volatile bool g_gggOn;
// Pending read-backs (the render thread polls while there are any).
extern volatile long g_gggPending;
// The game's context, at a DrawInstanced(3, 1, 0, 0) while on: a planet picture's draw is recorded.
void GggBeforeDraw(ID3D11DeviceContext* c);
// Set by GggBeforeDraw when it recorded the draw: the game's draw ran, its picture is to be copied.
extern bool g_gggAfter;
// The game's context, right after the recorded draw: the picture's three targets are copied.
void GggAfterDraw(ID3D11DeviceContext* c);
// The game's context, every 128 draws while read-backs wait.
void GggPoll(ID3D11DeviceContext* c);
// The overlay's worker: the switch file, then the palettes read back written out.
void GggWorkerTick(const std::wstring& dir, IWICImagingFactory* wic);
#define GGG_ONLY(x) x
#else
#define GGG_ONLY(x)
#endif

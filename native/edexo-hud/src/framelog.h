// edexo_hud.dll's frame log (owner 2026-12-17, docs/plan-1.4.8.md item 15: the texture artifacts the game shows since
// 4.5.0.0, e.g. on the system map beside the bodies; our own fix is to come from what this log shows).
//
// Ctrl+Shift+F11 in the game (Ctrl+Alt+F11: the same, plus the render target after every draw of the first frame), or
// a file named `framelog` beside the log (it may hold `frames = 3`, `every = 1`, `max_snaps = 160`, `max_mb = 1024`),
// captures the next whole frames on the game's context into framelog-<time>.txt: every draw and dispatch with its
// shaders' fingerprints, targets, viewport, states, textures (with the views' mip ranges) and samplers; the clears,
// copies, updates and mip builds; every resource and state object described once. A frame ends where the game, having
// drawn to the back buffer, draws to another target. In the first frame, each render target a draw reads is saved as it
// was read (framelog-<time>\sNNN-....png), and the back buffer as it was at the frame's end: NaN pixels painted
// magenta, infinities yellow, HDR tone-mapped; per-channel min / max / mean and NaN / infinity counts in the text.
// The game's own textures (its files' pictures) are described, never saved. Nothing is changed in the game's frame.
//
// The watch (owner 2026-12-18, the green gas giants): Ctrl+Shift+F10, or `watch = 1` in the `framelog` file. The game
// draws a planet's picture into a square render target once and reuses it, so a capture by key only sees it read.
// Watching, the square pictures written in the warm-up (5 s; 8-bit colour ones) are taken as routine; the first draw (without a depth
// buffer: a 3D scene such as the target panel's hologram is not a picture), dispatch, copy or upload writing another one,
// or a square picture's texture being made, starts the capture at that very call, for `frames` frames, with every call's constant buffers (vs / ps / cs, as bound, the
// values at the end of the text and raw in cbuffers.bin), every square picture saved after each call that writes it,
// and the targets calls read saved in every frame. Nothing new within 3 minutes: the watch ends. `cbs = 1` adds the
// constant buffers to an ordinary capture too.
#pragma once
#include <d3d11.h>

#include <cstdint>
#include <string>

// One line in the main log, once the device is watched.
void FrameLogReady();
// A shader the device created, by its fingerprint (any thread).
void FrameLogShader(void* shader, uint64_t hash);
// A shader's fingerprint (0 when it was not seen created).
uint64_t FrameLogShaderHash(void* shader);
// A 2D texture the device made (any thread): while watching, a square picture made starts the capture at the next call.
void FrameLogTextureCreated(const D3D11_TEXTURE2D_DESC& d);
// The render thread, every few hundred draws: the hotkeys.
void FrameLogKeys();
// The overlay's worker, every 300 ms: a `framelog` file in `dir` asks for a capture.
void FrameLogCheckFile(const std::wstring& dir);

// A capture is asked for or running: the hooks call the functions below only then.
extern volatile bool g_flOn;
// The frame log's own calls on the context: the hooks pass them straight on.
extern volatile bool g_flSelf;

// Each catches its own faults (the capture is dropped, the game goes on).
void FrameLogBeforeDraw(ID3D11DeviceContext* c, const char* kind, const UINT* args, int n, bool compute,
                        ID3D11Buffer* indirect);
void FrameLogAfterDraw(ID3D11DeviceContext* c);
void FrameLogClearRtv(ID3D11DeviceContext* c, ID3D11RenderTargetView* v, const float colour[4]);
void FrameLogClearDsv(ID3D11DeviceContext* c, ID3D11DepthStencilView* v, UINT flags, float depth, UINT stencil);
void FrameLogClearUav(ID3D11DeviceContext* c, ID3D11UnorderedAccessView* v, bool isFloat);
// CopyResource (dstSub = srcSub = ~0u), CopySubresourceRegion, ResolveSubresource (fmt).
void FrameLogCopy(ID3D11DeviceContext* c, const char* kind, ID3D11Resource* dst, UINT dstSub, UINT x, UINT y, UINT z,
                  ID3D11Resource* src, UINT srcSub, const D3D11_BOX* box, DXGI_FORMAT fmt);
void FrameLogUpdate(ID3D11DeviceContext* c, ID3D11Resource* dst, UINT sub, const D3D11_BOX* box);
void FrameLogGenerateMips(ID3D11DeviceContext* c, ID3D11ShaderResourceView* v);
void FrameLogExecute(ID3D11DeviceContext* c);

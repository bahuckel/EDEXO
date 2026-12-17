// edexo_hud.dll's texture fix (owner 2026-12-17, docs/plan-1.4.8.md item 15): since the game's 4.5.0.0 update the
// system map shows streaks beside the bodies. Frame logs (framelog.h) found them: the bodies' small icons (atmosphere,
// landable; 1024x1024 and smaller BC7 pictures drawn with ordinary alpha blending) write faint colour, about 1e-5 in the
// HDR scene, where their pictures should be empty; the map is so dark that the game's exposure lifts that to visible
// red/blue streaks. Hiding those draws removed the streaks; clamping their sampler did not. A floor of 8 on the pictures'
// alpha removed them too but cut the atmosphere glow, which is as faint; a band along the pictures' edges changed
// nothing (the icons draw from the pictures' middle). The junk lies in faint islands apart from the shapes.
//
// Mode clean (the fix): for the draws of the listed pixel shaders, each picture they read is copied once on the GPU
// (every mip, alpha below the floor made 0, colour kept), its faint islands made empty on the CPU (texels with alpha that
// touch, whose strongest is below the island setting), and the copy is bound in its place for the draw; the game's view is
// put back after. A copy is made again when a setting changes or the game writes the picture. The copies stay on the GPU;
// only counts of their alpha and islands are logged. Mode clamp (an earlier test) binds clamped copies of the samplers;
// hide (test only) skips those draws. Settings in texture_fix.ini beside the log (made on the first run), read again
// within a second of a change: fix = 1 / 0, mode, floor (0-255), island (0-255), ps = fingerprints. Our own fix, found
// from the game's draws; nothing of anyone else's.
#pragma once
#include <d3d11.h>

#include <cstdint>
#include <string>

// The overlay's worker, every 300 ms: the settings file (made with the defaults when missing).
void TexFixCheckFile(const std::wstring& dir);
// The render thread, at each PSSetShader: whether the draws that follow are ones to fix.
void TexFixPixelShader(uint64_t hash);
// The bound pixel shader is one to fix (the hooks ask TexFixBefore only then).
extern volatile bool g_tfActive;
// At such a draw: 0 nothing done, 1 textures or samplers swapped (TexFixAfter puts the game's back), 2 skip the draw.
int TexFixBefore(ID3D11DeviceContext* c);
void TexFixAfter(ID3D11DeviceContext* c);
// The render thread: the game wrote this resource (copy, update, mips); a clean copy of it is made again.
void TexFixWritten(ID3D11Resource* r);
// One of the fix's own clean copies (the frame log never saves them).
bool TexFixIsOurs(ID3D11Resource* r);
// One line for the 10 s summary.
void TexFixLogStats();

// edexo_hud.dll's colour for the game's own HUD, changed while the game runs.
//
// The last step of the game's HUD shaders multiplies the pixel by a 3 x 3 matrix, the GUIColour of its settings file,
// which it reads once, at its start. The matrix travels in the constants that all its shaders share, one buffer of 335
// rows for each view: rows 85 to 87. As the game hands such a buffer over, those three rows get EDEXO's numbers in the
// place of the game's; the frame being drawn has the new colour. Nothing is kept or changed beyond that one buffer: the
// game writes it anew for every view, so switched off, the next one is the game's own again.
//
// The buffer is known by the rows around the matrix (82, 88 and 89 never change), not by its size, which grew with the
// game's updates. One without them is left alone. If an update moves the matrix, none is found: that is said in
// game_colour.seen, and EDEXO writes the game's settings file instead, which shows from the game's next start.
//
// The setting: game_colour.ini beside the log, `colour = 1` and `matrix = <nine numbers>` (the rows red, green and blue
// go to, as in the game's file); followed at once while EDEXO moves a colour. No file: off. `colour = back` is for a
// colour taken off while the game runs, which it had read at its start: the matrix the game's file has now, and only in
// a game that was running when that was written.
#pragma once
#include <d3d11.h>

#include <string>

// A colour is set: the hooks ask for the rest only then.
extern volatile bool g_colourLive;

// The overlay's worker: the settings file, and what was found told to EDEXO. True when the setting changed.
bool ColourCheckFile(const std::wstring& dir);
// The worker, between two looks: whether the settings file was written again.
bool ColourFileMoved(const std::wstring& dir);

// The render thread, at the game's own calls: a buffer mapped to be written anew, about to be handed over, and one
// written in one go (returns what to write: `data`, or a copy of it with the colour in it).
void ColourMapped(ID3D11Resource* res, void* data);
void ColourUnmapping(ID3D11Resource* res);
const void* ColourUpdate(ID3D11Resource* res, const void* data);

void ColourForgetDevice();
void ColourLogStats(bool log);

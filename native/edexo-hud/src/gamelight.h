// edexo_hud.dll: how bright the game draws its own HUD, for the log. The picture's shader takes it from the game's
// constants itself (overlay.hlsl, Brightness), in the very frame; what it found there is seen nowhere else.
#pragma once
#include <d3d11.h>

// At a draw of a panel that a slot is placed through, its constants still bound: now and then a copy of them is asked
// for, read a few frames later without waiting, and a line written when the brightness has changed.
void GameLightNote(ID3D11DeviceContext* ctx);
void GameLightForgetDevice();

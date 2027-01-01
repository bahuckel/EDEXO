// edexo_hud.dll: when in a frame a HUD slot goes flat onto the screen (`surface = screen`). On foot the game draws no
// cockpit panel to place one through: it finishes its picture, puts it into the swap chain's buffer, and draws the suit's
// HUD over that, element by element. Ours goes in between: on the finished picture, behind the suit's own HUD.
#pragma once
#include <d3d11.h>

// A slot is set there (overlay.cpp, from the settings). False: nothing here is called, and no draw costs anything.
extern volatile bool g_screenWanted;
void ScreenWant(bool on);

// The game set its targets, or they are gone (n = 0).
void ScreenTargets(UINT n, ID3D11RenderTargetView* const* rtv, const ID3D11DepthStencilView* dsv);

// Before each draw of the game's: whether ours goes in now, once a frame, and how large the screen is.
bool ScreenNow(ID3D11DeviceContext* ctx, UINT* w, UINT* h);

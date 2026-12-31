// edexo_hud.dll: EDEXO's pictures put on the graphics card by the thread that receives them.
//
// Handing a picture over from the game's own drawing thread costs that thread up to a millisecond for a large one, in the
// middle of a frame. So the pipe's thread makes a texture of what came as soon as it is there, and the drawing thread
// only has the card copy it into the slot's picture. Where that is not possible (a device that makes textures on one
// thread at a time) nothing is made here, and the drawing thread hands the picture over itself.
#pragma once
#include <d3d11.h>

#include <cstdint>
#include <vector>

struct Ready {
  ID3D11Texture2D* part = nullptr;  // what came; it goes into the slot's picture at x, y
  UINT x = 0, y = 0;
  ID3D11Device* on = nullptr;  // made for this one, which `part` keeps alive: an address to compare with
  // Only with a picture of another size than the one before: the slot's next texture, every mip level, still empty.
  ID3D11Texture2D* whole = nullptr;
  ID3D11ShaderResourceView* view = nullptr;
};

// How a slot's picture is stored: as light, its mips are averaged so (light.h).
DXGI_FORMAT PictureFormat(bool bgra);
// A texture of `w` x `h` with every mip level the card can make itself; false where it cannot.
bool MakeMipTexture(ID3D11Device* dev, UINT w, UINT h, DXGI_FORMAT f, ID3D11Texture2D** tex, ID3D11ShaderResourceView** view);

// The drawing thread: pictures are wanted for this device (asked at every draw of a slot, looked into once).
void ReadyFor(ID3D11Device* dev);
// The device is gone: nothing more is made for it.
void ReadyForget();
// The pipe's thread: `px` (w x h, no gaps between its rows) as a texture, with the slot's next one when `size` is given,
// the whole picture's width and height. False: not made.
bool ReadyMake(const uint8_t* px, UINT w, UINT h, bool bgra, const UINT* size, Ready* out);
void ReadyRelease(std::vector<Ready>& list);

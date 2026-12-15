// edexo_hud.dll: the cockpit panels' geometry, measured (HUD float step B1; docs/spec-hud-float-14122026.md §13).
// On a dump request (a `dump` file beside the log) the next panel draws are written to the log in full: the input
// layout, the vertex and index data they draw, the vertex shader's constant buffers and instance buffer, the viewport.
// That is what drawing a panel of our own at an offset from a game panel is built from. Nothing is changed.
#pragma once
#include <d3d11.h>

#include <cstdint>
#include <vector>

struct DrawArgs {
  const char* kind = "";
  UINT count = 0, instances = 1, start = 0, startInstance = 0;
  INT base = 0;
  bool indexed = false;
};

// Device::CreateInputLayout seen: the layout's elements kept (by the layout's address) for the log.
void GeomRecordLayout(ID3D11InputLayout* layout, const D3D11_INPUT_ELEMENT_DESC* elems, UINT n);

// At a cockpit panel draw (before the game's draw): written in full while a dump round is open, up to 24 a round.
// The panel's vertex shader (by fingerprint) is saved once a round as vs-<fingerprint>.bin beside the log.
void GeomOnPanelDraw(ID3D11Device* dev, ID3D11DeviceContext* ctx, const DrawArgs& a, UINT surfW, UINT surfH, UINT slot,
                     uint64_t vsHash);

// Whether an input layout is the cockpit panels' (slot 0 INSTANCEANDMODELDATAINDEX per instance, slot 1
// PACKEDVERTEXDATAA/B at +0/+16): what the B2 placement reads.
bool GeomLayoutIsPanel(ID3D11InputLayout* layout);

// hooks.cpp: a vertex shader's bytecode by fingerprint.
bool VsCodeOf(uint64_t hash, std::vector<uint8_t>* out);

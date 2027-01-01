// What a pass of ours over a whole target changes of the game's state, but the targets and the blending, which each
// caller knows better: kept before it and put back after it.
#pragma once
#include <d3d11.h>

#include <initializer_list>

struct PassState {
  static constexpr UINT kViews = D3D11_VIEWPORT_AND_SCISSORRECT_OBJECT_COUNT_PER_PIPELINE;
  static constexpr UINT kTextures = 2;  // t0 and t1
  ID3D11InputLayout* il = nullptr;
  D3D11_PRIMITIVE_TOPOLOGY topo = D3D11_PRIMITIVE_TOPOLOGY_UNDEFINED;
  ID3D11VertexShader* vs = nullptr;
  ID3D11HullShader* hs = nullptr;
  ID3D11DomainShader* ds = nullptr;
  ID3D11GeometryShader* gs = nullptr;
  ID3D11PixelShader* ps = nullptr;
  ID3D11ShaderResourceView* srv[kTextures] = {};
  UINT views = kViews;
  D3D11_VIEWPORT view[kViews] = {};
  ID3D11RasterizerState* rs = nullptr;
  ID3D11DepthStencilState* depth = nullptr;
  UINT ref = 0;
  ID3D11Predicate* only = nullptr;  // the game draws the next things only if something was seen: not this
  BOOL onlyIf = FALSE;

  void Keep(ID3D11DeviceContext* c) {
    UINT n = 0;
    c->IAGetInputLayout(&il);
    c->IAGetPrimitiveTopology(&topo);
    c->VSGetShader(&vs, nullptr, &n);
    n = 0;
    c->HSGetShader(&hs, nullptr, &n);
    n = 0;
    c->DSGetShader(&ds, nullptr, &n);
    n = 0;
    c->GSGetShader(&gs, nullptr, &n);
    n = 0;
    c->PSGetShader(&ps, nullptr, &n);
    c->PSGetShaderResources(0, kTextures, srv);
    c->RSGetViewports(&views, view);
    c->RSGetState(&rs);
    c->OMGetDepthStencilState(&depth, &ref);
    c->GetPredication(&only, &onlyIf);
    if (only) c->SetPredication(nullptr, FALSE);
  }

  // Four corners made by `over` from their numbers alone, every pixel by `paint`.
  static void Corners(ID3D11DeviceContext* c, ID3D11VertexShader* over, ID3D11PixelShader* paint, ID3D11RasterizerState* plain,
                      ID3D11DepthStencilState* always, UINT w, UINT h) {
    const D3D11_VIEWPORT all{0, 0, static_cast<float>(w), static_cast<float>(h), 0, 1};
    c->OMSetDepthStencilState(always, 0);
    c->IASetInputLayout(nullptr);
    c->IASetPrimitiveTopology(D3D11_PRIMITIVE_TOPOLOGY_TRIANGLESTRIP);
    c->VSSetShader(over, nullptr, 0);
    c->HSSetShader(nullptr, nullptr, 0);
    c->DSSetShader(nullptr, nullptr, 0);
    c->GSSetShader(nullptr, nullptr, 0);
    c->PSSetShader(paint, nullptr, 0);
    c->RSSetViewports(1, &all);
    c->RSSetState(plain);
  }

  void PutBack(ID3D11DeviceContext* c) {
    c->PSSetShaderResources(0, kTextures, srv);
    c->PSSetShader(ps, nullptr, 0);
    c->GSSetShader(gs, nullptr, 0);
    c->DSSetShader(ds, nullptr, 0);
    c->HSSetShader(hs, nullptr, 0);
    c->VSSetShader(vs, nullptr, 0);
    c->IASetPrimitiveTopology(topo);
    c->IASetInputLayout(il);
    c->RSSetViewports(views, view);
    c->RSSetState(rs);
    c->OMSetDepthStencilState(depth, ref);
    if (only) c->SetPredication(only, onlyIf);
    for (IUnknown* u : std::initializer_list<IUnknown*>{il, vs, hs, ds, gs, ps, srv[0], srv[1], rs, depth, only})
      if (u) u->Release();
  }
};

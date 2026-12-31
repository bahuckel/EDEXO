// Every piece of Direct3D state the game can have set, asked for one by one: a slot's draw must leave all of it as it
// was, the frames in which it is measured too. Included by selftest.cpp inside its namespace.
#pragma once

using StateMap = std::map<std::string, std::vector<uint8_t>>;

StateMap StateOf(ID3D11DeviceContext* c) {
  StateMap all;
  auto put = [&](const std::string& name, const void* p, size_t n) {
    const auto* b = static_cast<const uint8_t*>(p);
    all[name].assign(b, b + n);
  };
  // Objects by their address; the references the getters gave are let go.
  auto objects = [&](const std::string& name, auto** list, size_t n) {
    put(name, list, n * sizeof(*list));
    for (size_t i = 0; i < n; ++i)
      if (list[i]) list[i]->Release();
  };

  ID3D11InputLayout* il = nullptr;
  c->IAGetInputLayout(&il);
  objects("input layout", &il, 1);
  D3D11_PRIMITIVE_TOPOLOGY topology{};
  c->IAGetPrimitiveTopology(&topology);
  put("topology", &topology, sizeof(topology));
  constexpr UINT kVb = D3D11_IA_VERTEX_INPUT_RESOURCE_SLOT_COUNT;
  ID3D11Buffer* vb[kVb] = {};
  UINT strides[kVb] = {}, offsets[kVb] = {};
  c->IAGetVertexBuffers(0, kVb, vb, strides, offsets);
  objects("vertex buffers", vb, kVb);
  put("vertex strides", strides, sizeof(strides));
  put("vertex offsets", offsets, sizeof(offsets));
  ID3D11Buffer* ib = nullptr;
  DXGI_FORMAT ibFormat{};
  UINT ibOffset = 0;
  c->IAGetIndexBuffer(&ib, &ibFormat, &ibOffset);
  objects("index buffer", &ib, 1);
  put("index format", &ibFormat, sizeof(ibFormat));
  put("index offset", &ibOffset, sizeof(ibOffset));

  auto stage = [&](const std::string& name, auto* shader, auto getShader, auto getConstants, auto getResources,
                   auto getSamplers) {
    UINT classes = 0;
    (c->*getShader)(&shader, nullptr, &classes);
    objects(name + " shader", &shader, 1);
    ID3D11Buffer* cb[D3D11_COMMONSHADER_CONSTANT_BUFFER_API_SLOT_COUNT] = {};
    (c->*getConstants)(0, ARRAYSIZE(cb), cb);
    objects(name + " constants", cb, ARRAYSIZE(cb));
    ID3D11ShaderResourceView* srv[D3D11_COMMONSHADER_INPUT_RESOURCE_SLOT_COUNT] = {};
    (c->*getResources)(0, ARRAYSIZE(srv), srv);
    objects(name + " textures", srv, ARRAYSIZE(srv));
    ID3D11SamplerState* samplers[D3D11_COMMONSHADER_SAMPLER_SLOT_COUNT] = {};
    (c->*getSamplers)(0, ARRAYSIZE(samplers), samplers);
    objects(name + " samplers", samplers, ARRAYSIZE(samplers));
  };
  using C = ID3D11DeviceContext;
  stage("vertex", static_cast<ID3D11VertexShader*>(nullptr), &C::VSGetShader, &C::VSGetConstantBuffers,
        &C::VSGetShaderResources, &C::VSGetSamplers);
  stage("hull", static_cast<ID3D11HullShader*>(nullptr), &C::HSGetShader, &C::HSGetConstantBuffers,
        &C::HSGetShaderResources, &C::HSGetSamplers);
  stage("domain", static_cast<ID3D11DomainShader*>(nullptr), &C::DSGetShader, &C::DSGetConstantBuffers,
        &C::DSGetShaderResources, &C::DSGetSamplers);
  stage("geometry", static_cast<ID3D11GeometryShader*>(nullptr), &C::GSGetShader, &C::GSGetConstantBuffers,
        &C::GSGetShaderResources, &C::GSGetSamplers);
  stage("pixel", static_cast<ID3D11PixelShader*>(nullptr), &C::PSGetShader, &C::PSGetConstantBuffers,
        &C::PSGetShaderResources, &C::PSGetSamplers);

  ID3D11Buffer* so[D3D11_SO_BUFFER_SLOT_COUNT] = {};
  c->SOGetTargets(ARRAYSIZE(so), so);
  objects("stream output", so, ARRAYSIZE(so));
  D3D11_VIEWPORT vp[D3D11_VIEWPORT_AND_SCISSORRECT_OBJECT_COUNT_PER_PIPELINE] = {};
  UINT n = ARRAYSIZE(vp);
  c->RSGetViewports(&n, vp);
  put("viewports", vp, n * sizeof(vp[0]));
  D3D11_RECT cut[D3D11_VIEWPORT_AND_SCISSORRECT_OBJECT_COUNT_PER_PIPELINE] = {};
  n = ARRAYSIZE(cut);
  c->RSGetScissorRects(&n, cut);
  put("scissor rects", cut, n * sizeof(cut[0]));
  ID3D11RasterizerState* rs = nullptr;
  c->RSGetState(&rs);
  objects("rasterizer", &rs, 1);
  ID3D11RenderTargetView* rtv[D3D11_SIMULTANEOUS_RENDER_TARGET_COUNT] = {};
  ID3D11DepthStencilView* dsv = nullptr;
  c->OMGetRenderTargets(ARRAYSIZE(rtv), rtv, &dsv);
  objects("targets", rtv, ARRAYSIZE(rtv));
  objects("depth target", &dsv, 1);
  ID3D11BlendState* blend = nullptr;
  float factor[4] = {};
  UINT mask = 0, ref = 0;
  c->OMGetBlendState(&blend, factor, &mask);
  objects("blending", &blend, 1);
  put("blend factor", factor, sizeof(factor));
  put("sample mask", &mask, sizeof(mask));
  ID3D11DepthStencilState* depth = nullptr;
  c->OMGetDepthStencilState(&depth, &ref);
  objects("depth test", &depth, 1);
  put("stencil reference", &ref, sizeof(ref));
  return all;
}

// `draw` makes one panel draw of the game's with a slot after it, `bind` the state for it. Over a second, so that the
// slot is measured more than once in it.
template <typename Bind, typename Draw>
void StateTest(ID3D11Device* dev, ID3D11DeviceContext* ctx, Bind bind, Draw draw, bool over = false) {
  const float zero[16] = {};
  ID3D11Buffer* odd = MakeBuffer(dev, D3D11_BIND_CONSTANT_BUFFER, zero, sizeof(zero));
  D3D11_SAMPLER_DESC sd{};
  sd.Filter = D3D11_FILTER_MIN_MAG_MIP_POINT;
  sd.AddressU = sd.AddressV = sd.AddressW = D3D11_TEXTURE_ADDRESS_WRAP;
  ID3D11SamplerState* sampler = nullptr;
  dev->CreateSamplerState(&sd, &sampler);
  D3D11_BLEND_DESC bd{};
  bd.IndependentBlendEnable = TRUE;
  bd.RenderTarget[0].RenderTargetWriteMask = D3D11_COLOR_WRITE_ENABLE_ALL;
  if (over) {  // laid over what is there, as the game's panels are
    bd.RenderTarget[0].BlendEnable = TRUE;
    bd.RenderTarget[0].SrcBlend = bd.RenderTarget[0].SrcBlendAlpha = D3D11_BLEND_ONE;
    bd.RenderTarget[0].DestBlend = bd.RenderTarget[0].DestBlendAlpha = D3D11_BLEND_INV_SRC_ALPHA;
    bd.RenderTarget[0].BlendOp = bd.RenderTarget[0].BlendOpAlpha = D3D11_BLEND_OP_ADD;
  }
  ID3D11BlendState* blend = nullptr;
  dev->CreateBlendState(&bd, &blend);
  D3D11_DEPTH_STENCIL_DESC dd{};
  dd.DepthFunc = D3D11_COMPARISON_ALWAYS;
  dd.StencilEnable = TRUE;
  dd.FrontFace = dd.BackFace = {D3D11_STENCIL_OP_KEEP, D3D11_STENCIL_OP_KEEP, D3D11_STENCIL_OP_KEEP, D3D11_COMPARISON_ALWAYS};
  ID3D11DepthStencilState* depth = nullptr;
  dev->CreateDepthStencilState(&dd, &depth);
  Check(odd && sampler && blend && depth, "the game's state: the test's own objects");

  int draws = 0;
  std::string changed;
  for (const ULONGLONG t1 = GetTickCount64(); GetTickCount64() - t1 < 1300; Sleep(20)) {
    bind();
    ID3D11Buffer* const constants[2] = {odd, odd};
    ID3D11SamplerState* const samplers[2] = {sampler, sampler};
    const float factor[4] = {0.1f, 0.2f, 0.3f, 0.4f};
    const D3D11_RECT cuts[2] = {{1, 2, 200, 201}, {3, 4, 5, 6}};
    ctx->PSSetConstantBuffers(0, 2, constants);
    ctx->GSSetConstantBuffers(0, 2, constants);
    ctx->PSSetSamplers(0, 2, samplers);
    ctx->OMSetBlendState(blend, factor, 0x0FFFFFFF);
    ctx->OMSetDepthStencilState(depth, 5);
    ctx->RSSetScissorRects(2, cuts);
    const StateMap before = StateOf(ctx);
    draw();
    const StateMap after = StateOf(ctx);
    ++draws;
    for (const auto& [name, was] : before)
      if (after.at(name) != was && changed.find(name) == std::string::npos) changed += name + "; ";
  }
  std::printf("the game's state: %d draws; changed: %s\n", draws, changed.empty() ? "nothing" : changed.c_str());
  Check(draws > 20 && changed.empty(), "the game's state: all of it as it was after a slot's draw and its measurements");
  ctx->ClearState();
  for (IUnknown* o : {static_cast<IUnknown*>(odd), static_cast<IUnknown*>(sampler), static_cast<IUnknown*>(blend),
                      static_cast<IUnknown*>(depth)})
    if (o) o->Release();
}

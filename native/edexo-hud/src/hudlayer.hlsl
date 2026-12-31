// edexo_hud.dll: the game's cockpit HUD, drawn into a layer of its own, laid over the scene (hudlayer.h).
// Compiled by build.mjs with fxc (kLayerPs); the vertices are overlay.hlsl's.
Texture2D<float4> layer : register(t0);  // colour multiplied by its alpha; alpha: how much of the scene it covers

float4 PsLayer(float4 pos : SV_Position) : SV_Target {
  const float4 hud = layer.Load(int3(pos.xy, 0));
  if (!any(hud)) discard;  // most of the screen
  return hud;
}

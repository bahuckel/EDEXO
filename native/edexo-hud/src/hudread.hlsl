// edexo_hud.dll: a part of the game's picture on its way to EDEXO's reader (hudread.h). Compiled by build.mjs with fxc
// (kReadPs); the vertices are overlay.hlsl's.
Texture2D<float4> after : register(t0);   // the part with the game's HUD on it
Texture2D<float4> before : register(t1);  // the same before the HUD was drawn; nothing bound: not asked for

// Light of any strength to 0..1: bright figures keep their edges, where a cut at 1 would melt them together.
float3 Curve(float3 light) {
  const float3 l = min(max(light, 0), 60000);
  const float3 t = l / (1 + l);
  return t <= 0.0031308 ? 12.92 * t : 1.055 * pow(t, 1 / 2.4) - 0.055;
}

float4 PsRead(float4 pos : SV_Position) : SV_Target {
  const int3 at = int3(pos.xy, 0);
  const float3 a = after.Load(at).rgb;
  const float3 hud = max(a - before.Load(at).rgb, 0);
  return float4(Curve(a), Curve(max(hud.r, max(hud.g, hud.b))).x);
}

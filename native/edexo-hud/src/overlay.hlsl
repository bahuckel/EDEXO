// edexo_hud.dll: EDEXO's picture drawn into an area of a cockpit panel's surface texture. The viewport is the area; four vertices from SV_VertexID make a strip.
// Compiled by build.mjs with fxc into headers (kOverlayVs, kOverlayPs).

struct VsOut {
  float4 pos : SV_Position;
  float2 uv : TEXCOORD0;
};

VsOut VsMain(uint id : SV_VertexID) {
  VsOut o;
  float2 t = float2(id & 1, (id >> 1) & 1);  // (0,0) (1,0) (0,1) (1,1)
  o.pos = float4(t.x * 2 - 1, 1 - t.y * 2, 0, 1);
  o.uv = t;
  return o;
}

Texture2D picture : register(t0);
Texture2D<float4> hud : register(t1);  // the game's own HUD so far, on nothing (hudlayer.h); only with edge.w
SamplerState linearClamp : register(s0);
// x: brightness (colour times), y: opacity, z: 1 when the picture's colour is already multiplied by its alpha,
// w: 1 when the target holds linear light (the game's 3D scene: a float or sRGB target). The picture is read as light
// (its view is sRGB, light.h), so for any other target it is turned back into screen colours.
// edge: x 1 = the green dotted outline of the HUD slot being edited (owner 2026-12-15: "maybe marked with a green
// dotted line so you know which one you are going to edit"), y = the picture's cut (its v at the bottom edge),
// z = the shadow behind the picture, 0 (none) .. 1 (owner 2026-12-18: "Bright backgrounds make the d3d11 HUD a bit
// unreadable ... a semi-transparent shadow behind the panel ... it's how the game does it"): black under the whole
// quad at that alpha, soft over its last kShadowPx pixels, the picture drawn over it. w = 1: behind the game's HUD.
// light.x: 1 = as bright as the game's own HUD, whatever look.x says.
// The radar's sweep (overlay.cpp Sweep), none with sweepW.w 0: the xyz are the rows from the picture (x, y in its widths,
// 1) to the radar's own x, y and w; sweepX.w and sweepY.w the cosine and sine of its turn; sweepW.w how solid it is at the
// rim; sweepColour its screen colour, w the picture's height by its width.
cbuffer Look : register(b0) { float4 look; float4 edge; float4 light; float4 sweepX; float4 sweepY; float4 sweepW; float4 sweepColour; };

// What the game's draw of this panel left bound: the constants all its shaders share, and the panel's own.
cbuffer Shared : register(b1) { float4 shared_[91]; };
cbuffer Panel : register(b2) { float4 panel[9]; };

static const float kOutlinePx = 4.0;  // thickness, in screen pixels
static const float kDashPx = 8.0;     // dashes and gaps
static const float kShadowPx = 10.0;  // the shadow's soft edge, in screen pixels

float3 ScreenOf(float3 light) { return light <= 0.0031308 ? light * 12.92 : 1.055 * pow(abs(light), 1 / 2.4) - 0.055; }

float3 LightOf(float3 s) { return s <= 0.04045 ? s / 12.92 : pow(abs(s + 0.055) / 1.055, 2.4); }

// The picture's colour (light, multiplied by its alpha) with the sweep over it, as the page draws it (hud.css
// .minimap-sweep): the quarter right of the top, clear on its upright edge, turned clockwise. Mixed as screen colours,
// as a browser does: as light it would be far brighter.
float4 WithSweep(float4 c, float2 uv) {
  const float3 at = float3(uv.x, uv.y * sweepColour.w, 1);
  const float2 p = float2(dot(sweepX.xyz, at), dot(sweepY.xyz, at)) / dot(sweepW.xyz, at);
  const float2 q = float2(p.x * sweepX.w + p.y * sweepY.w, p.y * sweepX.w - p.x * sweepY.w);
  const float px = max(max(length(ddx(p)), length(ddy(p))), 1e-6);  // a screen pixel here: its edges are soft over one
  const float a = sweepW.w * saturate(q.x) * saturate(0.5 - q.y / px) * saturate(0.5 + (1 - length(q)) / px);
  if (a <= 0) return c;
  const float3 under = c.a > 0 ? ScreenOf(saturate(c.rgb / c.a)) : 0;
  const float all = a + c.a * (1 - a);
  return float4(LightOf((sweepColour.rgb * a + under * c.a * (1 - a)) / all) * all, all);
}

// How bright the panel's own shader draws white, in the light of the scene: the panel's gain and tint, the brightness set
// in the game (row 84), and what it makes up for its exposure with (61, 90), which it applies to the finished frame, this
// picture with it. The shared constants are known by the rows around the HUD's colour matrix, as in guicolour.cpp; without
// them, and in a target of screen colours, look.x.
float Brightness() {
  const float4 a = shared_[82], b = shared_[88], c = shared_[89];
  if (light.x > 0.5 && look.w > 0.5 && all(a == float4(0, 0, 0, -1)) && all(b == float4(0, 0, 0, 1)) && !any(c)) {
    const float3 tint = panel[8].rgb;
    const float game = panel[0].x * max(tint.r, max(tint.g, tint.b)) * shared_[84].z * shared_[61].y * shared_[90].y;
    if (game > 0 && game < 10000) return game;
  }
  return look.x;
}

float4 PsMain(VsOut i) : SV_Target {
  // how far this pixel is from the quad's nearest edge, in screen pixels (the picture's own size does not matter)
  const float2 w = max(fwidth(i.uv), 1e-6);
  const float d = min(min(i.uv.x, 1.0 - i.uv.x) / w.x, min(i.uv.y, edge.y - i.uv.y) / w.y);
  if (edge.x > 0.5) {
    const float2 px = floor(i.pos.xy);
    if (d < kOutlinePx && fmod(px.x + px.y, 2.0 * kDashPx) < kDashPx) {
      float3 g = float3(0.15, 1.0, 0.3);
      if (look.w > 0.5) g = pow(g, 2.2);
      return float4(g, 1.0);  // opaque: both blends (straight and premultiplied) give the colour itself
    }
  }
  float4 c = picture.Sample(linearClamp, i.uv);
  if (sweepW.w > 0) c = WithSweep(c, i.uv);
  if (look.w < 0.5) {
    if (look.z > 0.5) c.rgb = c.a > 0.0 ? ScreenOf(saturate(c.rgb / c.a)) * c.a : 0.0;
    else c.rgb = ScreenOf(saturate(c.rgb));
  }
  c.rgb *= Brightness();
  // Premultiplied from here (the picture over the shadow: black adds no colour, only cover).
  float4 p = look.z > 0.5 ? c : float4(c.rgb * c.a, c.a);
  const float sh = edge.z * saturate(d / kShadowPx);
  p.a += sh * (1.0 - p.a);
  // The quad's own edge fades over its last pixel instead of a stair step (owner 2026-12-15: aliasing).
  p *= look.y * saturate(d);
  // Behind the game's HUD H, which is on the scene S already (the target holds H + S (1 - Ha)). Wanted: the picture p on
  // the scene, H on that = H + p (1 - Ha) + S (1 - pa)(1 - Ha). The blend keeps target x (1 - pa); the rest is this.
  if (edge.w > 0.5) {
    const float4 h = hud.Load(int3(i.pos.xy, 0));
    return float4(p.rgb * saturate(1.0 - h.a) + h.rgb * p.a, p.a);
  }
  if (look.z > 0.5) return p;  // the premultiplied blend
  return float4(p.a > 0.0 ? p.rgb / p.a : 0.0, p.a);
}

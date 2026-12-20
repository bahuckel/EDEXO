// edexo_hud.dll P2: EDEXO's picture drawn into an area of a cockpit panel's surface texture (HUD float, owner test
// only; docs/spec-hud-float-14122026.md §13). The viewport is the area; four vertices from SV_VertexID make a strip.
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
SamplerState linearClamp : register(s0);
// x: brightness (colour times), y: opacity, z: 1 when the picture's colour is already multiplied by its alpha,
// w: 1 when the target holds linear light (the game's 3D scene: a float or sRGB target), so the picture's screen
// colours are turned linear first (else mid-tones come out too bright and too saturated, owner 2026-12-14).
// edge: x 1 = the green dotted outline of the HUD slot being edited (owner 2026-12-15: "maybe marked with a green
// dotted line so you know which one you are going to edit"), y = the picture's cut (its v at the bottom edge),
// z = the shadow behind the picture, 0 (none) .. 1 (owner 2026-12-18: "Bright backgrounds make the d3d11 HUD a bit
// unreadable ... a semi-transparent shadow behind the panel ... it's how the game does it"): black under the whole
// quad at that alpha, soft over its last kShadowPx pixels, the picture drawn over it.
cbuffer Look : register(b0) { float4 look; float4 edge; };

static const float kOutlinePx = 4.0;  // thickness, in screen pixels
static const float kDashPx = 8.0;     // dashes and gaps
static const float kShadowPx = 10.0;  // the shadow's soft edge, in screen pixels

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
  if (look.w > 0.5) {
    if (look.z > 0.5) c.rgb = c.a > 0.0 ? pow(saturate(c.rgb / c.a), 2.2) * c.a : 0.0;
    else c.rgb = pow(saturate(c.rgb), 2.2);
  }
  c.rgb *= look.x;
  // Premultiplied from here (the picture over the shadow: black adds no colour, only cover).
  float4 p = look.z > 0.5 ? c : float4(c.rgb * c.a, c.a);
  const float sh = edge.z * saturate(d / kShadowPx);
  p.a += sh * (1.0 - p.a);
  // The quad's own edge fades over its last pixel instead of a stair step (owner 2026-12-15: aliasing).
  p *= look.y * saturate(d);
  if (look.z > 0.5) return p;  // the premultiplied blend
  return float4(p.a > 0.0 ? p.rgb / p.a : 0.0, p.a);
}

// The skin's shadow (overlay.cpp DrawSkin, owner 2026-12-20 "shadows behind"): black whose cover is the game's own
// cover (its surface at t1) spread over a soft disc, drawn under the game's pixels. look.x: strength 0..1, look.y: the
// reach in the surface's pixels; edge.xy: one pixel in uv.
Texture2D gameSurface : register(t1);

float4 PsShadow(VsOut i) : SV_Target {
  float a = 0.0, wsum = 0.0;
  [unroll] for (int y = -3; y <= 3; ++y) {
    [unroll] for (int x = -3; x <= 3; ++x) {
      const float r2 = float(x * x + y * y);
      if (r2 > 10.0) continue;
      const float w = exp(-r2 / 6.0);
      a += gameSurface.SampleLevel(linearClamp, i.uv + float2(x, y) * (look.y / 3.0) * edge.xy, 0).a * w;
      wsum += w;
    }
  }
  // thin text covers little of the disc: lifted so a line of text gets a whole halo, not a faint one
  const float cover = saturate(a / wsum * 3.0) * look.x;
  return float4(0.0, 0.0, 0.0, cover);
}

// The skin's live plates (overlay.cpp DrawSkin, owner 2026-12-20: fixed plates were "all over the place"). The game's
// cover is read from the copy's smaller levels (t3, made by GenerateMips from the game's pixels alone): a level's texel
// is the average cover of a block, so a little text in a block gives a plate over all of it, and the bilinear read
// rounds its outline. pp.x: the level, pp.y: gain, pp.z: grid spacing in px (0 none), pp.w: the surface's width.
// Colours r g b a, straight; the result is premultiplied, drawn under the game's pixels.
Texture2D coverLevels : register(t3);
cbuffer Plate : register(b1) { float4 plateCol; float4 edgeCol; float4 glowCol; float4 gridCol; float4 pp; };

float4 Over(float4 top, float4 under) { return top + under * (1.0 - top.a); }
float4 Pre(float4 c, float k) { return float4(c.rgb * c.a * k, c.a * k); }

float4 PsPlate(VsOut i) : SV_Target {
  // the level read five times (middle and four corners 3/4 of its texel away): a softer outline, no 16 px steps
  uint w0, h0, n0;
  coverLevels.GetDimensions(0, w0, h0, n0);
  const float2 o = 0.75 * exp2(pp.x) / float2(w0, h0);
  const float cover = (coverLevels.SampleLevel(linearClamp, i.uv, pp.x).a * 2.0 +
                       coverLevels.SampleLevel(linearClamp, i.uv + float2(o.x, o.y), pp.x).a +
                       coverLevels.SampleLevel(linearClamp, i.uv + float2(-o.x, o.y), pp.x).a +
                       coverLevels.SampleLevel(linearClamp, i.uv + float2(o.x, -o.y), pp.x).a +
                       coverLevels.SampleLevel(linearClamp, i.uv + float2(-o.x, -o.y), pp.x).a) / 6.0;
  const float v = saturate(cover * pp.y);
  const float g = saturate(coverLevels.SampleLevel(linearClamp, i.uv, pp.x + 1.0).a * pp.y * 0.7);
  const float plate = smoothstep(0.40, 0.60, v);
  const float rim = smoothstep(0.22, 0.42, v) * (1.0 - smoothstep(0.50, 0.68, v));
  const float glow = g * (1.0 - plate);
  float gridLine = 0.0;
  if (pp.z > 0.0) {
    const float2 px = i.uv * float2(pp.w, pp.w * float(h0) / float(w0));
    const float2 f = abs(frac(px / pp.z + 0.5) - 0.5) * pp.z;
    gridLine = 1.0 - smoothstep(0.4, 1.1, min(f.x, f.y));
  }
  float4 c = Pre(glowCol, glow);
  c = Over(Pre(plateCol, plate), c);
  c = Over(Pre(gridCol, gridLine * plate), c);
  c = Over(Pre(edgeCol, rim), c);
  return c;
}

// The interior (overlay.cpp DrawCards, owner 2026-12-20): the game's surface (t1) copied pixel for pixel, blanked inside
// this surface's hide areas (uv x0 y0 x1 y1, `count` of them), recoloured by the matrix elsewhere (rows as the game's
// GUIColour: out = r * row0 + g * row1 + b * row2; the colour is premultiplied and the matrix linear, so alpha is kept).
Texture2D cardsGame : register(t1);
cbuffer Cards : register(b1) { float4 hideArea[8]; float4 tintRow[3]; float4 cardsCount; };

float4 PsCards(VsOut i) : SV_Target {
  const int n = (int)cardsCount.x;
  [loop] for (int k = 0; k < n; ++k) {
    const float4 a = hideArea[k];
    if (i.uv.x >= a.x && i.uv.x <= a.z && i.uv.y >= a.y && i.uv.y <= a.w) return float4(0.0, 0.0, 0.0, 0.0);
  }
  const float4 c = cardsGame.Load(int3(i.pos.xy, 0));
  if (cardsCount.y > 1.5) {
    // recolour: hue between red (0) and yellow (1) as (g - b) / (r - b); the HUD orange sits near 0.42, its red warnings
    // at 0, its brightest yellow text near 0.9. Orange-ish and saturated -> the colour (tintRow[0], brightest channel 1)
    // at the pixel's own brightness.
    const float a = max(c.a, 1e-4);
    float3 st = saturate(c.rgb / a);
    const float mx = max(st.r, max(st.g, st.b)), mn = min(st.r, min(st.g, st.b));
    float w = 0.0;
    if (st.r >= st.g && st.g >= st.b && mx - mn > 0.04) {
      const float h = (st.g - st.b) / (st.r - st.b);
      const float sat = (mx - mn) / mx;
      w = smoothstep(0.10, 0.22, h) * (1.0 - smoothstep(0.78, 0.92, h)) * smoothstep(0.25, 0.55, sat);
    }
    st = lerp(st, tintRow[0].rgb * mx, w);
    return float4(st * c.a, c.a);
  }
  if (cardsCount.y < 0.5) return c;
  const float3 rgb = c.r * tintRow[0].rgb + c.g * tintRow[1].rgb + c.b * tintRow[2].rgb;
  return float4(min(saturate(rgb), c.a), c.a);
}

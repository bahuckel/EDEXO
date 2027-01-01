/**
 * The 3D map's shaders (GLSL 3, WebGL 2). Positions arrive quantised (Int16) and are dequantised on
 * the GPU; systems are summed additively into a half-float buffer, then tone-mapped onto the screen so
 * the Bubble and the core stay coloured instead of burning to white (G0's finding).
 *
 * Game space → three space: (x, y, z) → (x, y, -z). The game's +z (toward the core) is three's -z.
 */
import { STAR_LOOKS, starCode } from "@shared/starLook";

const pointCommon = /* glsl */ `
  uniform float uSize;       // light years a point stands for, before clamping
  uniform float uViewH;      // drawing-buffer height, px
  uniform float uIntensity;
  uniform float uMode;       // 0 evidence, 1 species count, 2 value, 3 main star
  uniform float uMinValue;   // G5: systems worth less (100 k CR units) are not drawn
  uniform float uMinSize;    // G5: with a floor, the few left are drawn bigger (px)
  uniform float uFilter;     // the Filter drawer (2026-10-04): 0 off, 1 dim the rest, 2 hide the rest
  uniform float uMatchBoost; // light for the systems that match, which may be few
  in float aTiers;
  in float aSpecies;
  in float aValue;           // 100 k CR units
  in float aMatch;           // 1 when the system passes the filter
  in float aStar;            // its main star (shared/starLook.ts); 0 until the star classes arrive
  uniform vec3 uStarColour[${STAR_LOOKS.length}];
  uniform vec2 uStarSize[${STAR_LOOKS.length}]; // size and light, a star like the Sun = 1
  uniform float uMaxStar;    // the largest star drawn, px
  uniform float uFocus;      // how far the camera's target is, ly
  uniform float uStarPx;     // a star like the Sun there, px
  uniform float uDepth;      // how fast stars fade behind it: 2 as light does, 0 not at all
  out vec3 vColor;
  flat out float vStar;      // its class, or -1 when it is drawn as a plain dot
  flat out float vPx;        // its size, px

  vec3 colourFor(float t, float sp) {
    if (uMode > 1.5) {
      // Value, on a log scale: 100 k → dim blue, 10 M → teal, 100 M → amber, 1 bn+ → white-gold.
      float k = clamp(log(max(aValue, 1.0)) / log(10000.0), 0.0, 1.0);
      vec3 lo = mix(vec3(0.16, 0.2, 0.5), vec3(0.25, 0.85, 0.8), smoothstep(0.0, 0.5, k));
      return mix(lo, vec3(1.0, 0.8, 0.4), smoothstep(0.5, 1.0, k));
    }
    if (uMode < 0.5) {
      bool dss = mod(floor(t / 2.0), 2.0) > 0.5;
      bool codex = mod(floor(t / 4.0), 2.0) > 0.5;
      // Mapped (DSS) teal, codex-logged amber, signals only violet.
      return dss ? vec3(0.25, 0.85, 0.8) : codex ? vec3(1.0, 0.62, 0.2) : vec3(0.55, 0.45, 0.95);
    }
    float k = clamp(sp / 8.0, 0.0, 1.0);
    return mix(vec3(0.2, 0.3, 0.75), vec3(1.0, 0.93, 0.8), k);
  }

  /** Not drawn: outside the picture. */
  void skip() {
    gl_Position = vec4(2.0, 2.0, 2.0, 1.0);
    gl_PointSize = 0.0;
    vColor = vec3(0.0);
    vStar = -1.0;
    vPx = 0.0;
  }

  void emit(vec3 g) {
    if (aValue < uMinValue || (uFilter > 1.5 && aMatch < 0.5)) {
      skip();
      return;
    }
    vec4 mv = modelViewMatrix * vec4(g.x, g.y, -g.z, 1.0);
    gl_Position = projectionMatrix * mv;
    vStar = -1.0;
    if (uMode > 2.5) {
      bool giant = aStar > 31.5;
      int cls = int(aStar + 0.5) - (giant ? 32 : 0);
      // Systems the source gave neither a name nor a place all stand at 0, 0, 0: together they would be one white disc.
      if (cls == 0 && dot(g, g) < 1.0) {
        skip();
        return;
      }
      vec2 look = uStarSize[cls];
      // A giant somewhere in the system: by the letter alone a red giant would be drawn as a red dwarf.
      if (giant) look = max(look, vec2(1.9, 1.4));
      // In perspective, as stars stand in the sky: one nearer than the camera's target bigger, one behind it smaller
      // and fainter, so a crowd of distant ones is a haze behind the near ones and not a wall.
      float rel = uFocus / -mv.z;
      // Where all are as small as they get, the big ones stay a little bigger: they are what gives the crowd its sparkle.
      gl_PointSize = clamp(uStarPx * look.x * pow(rel, 0.7), uMinSize * max(1.0, look.x), uMaxStar);
      float light = clamp(pow(rel, uDepth), 0.05, 1.6);
      vColor = uStarColour[cls] * (look.y * light * uIntensity);
      vStar = float(cls);
    } else {
      gl_PointSize = clamp(uSize * uViewH * 2.0 / -mv.z, uMinSize, 9.0);
      vColor = colourFor(aTiers, aSpecies) * uIntensity;
    }
    if (uFilter > 0.5) {
      // The ones that have it brighter and never smaller than 3.5 px; the rest a faint haze.
      if (aMatch > 0.5) {
        gl_PointSize = max(gl_PointSize, 3.5);
        vColor *= uMatchBoost;
      } else {
        vColor *= 0.06;
      }
    }
    vPx = gl_PointSize;
  }
`;

/** The whole-galaxy overview; hides its points where a close-up tile has landed. */
export const overviewVertex = /* glsl */ `
  uniform vec3 uMin;
  uniform vec3 uStep;
  uniform sampler2D uMask;
  uniform float uMaskOn;
  uniform vec3 uGridOrigin;
  uniform float uCellSize;
  uniform vec3 uCellMin;
  uniform vec3 uCellDims;
  ${pointCommon}
  void main() {
    vec3 g = uMin + (position + 32768.0) * uStep;
    if (uMaskOn > 0.5) {
      vec3 c = floor((g - uGridOrigin) / uCellSize) - uCellMin;
      if (all(greaterThanEqual(c, vec3(0.0))) && all(lessThan(c, uCellDims))) {
        float m = texelFetch(uMask, ivec2(int(c.x), int(c.y * uCellDims.z + c.z)), 0).r;
        if (m > 0.5) {
          skip();
          return;
        }
      }
    }
    emit(g);
  }
`;

/** One close-up tile: positions inside its 1,280 ly cube. */
export const tileVertex = /* glsl */ `
  uniform vec3 uCellMinLy;
  uniform float uTileStep;
  ${pointCommon}
  void main() {
    emit(uCellMinLy + (position + 32768.0) * uTileStep);
  }
`;

/**
 * A system: a soft dot, or with "Colour by: Star" a star. A small one is a dot of the star's colour; with room for it a
 * core that burns white and a glow in the star's colour. The hottest get the rays a lens gives them, a neutron star its
 * two jets, a black hole a ring of light round nothing.
 */
export const pointFragment = /* glsl */ `
  in vec3 vColor;
  flat in float vStar;
  flat in float vPx;
  out vec4 outColor;
  void main() {
    vec2 c = gl_PointCoord - 0.5;
    float r = length(c);
    if (r > 0.5) discard;
    float soft = smoothstep(0.5, 0.3, r);
    if (vStar < -0.5 || vPx < 4.0) {
      outColor = vec4(vColor * soft, 1.0);
      return;
    }
    vec2 p = c * vPx;                         // px from the middle
    float at = length(p);
    float rim = (1.0 - 2.0 * r) * (1.0 - 2.0 * r);
    float wide = max(1.1, vPx * 0.06);
    float core = exp(-at * at / (wide * wide));
    float glow = rim * 0.75 / (1.0 + 20.0 * r * r);
    float show = smoothstep(12.0, 24.0, vPx); // rays and jets only with room for them
    if (vStar == ${starCode("H")}.0) {
      float hole = vPx * 0.15;
      float off = (at - hole) / max(0.8, vPx * 0.035);
      core = exp(-off * off);
      glow *= smoothstep(hole * 0.6, hole, at);
    } else if (vStar == ${starCode("N")}.0) {
      vec2 j = vec2(p.x * 0.94 - p.y * 0.34, p.x * 0.34 + p.y * 0.94);
      float beam = j.x / (0.6 + abs(j.y) * 0.12);
      glow += exp(-beam * beam) * rim * 1.1 * show;
    } else if (vStar == ${starCode("O")}.0 || vStar == ${starCode("B")}.0 || vStar == ${starCode("W")}.0) {
      vec2 q = p * p * 1.4;
      glow += (exp(-q.x) + exp(-q.y)) * rim * rim * 0.45 * show;
    }
    // The core's light goes towards white, as a bright light's does; the glow keeps the star's colour.
    float peak = max(vColor.r, max(vColor.g, vColor.b));
    vec3 star = mix(vColor, vec3(peak), 0.55) * core * 2.8 + vColor * glow;
    outColor = vec4(mix(vColor * soft, star, smoothstep(4.0, 8.0, vPx)), 1.0);
  }
`;

export const compositeVertex = /* glsl */ `
  out vec2 vUv;
  void main() {
    vUv = uv;
    gl_Position = vec4(position.xy, 0.0, 1.0);
  }
`;

/**
 * 1 − e^(−exposure × density): dense areas saturate smoothly, faint ones stay visible. For the stars from afar a curve
 * that takes far longer to fill and keeps the colour, or the core and the Bubble are one white patch.
 */
export const compositeFragment = /* glsl */ `
  uniform sampler2D tAccum;
  uniform float uExposure;
  uniform float uLong;       // how much of the long curve, 0 to 1
  in vec2 vUv;
  out vec4 outColor;
  void main() {
    vec3 a = texture(tAccum, vUv).rgb * uExposure;
    vec3 quick = vec3(1.0) - exp(-a);
    float most = max(max(a.r, a.g), max(a.b, 1e-6));
    float full = 1.0 - pow(1.0 + 1.5 * most, -0.6);
    vec3 slow = mix(a / most, vec3(1.0), 0.45 * full * full) * full;
    outColor = vec4(mix(quick, slow, uLong), 1.0);
  }
`;

/**
 * Group rings and markers: drawn after the tone-mapped points, crisp, with normal blending.
 * Size grows with the log of the count; colour says how valuable the best system inside is.
 */
export const ringVertex = /* glsl */ `
  uniform float uPixelRatio;
  uniform float uBase;
  in float aCount;
  in float aTop;
  in float aHot;
  out vec3 vColor;
  out float vHot;
  void main() {
    vec4 mv = modelViewMatrix * vec4(position, 1.0);
    gl_Position = projectionMatrix * mv;
    float s = uBase > 0.0 ? uBase : clamp(10.0 + 5.0 * log(max(aCount, 1.0)) / log(10.0), 10.0, 34.0);
    gl_PointSize = s * uPixelRatio;
    // Best system inside, 100 k CR units: under 1 M grey, under 10 M teal, under 50 M amber, then gold.
    vColor = aTop < 10.0 ? vec3(0.62, 0.66, 0.74)
      : aTop < 100.0 ? vec3(0.3, 0.86, 0.8)
      : aTop < 500.0 ? vec3(1.0, 0.62, 0.22)
      : vec3(1.0, 0.86, 0.35);
    vHot = aHot;
  }
`;

export const ringFragment = /* glsl */ `
  in vec3 vColor;
  in float vHot;
  out vec4 outColor;
  void main() {
    float r = length(gl_PointCoord - 0.5);
    if (r > 0.5) discard;
    float ring = smoothstep(0.34, 0.4, r) * (1.0 - smoothstep(0.46, 0.5, r));
    float fill = 0.1 + 0.18 * vHot;
    float a = max(ring * (0.75 + 0.25 * vHot), fill * (1.0 - smoothstep(0.38, 0.42, r)));
    outColor = vec4(mix(vColor, vec3(1.0), 0.35 * vHot), a);
  }
`;

/**
 * Marker layers (G3): the commander's systems, codex dots, the sites. Solid dots with a dark rim so they read
 * over the brightest part of the galaxy; colour and size per marker. With "Colour by: Star" they are stars like the
 * systems round them, in their layer's colour.
 */
export const markerVertex = /* glsl */ `
  uniform float uPixelRatio;
  uniform float uMarkerScale;
  uniform float uMarkerStars; // 0: dots; else stars, and how much of their glow: 1 close in
  in vec3 aColor;
  in float aSize;
  out vec3 vColor;
  out float vRim;
  flat out vec2 vStar;        // the star's own size, px, and how many times that the sprite is; 0 for a dot
  void main() {
    vec4 mv = modelViewMatrix * vec4(position, 1.0);
    gl_Position = projectionMatrix * mv;
    float s = max(2.0, aSize * uMarkerScale);
    bool star = uMarkerStars > 0.0;
    vStar = star ? vec2(s * uPixelRatio, 1.0 + 2.2 * uMarkerStars) : vec2(0.0, 1.0);
    gl_PointSize = s * uPixelRatio * vStar.y;
    vColor = aColor;
    // A dark rim only when the dot is big enough to carry one: from afar thousands of rimmed dots
    // along a route read as a thick black line (G3).
    vRim = s >= 5.0 ? 1.0 : 0.0;
  }
`;

/**
 * As a star: a core that burns white, a glow in its colour and the four rays of a lens, which tell it from the systems
 * round it. Laid over what is there, never added to it: thousands on one spot stay their colour instead of burning to
 * white. From further out the glow goes, or they run together.
 */
export const markerFragment = /* glsl */ `
  in vec3 vColor;
  in float vRim;
  flat in vec2 vStar;
  out vec4 outColor;
  void main() {
    vec2 c = gl_PointCoord - 0.5;
    float r = length(c);
    if (r > 0.5) discard;
    if (vStar.x > 0.0) {
      vec2 p = c * vStar.x * vStar.y;
      float at = length(p);
      float near = (vStar.y - 1.0) / 2.2;
      float rim = (1.0 - 2.0 * r) * (1.0 - 2.0 * r);
      float wide = vStar.x * 0.3;
      float body = 1.0 - smoothstep(wide - 0.6, wide + 0.7, at);
      float hot = exp(-at * at / (wide * wide * 0.5)) * mix(0.35, 0.85, near);
      vec2 q = p * p * 1.3;
      float light = rim * 0.6 + (exp(-q.x) + exp(-q.y)) * (1.0 - 2.0 * r) * 0.75;
      float lit = max(body, min(1.0, light) * near);
      // Further out a dark edge in the glow's place keeps neighbours apart.
      float a = max(lit, vRim * (1.0 - near) * 0.6 * (1.0 - smoothstep(0.36, 0.5, r)));
      outColor = vec4(mix(vColor, vec3(1.0), hot) * lit / max(a, 1e-3), a);
      return;
    }
    bool rim = vRim > 0.5 && r > 0.36;
    outColor = vec4(rim ? vec3(0.02, 0.02, 0.04) : vColor, rim ? 0.85 : 1.0);
  }
`;

/** GPU picking: each tile point writes (slot << 20 | vertex) as four bytes; 0 means nothing. */
export const pickVertex = /* glsl */ `
  uniform vec3 uCellMinLy;
  uniform float uTileStep;
  uniform float uSize;
  uniform float uViewH;
  uniform uint uSlot;
  uniform float uMinValue;
  uniform float uFilter;
  in float aValue;
  in float aMatch;
  flat out uint vId;
  void main() {
    if (aValue < uMinValue || (uFilter > 1.5 && aMatch < 0.5)) {
      gl_Position = vec4(2.0, 2.0, 2.0, 1.0);
      gl_PointSize = 0.0;
      vId = 0u;
      return;
    }
    vec3 g = uCellMinLy + (position + 32768.0) * uTileStep;
    vec4 mv = modelViewMatrix * vec4(g.x, g.y, -g.z, 1.0);
    gl_Position = projectionMatrix * mv;
    // At least 7 px: a dot one pixel wide is not something a hand can hit.
    gl_PointSize = max(7.0, clamp(uSize * uViewH * 2.0 / -mv.z, 1.5, 9.0));
    vId = (uSlot << 20u) | uint(gl_VertexID);
  }
`;

export const pickFragment = /* glsl */ `
  flat in uint vId;
  out vec4 outColor;
  void main() {
    vec2 c = gl_PointCoord - 0.5;
    if (dot(c, c) > 0.25) discard;
    outColor = vec4(
      float((vId >> 24u) & 255u),
      float((vId >> 16u) & 255u),
      float((vId >> 8u) & 255u),
      float(vId & 255u)
    ) / 255.0;
  }
`;

/**
 * The Milky Way's clouds (galaxyCloudSprites): soft round sprites sized in light years.
 * Close in, a sprite would fill the screen; it fades out before it gets that big, so the clouds thin
 * away around the camera instead of turning into a fog of squares.
 */
export const cloudVertex = /* glsl */ `
  in vec4 tint;
  in vec2 sizeSeed;
  uniform float uScale;
  uniform float uMaxPx;
  uniform float uOpacity;
  uniform float uDust;
  uniform float uFull;
  out vec4 vTint;
  void main() {
    vec4 mv = modelViewMatrix * vec4(position, 1.0);
    gl_Position = projectionMatrix * mv;
    float px = sizeSeed.x * uScale / max(1.0, -mv.z);
    // Past a few dozen pixels a sprite stops reading as cloud and starts reading as a blob: let it go.
    float fade = 1.0 - smoothstep(min(36.0, uMaxPx * 0.3), min(110.0, uMaxPx), px);
    gl_PointSize = clamp(px, 1.0, uMaxPx);
    // A sprite smaller than a pixel still lights a whole one: keep its light, not its brightness.
    float sub = px < 1.0 ? px * px : 1.0;
    // The light is shared with the systems' (uOpacity); dust dims whatever is there, at full strength.
    vTint = vec4(tint.rgb, tint.a * fade * sub * (uDust > 0.5 ? min(1.0, uOpacity / uFull) : uOpacity));
  }
`;

export const cloudFragment = /* glsl */ `
  in vec4 vTint;
  out vec4 outColor;
  void main() {
    vec2 p = gl_PointCoord - 0.5;
    float d2 = dot(p, p) * 4.0;
    if (d2 >= 1.0 || vTint.a <= 0.0) discard;
    float a = exp(-2.4 * d2) * (1.0 - d2);
    outColor = vec4(vTint.rgb, vTint.a * a);
  }
`;

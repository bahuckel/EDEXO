/**
 * Lights the header's ground (ground3d.ts) with WebGL2 and hands it over as a picture. It is drawn once, and a few
 * times a second while the star moves over the sky; the page only copies the finished picture. Runs in the worker
 * (groundWorker.ts). Without WebGL2 `openGround` gives null and the page paints the flat land instead (scene.ts).
 */
import type { ArtLook } from "./looks";
import { newCanvas, type AnyCanvas } from "./canvas";
import { GROWN_S, GROW_S, type GroundMesh } from "./ground3d";
import { BYTES, FLOATS, NO_PLANT, cross, norm, type V3 } from "./mesh";
import { clamp, fbmTile, type Rgb } from "./maths";

/** Where the star stands: `turn` radians round from straight ahead (right is positive), `up` radians above the horizon. */
export interface SunAt {
  turn: number;
  up: number;
}

const SHADOW = 2048;

/**
 * How far a plant has grown: it comes up out of its foot, up first and out after it. One that lies flat spreads over
 * the ground from its middle; what it has not reached yet is still below.
 */
const GROWN = `layout(location=4) in float aI;
uniform highp sampler2D uFeet;   // by plant: row 0 its foot and reach, row 1 when it starts
uniform float uGrown;            // seconds since the first of them started
const float NONE = ${NO_PLANT.toFixed(1)};
vec3 grown(vec3 p) {
  if (aI == NONE) return p;
  int i = int(aI + 0.5);
  float t = (uGrown - texelFetch(uFeet, ivec2(i, 1), 0).x) / ${GROW_S.toFixed(2)};
  if (t >= 1.0) return p;
  t = max(t, 0.0);
  vec4 foot = texelFetch(uFeet, ivec2(i, 0), 0);
  float up = 1.0 - pow(1.0 - t, 3.0);
  if (foot.w > 0.0) {
    float reached = up * 1.4;
    return p - vec3(0.0, 0.7 * smoothstep(reached - 0.4, reached, length(p.xz - foot.xz) / foot.w), 0.0);
  }
  float out_ = up * mix(0.5, 1.0, smoothstep(0.15, 1.0, t));
  return foot.xyz + (p - foot.xyz) * vec3(out_, up, out_);
}`;

const VERT = `#version 300 es
layout(location=0) in vec3 aP;
layout(location=1) in vec3 aN;
layout(location=2) in vec4 aC;
layout(location=3) in vec4 aM;
${GROWN}
uniform mat4 uView, uShade;
uniform float uTrod;   // how much of the shade round the plants' feet is there
out vec3 vP, vN, vS;
out vec4 vC, vM;
void main() {
  vP = grown(aP); vN = aN; vC = aC; vM = aM;
  if (aI == NONE && aM.w > 0.5) vM.x = mix(1.0, aM.x, uTrod);
  vS = (uShade * vec4(vP, 1.0)).xyz * 0.5 + 0.5;
  gl_Position = uView * vec4(vP, 1.0);
}`;

const COMMON = `#version 300 es
precision highp float;
uniform vec3 uSunC, uAir, uL;
uniform vec4 uAt;    // straight ahead px, horizon px, px per unit, ground px
uniform float uHaze, uGlow;
/** The air's own light along a way of looking: brighter towards the star. */
vec3 airLight(vec3 dir) {
  float s = max(dot(normalize(dir), uL), 0.0);
  return uAir * (0.75 + 0.5 * s * s) + uSunC * uGlow * (0.34 * pow(s, 26.0) + 0.16 * pow(s, 5.0));
}
vec3 shown(vec3 c) { return pow(1.0 - exp(-c * 1.5), vec3(1.0 / 2.2)); }`;

const FRAG = `${COMMON}
precision highp sampler2DShadow;
uniform sampler2DShadow uDepth;
uniform sampler2D uNoise;
uniform vec3 uKey, uSky, uBounce;
uniform vec4 uFog;   // from, thickness, the text's edge px, its dark
uniform float uNear;
uniform vec2 uPx;    // canvas px per header px, header height
in vec3 vP, vN, vS;
in vec4 vC, vM;
out vec4 o;
const vec2 TAP[12] = vec2[12](vec2(-.33,-.41),vec2(-.84,-.07),vec2(-.70,.46),vec2(-.20,.62),vec2(.96,-.19),vec2(.47,-.48),vec2(.52,.77),vec2(.19,-.89),vec2(.51,.06),vec2(.90,.41),vec2(-.32,-.93),vec2(-.79,-.60));
float lit(vec3 n) {
  if (vS.x < 0.0 || vS.x > 1.0 || vS.y < 0.0 || vS.y > 1.0 || vS.z > 1.0) return 1.0;
  float a = fract(52.98 * fract(dot(gl_FragCoord.xy, vec2(.0671, .00584)))) * 6.283;
  mat2 r = mat2(cos(a), sin(a), -sin(a), cos(a));
  float bias = 0.0012 + 0.002 * (1.0 - clamp(dot(n, uKey), 0.0, 1.0)), sum = 0.0;
  for (int i = 0; i < 12; i++) sum += texture(uDepth, vec3(vS.xy + r * TAP[i] * ${(2.4 / SHADOW).toFixed(6)}, vS.z - bias));
  return sum / 12.0;
}
void main() {
  float ground = vM.w, thin = vM.y, ao = vM.x;
  vec3 V = normalize(vec3(0.0, 1.0, 0.0) - vP), N = normalize(vN);
  vec3 base = pow(vC.rgb, vec3(2.2));
  float d = vP.z / uNear;
  if (ground > 0.5) {
    // Grain in the ground: by place near by, by the angle it is seen at far off, so mountains keep theirs.
    vec2 g = vec2(vP.x, vP.z * 0.42);
    vec4 a = texture(uNoise, g * 0.31), b = texture(uNoise, g * 1.15 + 0.37), c = texture(uNoise, g * 4.3 + 0.71);
    vec2 q = vec2(vP.x / vP.z * 3.1, log(d) * 1.1 + vP.y / vP.z * 1.6);
    vec4 e = texture(uNoise, q * 1.4), f = texture(uNoise, q * 5.0 + 0.2);
    float far = smoothstep(4.0, 7.5, d);
    float h = mix(a.r * 0.45 + b.r * 0.35 + c.r * 0.2, e.r * 0.6 + f.r * 0.4, far);
    vec2 s = mix((a.gb - 0.5) * 0.9 + (b.gb - 0.5) * 1.0 + (c.gb - 0.5) * 0.8, (e.gb - 0.5) * 1.5 + (f.gb - 0.5) * 1.3, far);
    N = normalize(N - vec3(s.x, 0.0, s.y * 0.7) * 0.85);
    base *= 0.5 + h * 1.02;
    base *= 1.0 - 0.35 * smoothstep(0.62, 0.75, c.r) * (1.0 - far);
  } else {
    float n = texture(uNoise, vP.xy * 2.6 + vP.z * 1.7).r;
    base *= 0.72 + n * 0.56;
    if (thin > 0.05 && dot(N, V) < 0.0) N = -N;
  }
  float s = lit(N), nl = dot(N, uKey);
  float sun = max(nl, 0.0) * s;
  float through = thin * max(-nl, 0.0) * (0.35 + 0.65 * s) * 0.9 + thin * 0.18 * s;
  vec3 sky = mix(uBounce, uSky, N.y * 0.5 + 0.5) * ao;
  float back = max(dot(-V, uL), 0.0);
  float rim = pow(1.0 - max(dot(N, V), 0.0), 3.0) * back * back * s * (1.0 - ground) * 1.1;
  vec3 col = base * (uSunC * (sun * 2.1 + through * 1.9) * mix(1.0, ao, 0.45) + sky);
  col += uSunC * rim * mix(base, vec3(1.0), 0.35);
  col += uSunC * vM.z * pow(max(dot(N, normalize(uKey + V)), 0.0), 42.0) * s * 0.9;
  col += pow(vC.rgb, vec3(1.8)) * vC.a * 1.7;
  // The mist lies low: a mountain's foot stands in it, its top is clear.
  float up = max((vP.y - 1.0) / vP.z * uAt.z / uAt.w, 0.0);
  float fog = (1.0 - exp(-max(d - uFog.x, 0.0) * uFog.y)) * uHaze * (0.2 + 0.8 * exp(-up * 2.6));
  col = mix(col, airLight(-V), clamp(fog, 0.0, 0.84));
  // Quieter under the header's own text and towards the lower edge.
  float x = gl_FragCoord.x / uPx.x, y = gl_FragCoord.y / uPx.x;
  col *= mix(uFog.w, 1.0, smoothstep(uFog.z * 0.6, uFog.z, x));
  col *= 0.72 + 0.28 * smoothstep(0.0, uAt.w * 0.5, y);
  o = vec4(shown(col), 1.0);
}`;

const VERT_AIR = `#version 300 es
void main() { gl_Position = vec4(gl_VertexID == 1 ? 3.0 : -1.0, gl_VertexID == 2 ? 3.0 : -1.0, 0.0, 1.0); }`;
const FRAG_AIR = `${COMMON}
uniform vec2 uPx;
out vec4 o;
void main() {
  vec2 p = vec2(gl_FragCoord.x / uPx.x, uPx.y - gl_FragCoord.y / uPx.x);
  float up = max(uAt.y - p.y, 0.0) / uAt.w;
  vec3 dir = vec3((p.x - uAt.x) / uAt.z, (uAt.y - p.y) / uAt.z, 1.0);
  float a = uHaze * (0.8 * exp(-up * 2.7) + 0.12 * exp(-up * 0.7));
  o = vec4(shown(airLight(dir)) * a, a);
}`;
const VERT_SHADE = `#version 300 es
layout(location=0) in vec3 aP;
${GROWN}
uniform mat4 uShade;
void main() { gl_Position = uShade * vec4(grown(aP), 1.0); }`;
const FRAG_SHADE = `#version 300 es
precision mediump float;
void main() {}`;

const lin = (c: Rgb, k = 1): V3 => [Math.pow(c[0] / 255, 2.2) * k, Math.pow(c[1] / 255, 2.2) * k, Math.pow(c[2] / 255, 2.2) * k];

/** A tile of noise that repeats: its height, and its slope to the right and down. */
function noiseTile(n: number): Uint8Array {
  const h = new Float32Array(n * n);
  const at = fbmTile(77, 6, 6, 5);
  for (let y = 0; y < n; y++) for (let x = 0; x < n; x++) h[y * n + x] = at(x / n, y / n);
  const out = new Uint8Array(n * n * 4);
  for (let y = 0; y < n; y++)
    for (let x = 0; x < n; x++) {
      const i = y * n + x;
      const o = i * 4;
      out[o] = clamp((h[i]! - 0.5) * 1.9 + 0.5, 0, 1) * 255;
      out[o + 1] = clamp((h[y * n + ((x + 1) % n)]! - h[y * n + ((x + n - 1) % n)]!) * 7 + 0.5, 0, 1) * 255;
      out[o + 2] = clamp((h[((y + 1) % n) * n + x]! - h[((y + n - 1) % n) * n + x]!) * 7 + 0.5, 0, 1) * 255;
      out[o + 3] = 255;
    }
  return out;
}

export interface GroundLight {
  /** Takes a new ground (header size, body or colours changed); `scale` is canvas pixels per header pixel, `starts` when each plant starts to grow. */
  load(mesh: GroundMesh, look: ArtLook, scale: number, starts: Float32Array): void;
  /** Draws it in the star's light, `grown` seconds after the first plant started to grow. The picture is in `canvas` until the next task. */
  draw(sun: SunAt, grown?: number): void;
  canvas: AnyCanvas;
  lost(): boolean;
}

/** Column-major, for uniformMatrix4fv. */
type Mat = Float32Array;

/** What the light sees: a box round the land the shadows fall on, looked at along `l`. */
function shadeMatrix(l: V3, box: GroundMesh["shade"]): Mat {
  const right = norm(cross([0, 1, 0], l));
  const up = cross(l, right);
  let r0 = Infinity;
  let r1 = -Infinity;
  let u0 = Infinity;
  let u1 = -Infinity;
  let d0 = Infinity;
  let d1 = -Infinity;
  for (const x of [box[0], box[1]])
    for (const y of [-0.4, 1.9])
      for (const z of [box[2], box[3]]) {
        const r = right[0] * x + right[1] * y + right[2] * z;
        const u = up[0] * x + up[1] * y + up[2] * z;
        const d = l[0] * x + l[1] * y + l[2] * z;
        r0 = Math.min(r0, r);
        r1 = Math.max(r1, r);
        u0 = Math.min(u0, u);
        u1 = Math.max(u1, u);
        d0 = Math.min(d0, d);
        d1 = Math.max(d1, d);
      }
  const kr = 2 / (r1 - r0);
  const ku = 2 / (u1 - u0);
  const kd = -2 / (d1 - d0);
  return new Float32Array([
    right[0] * kr, up[0] * ku, l[0] * kd, 0,
    right[1] * kr, up[1] * ku, l[1] * kd, 0,
    right[2] * kr, up[2] * ku, l[2] * kd, 0,
    -(r1 + r0) / (r1 - r0), -(u1 + u0) / (u1 - u0), (d1 + d0) / (d1 - d0), 1,
  ]);
}

export function openGround(): GroundLight | null {
  const canvas = newCanvas(4, 4);
  const gl = canvas.getContext("webgl2", { alpha: true, antialias: true, premultipliedAlpha: true, powerPreference: "low-power" }) as WebGL2RenderingContext | null;
  if (!gl) return null;

  const program = (vert: string, frag: string): WebGLProgram | null => {
    const p = gl.createProgram();
    for (const [kind, text] of [
      [gl.VERTEX_SHADER, vert],
      [gl.FRAGMENT_SHADER, frag],
    ] as const) {
      const sh = gl.createShader(kind);
      if (!p || !sh) return null;
      gl.shaderSource(sh, text);
      gl.compileShader(sh);
      gl.attachShader(p, sh);
    }
    gl.linkProgram(p);
    return p;
  };
  const main = program(VERT, FRAG);
  const air = program(VERT_AIR, FRAG_AIR);
  const shade = program(VERT_SHADE, FRAG_SHADE);
  for (const p of [main, air, shade]) {
    if (!p || !gl.getProgramParameter(p, gl.LINK_STATUS)) {
      if (p && !gl.isContextLost()) for (const s of gl.getAttachedShaders(p) ?? []) console.warn("[header] ground shader:", gl.getShaderInfoLog(s) || gl.getProgramInfoLog(p));
      return null;
    }
  }
  const places = new Map<string, WebGLUniformLocation | null>();
  const at = (p: WebGLProgram, n: string, name: string) => {
    const key = `${n}.${name}`;
    if (!places.has(key)) places.set(key, gl.getUniformLocation(p, name));
    return places.get(key)!;
  };

  const vao = gl.createVertexArray();
  const vf = gl.createBuffer();
  const vb = gl.createBuffer();
  const vi = gl.createBuffer();
  gl.bindVertexArray(vao);
  gl.bindBuffer(gl.ARRAY_BUFFER, vf);
  gl.enableVertexAttribArray(0);
  gl.vertexAttribPointer(0, 3, gl.FLOAT, false, FLOATS * 4, 0);
  gl.enableVertexAttribArray(1);
  gl.vertexAttribPointer(1, 3, gl.FLOAT, false, FLOATS * 4, 12);
  gl.bindBuffer(gl.ARRAY_BUFFER, vb);
  gl.enableVertexAttribArray(2);
  gl.vertexAttribPointer(2, 4, gl.UNSIGNED_BYTE, true, BYTES, 0);
  gl.enableVertexAttribArray(3);
  gl.vertexAttribPointer(3, 4, gl.UNSIGNED_BYTE, true, BYTES, 4);
  gl.enableVertexAttribArray(4);
  gl.vertexAttribPointer(4, 1, gl.UNSIGNED_SHORT, false, BYTES, 8);
  gl.bindBuffer(gl.ELEMENT_ARRAY_BUFFER, vi);
  gl.bindVertexArray(null);
  const nothing = gl.createVertexArray();

  const noise = gl.createTexture();
  gl.bindTexture(gl.TEXTURE_2D, noise);
  gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA8, 256, 256, 0, gl.RGBA, gl.UNSIGNED_BYTE, noiseTile(256));
  gl.generateMipmap(gl.TEXTURE_2D);
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR_MIPMAP_LINEAR);
  const aniso = gl.getExtension("EXT_texture_filter_anisotropic");
  if (aniso) gl.texParameterf(gl.TEXTURE_2D, aniso.TEXTURE_MAX_ANISOTROPY_EXT, 8);

  const depth = gl.createTexture();
  gl.bindTexture(gl.TEXTURE_2D, depth);
  gl.texStorage2D(gl.TEXTURE_2D, 1, gl.DEPTH_COMPONENT24, SHADOW, SHADOW);
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_COMPARE_MODE, gl.COMPARE_REF_TO_TEXTURE);
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR);
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.LINEAR);
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
  const feet = gl.createTexture();
  gl.bindTexture(gl.TEXTURE_2D, feet);
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.NEAREST);
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.NEAREST);

  const target = gl.createFramebuffer();
  gl.bindFramebuffer(gl.FRAMEBUFFER, target);
  gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.DEPTH_ATTACHMENT, gl.TEXTURE_2D, depth, 0);
  gl.drawBuffers([gl.NONE]);
  gl.bindFramebuffer(gl.FRAMEBUFFER, null);

  let mesh: GroundMesh | null = null;
  let look: ArtLook | null = null;
  let scale = 1;
  let indices = 0;
  /** All plants are new: the shade round their feet comes with them. */
  let allNew = false;

  return {
    canvas,
    lost: () => gl.isContextLost(),
    load(next, colours, px, starts) {
      mesh = next;
      look = colours;
      scale = px;
      canvas.width = Math.max(1, Math.round(next.view.w * px));
      canvas.height = Math.max(1, Math.round(next.view.h * px));
      gl.bindVertexArray(vao);
      gl.bindBuffer(gl.ARRAY_BUFFER, vf);
      gl.bufferData(gl.ARRAY_BUFFER, next.f, gl.STATIC_DRAW);
      gl.bindBuffer(gl.ARRAY_BUFFER, vb);
      gl.bufferData(gl.ARRAY_BUFFER, next.b, gl.STATIC_DRAW);
      gl.bufferData(gl.ELEMENT_ARRAY_BUFFER, next.i, gl.STATIC_DRAW);
      gl.bindVertexArray(null);
      indices = next.i.length;
      const n = Math.max(1, starts.length);
      const rows = new Float32Array(n * 8);
      rows.set(next.feet);
      starts.forEach((v, i) => (rows[(n + i) * 4] = v));
      gl.bindTexture(gl.TEXTURE_2D, feet);
      gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA32F, n, 2, 0, gl.RGBA, gl.FLOAT, rows);
      allNew = starts.length > 0 && starts.every((v) => v >= 0);
    },
    draw(sun, grown = GROWN_S) {
      if (!mesh || !look) return;
      const { view, landCount } = mesh;
      const { w, h, cx, f, horizon, ground, near } = view;
      const dir = (up: number): V3 => [Math.sin(sun.turn) * Math.cos(up), Math.sin(up), Math.cos(sun.turn) * Math.cos(up)];
      // Lit from a little higher than the star stands: light along the ground would leave the land black.
      const ahead = Math.max(0, Math.cos(sun.turn));
      const key = dir(clamp(sun.up, 0.3, 0.75) + 0.16 * (1 - ahead));
      const L = dir(sun.up);
      const box = shadeMatrix(key, mesh.shade);

      gl.enable(gl.DEPTH_TEST);
      gl.disable(gl.BLEND);
      gl.useProgram(shade);
      gl.bindFramebuffer(gl.FRAMEBUFFER, target);
      gl.viewport(0, 0, SHADOW, SHADOW);
      gl.clear(gl.DEPTH_BUFFER_BIT);
      gl.uniformMatrix4fv(at(shade!, "s", "uShade"), false, box);
      gl.activeTexture(gl.TEXTURE2);
      gl.bindTexture(gl.TEXTURE_2D, feet);
      gl.uniform1i(at(shade!, "s", "uFeet"), 2);
      gl.uniform1f(at(shade!, "s", "uGrown"), grown);
      gl.enable(gl.POLYGON_OFFSET_FILL);
      gl.polygonOffset(1.5, 3);
      gl.bindVertexArray(vao);
      gl.drawElements(gl.TRIANGLES, indices - landCount, gl.UNSIGNED_INT, landCount * 4);
      gl.disable(gl.POLYGON_OFFSET_FILL);
      gl.bindFramebuffer(gl.FRAMEBUFFER, null);

      gl.viewport(0, 0, canvas.width, canvas.height);
      gl.clearColor(0, 0, 0, 0);
      gl.clear(gl.COLOR_BUFFER_BIT | gl.DEPTH_BUFFER_BIT);
      const sunC = lin(look.sun);
      const airC = lin(look.horizon, 0.62);
      const common = (p: WebGLProgram, n: string) => {
        gl.uniform3fv(at(p, n, "uSunC"), sunC);
        gl.uniform3fv(at(p, n, "uAir"), airC);
        gl.uniform3fv(at(p, n, "uL"), L);
        gl.uniform4f(at(p, n, "uAt"), cx, horizon, f, ground);
        gl.uniform1f(at(p, n, "uHaze"), look!.air);
        gl.uniform1f(at(p, n, "uGlow"), 0.4 + 0.6 * look!.air);
        gl.uniform2f(at(p, n, "uPx"), scale, h);
      };
      gl.useProgram(air);
      common(air!, "a");
      gl.depthMask(false);
      gl.bindVertexArray(nothing);
      gl.drawArrays(gl.TRIANGLES, 0, 3);
      gl.depthMask(true);

      gl.useProgram(main);
      common(main!, "m");
      const N = 0.4 * near;
      const F = 90 * near;
      gl.uniformMatrix4fv(at(main!, "m", "uView"), false, new Float32Array([(2 * f) / w, 0, 0, 0, 0, (2 * f) / h, 0, 0, (2 * cx) / w - 1, 1 - (2 * horizon) / h, (F + N) / (F - N), 1, 0, (-2 * f) / h, (-2 * F * N) / (F - N), 0]));
      gl.uniformMatrix4fv(at(main!, "m", "uShade"), false, box);
      gl.uniform3fv(at(main!, "m", "uKey"), key);
      // The sky's share: more of it when the star stands behind what is seen, so nothing turns into a black shape.
      const fill = 0.62 + 0.42 * ahead;
      const skyC = lin(look.horizon, 1);
      gl.uniform3f(at(main!, "m", "uSky"), fill * (0.16 + skyC[0] * 0.55 + sunC[0] * 0.13), fill * (0.17 + skyC[1] * 0.55 + sunC[1] * 0.13), fill * (0.2 + skyC[2] * 0.55 + sunC[2] * 0.13));
      const rock = lin(look.rock, 1);
      gl.uniform3f(at(main!, "m", "uBounce"), fill * (0.07 + rock[0] * 0.5), fill * (0.07 + rock[1] * 0.5), fill * (0.07 + rock[2] * 0.5));
      gl.uniform4f(at(main!, "m", "uFog"), 2.2, 0.055, Math.max(1, mesh.quiet), 0.44);
      gl.uniform1f(at(main!, "m", "uNear"), near);
      gl.activeTexture(gl.TEXTURE0);
      gl.bindTexture(gl.TEXTURE_2D, depth);
      gl.activeTexture(gl.TEXTURE1);
      gl.bindTexture(gl.TEXTURE_2D, noise);
      gl.uniform1i(at(main!, "m", "uDepth"), 0);
      gl.uniform1i(at(main!, "m", "uNoise"), 1);
      gl.uniform1i(at(main!, "m", "uFeet"), 2);
      gl.uniform1f(at(main!, "m", "uGrown"), grown);
      gl.uniform1f(at(main!, "m", "uTrod"), allNew ? clamp(grown / GROW_S - 0.15, 0, 1) : 1);
      gl.bindVertexArray(vao);
      gl.drawElements(gl.TRIANGLES, indices, gl.UNSIGNED_INT, 0);
      gl.bindVertexArray(null);
    },
  };
}

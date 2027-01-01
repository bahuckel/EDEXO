/*
  The map's pointers, drawn as one sprite each so they keep their size at any distance: the mark round the chosen system
  with an arrow over it, and the pins of the bookmarked ones, their tip on the system.
*/
import * as THREE from "three";
import { accentColour } from "./engineGl";

/** A bookmark pin's height, CSS px, and what is left of it from far away. */
export const PIN_PX = 26;
export const pinScale = (markerScale: number) => 0.3 + 0.7 * markerScale;
/** Where a pin's round head sits over its tip, and its radius, in pin heights. */
export const PIN_HEAD_UP = 0.68;
export const PIN_HEAD_R = 0.3;
/** How far over the system the chosen one's arrow ends: just over the mark, or over what stands there already. */
const ARROW_PX = 23;
const ARROW_OVER_PIN_PX = 34;
const CHOSEN_PX = 120;

const chosenVertex = /* glsl */ `
  uniform float uPixelRatio;
  void main() {
    gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
    gl_PointSize = ${CHOSEN_PX.toFixed(1)} * uPixelRatio;
  }
`;

const chosenFragment = /* glsl */ `
  uniform vec3 uColour;
  uniform float uTip;   // the arrow's tip over the system, CSS px
  out vec4 outColor;
  void main() {
    vec2 p = (gl_PointCoord - 0.5) * ${CHOSEN_PX.toFixed(1)};
    p.y = -p.y;
    // Four arcs, open above, below and at the sides.
    float r = length(p);
    vec2 n = abs(p) / max(r, 0.001);
    float gap = (0.26 - min(n.x, n.y)) * r;      // above 0 inside an opening
    float ring = max(abs(r - 17.0) - 1.4, gap);
    // The arrow, pointing down at the system.
    float up = p.y - uTip;
    float arrow = max(abs(p.x) * 0.83 - up * 0.56, up - 14.0);
    float d = min(ring, arrow);
    float body = 1.0 - smoothstep(-0.5, 0.7, d);
    float glow = exp(-max(d, 0.0) * 0.28) * 0.6;
    float shade = exp(-max(d, 0.0) * 0.3) * 0.8; // dark round it, so it reads in a crowd and over the bright core too
    vec3 light = mix(uColour, vec3(1.0), 0.25) * body + uColour * glow * (1.0 - body);
    outColor = vec4(light, max(body, shade * (1.0 - body)));
  }
`;

/** The chosen system's mark; premultiplied, its glow adds light. */
export function makeChosenMark(pixelRatio: THREE.IUniform): THREE.Points<THREE.BufferGeometry, THREE.ShaderMaterial> {
  const geo = new THREE.BufferGeometry();
  geo.setAttribute("position", new THREE.BufferAttribute(new Float32Array(3), 3));
  const p = new THREE.Points(
    geo,
    new THREE.ShaderMaterial({
      glslVersion: THREE.GLSL3,
      vertexShader: chosenVertex,
      fragmentShader: chosenFragment,
      uniforms: {
        uPixelRatio: pixelRatio,
        uColour: { value: new THREE.Color().setHex(accentColour().getHex(), THREE.LinearSRGBColorSpace) },
        uTip: { value: ARROW_PX },
      },
      ...PREMULTIPLIED,
    }),
  );
  p.frustumCulled = false;
  p.visible = false;
  p.renderOrder = 10;
  return p;
}

/** Its arrow higher where a pin or a bubble already stands over the system. */
export function liftArrow(mark: THREE.Points<THREE.BufferGeometry, THREE.ShaderMaterial>, over: boolean): void {
  mark.material.uniforms.uTip!.value = over ? ARROW_OVER_PIN_PX : ARROW_PX;
}

const PREMULTIPLIED = {
  blending: THREE.CustomBlending,
  blendSrc: THREE.OneFactor,
  blendDst: THREE.OneMinusSrcAlphaFactor,
  transparent: true,
  depthTest: false,
  depthWrite: false,
} as const;

/** Room round the pin in its sprite, in pin heights: the sprite's middle is the tip, so half of it is empty. */
const PIN_ROOM = "1.2";

const pinVertex = /* glsl */ `
  uniform float uPixelRatio;
  uniform float uMarkerScale;
  in vec3 aColor;
  in float aSize;
  out vec3 vColor;
  flat out float vTall;  // the pin's height, px
  void main() {
    gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
    vTall = aSize * (0.3 + 0.7 * uMarkerScale) * uPixelRatio;
    gl_PointSize = vTall * 2.0 * ${PIN_ROOM};
    vColor = aColor;
  }
`;

const pinFragment = /* glsl */ `
  in vec3 vColor;
  flat in float vTall;
  out vec4 outColor;
  const float HEAD = ${PIN_HEAD_UP.toFixed(2)};
  const float R = ${PIN_HEAD_R.toFixed(2)};
  /** To the edge of a drop with its point at 0 and a round head over it; pin heights, below 0 inside. */
  float drop(vec2 p) {
    p.x = abs(p.x);
    float b = -R / HEAD;
    float a = sqrt(1.0 - b * b);
    float k = dot(p, vec2(-b, a));
    if (k < 0.0) return length(p);
    if (k > a * HEAD) return length(p - vec2(0.0, HEAD)) - R;
    return dot(p, vec2(a, b));
  }
  void main() {
    vec2 p = (gl_PointCoord - 0.5) * 2.0 * ${PIN_ROOM};
    p.y = -p.y;
    float d = drop(p) * vTall;                                       // px
    float hole = (length(p - vec2(0.0, HEAD)) - R * 0.42) * vTall;
    float body = 1.0 - smoothstep(-0.6, 0.6, d);
    float hem = 1.0 - smoothstep(0.8, 2.2, d);                       // a dark edge round it
    float eye = 1.0 - smoothstep(-0.6, 0.6, hole);
    float glow = exp(-max(d, 0.0) * 9.0 / vTall) * 0.35;
    // Lighter towards the top of the head, as if lit from there.
    vec3 face = mix(vColor * 0.8, mix(vColor, vec3(1.0), 0.35), smoothstep(0.3, 0.98, p.y));
    vec3 light = mix(face, vec3(0.05, 0.03, 0.02), eye) * body + vColor * glow * (1.0 - hem);
    outColor = vec4(light, max(body, hem * 0.8));
  }
`;

/** What draws a marker layer as pins instead of dots; it takes the same attributes. */
export const pinMaterial = (uniforms: { uPixelRatio: THREE.IUniform; uMarkerScale: THREE.IUniform }): THREE.ShaderMaterial =>
  new THREE.ShaderMaterial({ glslVersion: THREE.GLSL3, vertexShader: pinVertex, fragmentShader: pinFragment, uniforms, ...PREMULTIPLIED });

/**
 * Where an arrow at the map's edge stands for a point that is not in the picture, and which way it turns (clockwise
 * degrees, 0 = up). `x`, `y`: the point's place on the screen, or for one behind the camera the way to it from the
 * middle. Null while the point is inside.
 */
export function edgeArrow(
  at: { x: number; y: number; behind: boolean },
  room: { left: number; top: number; right: number; bottom: number },
  view: { width: number; height: number },
): { x: number; y: number; turn: number } | null {
  if (!at.behind && at.x >= 0 && at.x <= view.width && at.y >= 0 && at.y <= view.height) return null;
  const cx = (room.left + room.right) / 2;
  const cy = (room.top + room.bottom) / 2;
  const dx = at.x - cx;
  const dy = at.y - cy;
  const far = Math.max(Math.abs(dx) / Math.max(1, (room.right - room.left) / 2), Math.abs(dy) / Math.max(1, (room.bottom - room.top) / 2));
  const k = far > 0 ? 1 / far : 0;
  return { x: cx + dx * k, y: cy + dy * k, turn: Math.round((Math.atan2(dx, -dy) * 180) / Math.PI) };
}

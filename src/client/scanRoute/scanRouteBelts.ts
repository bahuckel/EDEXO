/**
 * A star's asteroid belts in the Scan route's view: rings of rocks between the belt's own edges, in the System map's
 * colours and as many as its mass per area says (systemMapBelts.tsx), each rock's lit side to its star. Points on the
 * screen, not bodies: they keep their size, and more of them show the more of the screen the belt covers.
 */
import * as THREE from "three";
import { CSS2DObject } from "three/examples/jsm/renderers/CSS2DRenderer.js";
import type { ScanRouteBeltDTO } from "@shared/dto/routeSystem.js";
import { rng } from "@shared/lookNoise";
import { planetSeed } from "@shared/planetLook";
import { BELT_CLASS_WORD, BELT_COLOURS, beltDensity, rockOutline } from "../systemMapBelts";

const ROCKS = 900;
const DUST = 4000;
/** Rock shapes in the one picture, and a shape's side in it. */
const SHAPES = 6;
const CELL = 32;
/** Under the bodies, the route and its rings, over the orbits. */
const ORDER = 0.5;

/** The rocks' picture: dark, with the lit side to the left. */
function rocksTexture(colours: { dark: string; lit: string }, rnd: () => number): THREE.Texture | null {
  const c = document.createElement("canvas");
  c.width = CELL * SHAPES;
  c.height = CELL;
  const ctx = c.getContext("2d");
  if (!ctx) return null;
  for (let i = 0; i < SHAPES; i++) {
    const pts = rockOutline(rnd);
    const fill = (colour: string, k: number, dx: number, dy: number) => {
      const s = CELL * 0.4;
      ctx.beginPath();
      for (const [x, y] of pts) ctx.lineTo(CELL * (i + 0.5) + (x * k + dx) * s, CELL * 0.5 + (y * k + dy) * s);
      ctx.fillStyle = colour;
      ctx.fill();
    };
    fill(colours.dark, 1, 0, 0);
    fill(colours.lit, 0.66, -0.24, -0.16);
  }
  const t = new THREE.CanvasTexture(c);
  t.flipY = false;
  return t;
}

/** Points of their own size, picture and turn (three.js' own points share all three). */
function rockMaterial(map: THREE.Texture): THREE.ShaderMaterial {
  return new THREE.ShaderMaterial({
    uniforms: { map: { value: map }, px: { value: 1 } },
    transparent: true,
    depthTest: false,
    depthWrite: false,
    vertexShader: `
      attribute vec3 rock; // size, turn, shape
      uniform float px;
      varying vec3 vRock;
      void main() {
        vRock = rock;
        gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
        gl_PointSize = rock.x * px;
      }`,
    fragmentShader: `
      uniform sampler2D map;
      varying vec3 vRock;
      void main() {
        vec2 at = gl_PointCoord - 0.5;
        float c = cos(vRock.y), s = sin(vRock.y);
        at = vec2(c * at.x - s * at.y, s * at.x + c * at.y);
        if (max(abs(at.x), abs(at.y)) > 0.5) discard;
        gl_FragColor = texture2D(map, vec2((vRock.z + at.x + 0.5) / ${SHAPES}.0, at.y + 0.5));
        gl_FragColor.a *= clamp(0.55 + vRock.x * 0.04, 0.0, 1.0);
      }`,
  });
}

export interface DrawnBelt {
  group: THREE.Group;
  belt: ScanRouteBeltDTO;
  /** Its edges in scene units from the star. */
  inner: number;
  outer: number;
  /** For the view's zoom: scene units a pixel, and whether names show. */
  zoom(unitsPerPx: number, named: boolean): void;
}

export function drawBelt(belt: ScanRouteBeltDTO, edges: readonly [number, number], seed: string, pixelRatio: number): DrawnBelt {
  // On the compact view's log scale a belt far out is a hair wide: at least enough to see.
  const mid = (edges[0] + edges[1]) / 2;
  const half = Math.max((edges[1] - edges[0]) / 2, mid * 0.015);
  const [inner, outer] = [mid - half, mid + half];
  const rnd = rng(planetSeed(`belt ${seed} ${belt.name}`));
  const colours = BELT_COLOURS[belt.cls ?? "other"];
  const group = new THREE.Group();
  /** Along the ring, densest in the middle of its width. */
  const place = (n: number, each?: (angle: number) => void) => {
    const at = new Float32Array(n * 3);
    for (let i = 0; i < n; i++) {
      const angle = rnd() * 2 * Math.PI;
      const r = mid + ((rnd() + rnd() + rnd()) / 1.5 - 1) * half;
      at[i * 3] = Math.cos(angle) * r;
      at[i * 3 + 1] = Math.sin(angle) * r;
      each?.(angle);
    }
    const g = new THREE.BufferGeometry();
    g.setAttribute("position", new THREE.BufferAttribute(at, 3));
    return g;
  };
  const flat = { transparent: true, depthTest: false, depthWrite: false } as const;
  // A haze over its width, fading to both edges.
  const ring = new THREE.RingGeometry(inner, outer, 160, 8);
  const pos = ring.getAttribute("position");
  const c = new THREE.Color(colours.dust);
  const tint = new Float32Array(pos.count * 4);
  for (let i = 0; i < pos.count; i++) {
    const off = Math.abs(Math.hypot(pos.getX(i), pos.getY(i)) - mid) / half;
    tint.set([c.r, c.g, c.b, 0.17 * Math.max(0, 1 - off * off)], i * 4);
  }
  ring.setAttribute("color", new THREE.BufferAttribute(tint, 4));
  const haze = new THREE.Mesh(ring, new THREE.MeshBasicMaterial({ vertexColors: true, side: THREE.DoubleSide, ...flat }));
  haze.renderOrder = ORDER;
  group.add(haze);
  const dust = new THREE.Points(place(DUST), new THREE.PointsMaterial({ color: colours.dust, opacity: 0.7, size: 1.4 * pixelRatio, sizeAttenuation: false, ...flat }));
  dust.renderOrder = ORDER;
  group.add(dust);

  const full = 0.35 + 0.65 * beltDensity(belt);
  const map = rocksTexture(colours, rnd);
  let rocks: THREE.Points<THREE.BufferGeometry, THREE.ShaderMaterial> | null = null;
  if (map) {
    const about: number[] = [];
    const g = place(ROCKS, (angle) => {
      // Many small, few large; the picture's left, its lit side, turned to the star.
      about.push(3 + 9 * rnd() ** 3, angle, Math.floor(rnd() * SHAPES));
    });
    g.setAttribute("rock", new THREE.BufferAttribute(new Float32Array(about), 3));
    rocks = new THREE.Points(g, rockMaterial(map));
    rocks.renderOrder = ORDER + 0.1;
    group.add(rocks);
  }

  const el = document.createElement("div");
  el.className = "scan-route-label scan-route-label--belt";
  el.style.color = colours.lit;
  el.textContent = belt.cls && BELT_CLASS_WORD[belt.cls] ? `${belt.name} · ${BELT_CLASS_WORD[belt.cls].toLowerCase()}` : belt.name;
  const name = new CSS2DObject(el);
  name.position.set(0, outer, 0);
  name.center.set(0.5, 1.1);
  group.add(name);

  return {
    group,
    belt,
    inner,
    outer,
    zoom(unitsPerPx, named) {
      const across = outer / unitsPerPx;
      const wide = (2 * half) / unitsPerPx;
      // Smaller than the star's own picture, it is not there.
      group.visible = across >= 16;
      name.visible = named && across >= 60;
      const area = 2 * Math.PI * (mid / unitsPerPx) * Math.max(3, wide);
      dust.geometry.setDrawRange(0, Math.min(DUST, Math.round(area * 0.05)));
      if (!rocks) return;
      rocks.visible = wide >= 3;
      rocks.material.uniforms.px!.value = pixelRatio * Math.min(1.7, Math.max(0.6, wide / 24));
      rocks.geometry.setDrawRange(0, Math.min(ROCKS, Math.round(area * 0.012 * full)));
    },
  };
}

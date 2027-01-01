/*
  The map's routes as light: a bright line with a glow round it, as wide on the screen from afar as close in. WebGL
  draws its own lines one pixel wide, so every stretch here is a strip of two triangles laid along it on the screen.

  The strips go into a picture of their own, where a pixel keeps the brightest of what falls on it instead of the sum:
  a route of hundreds of short jumps, or one crossing itself, stays as bright as a single line. That picture is then
  laid over the map with the markers (`layer`), light added and the bright middle covering what is behind it.
*/
import * as THREE from "three";

type GamePoint = { x: number; y: number; z: number };
export type NeonLine = THREE.Mesh<THREE.InstancedBufferGeometry, THREE.ShaderMaterial>;

/** Half the tube, and how far its glow reaches, CSS px. */
const TUBE_PX = 2;
const GLOW_PX = 15;

const lineVertex = /* glsl */ `
  uniform vec2 uView;   // the picture's size, px
  uniform float uPx;    // px a CSS px has here, less from afar
  in vec3 aFrom;
  in vec3 aTo;
  out vec2 vAt;         // along the stretch from its start, and across it, px
  flat out float vLength;
  const float REACH = ${(GLOW_PX + 1).toFixed(1)};
  void main() {
    vec4 a = modelViewMatrix * vec4(aFrom, 1.0);
    vec4 b = modelViewMatrix * vec4(aTo, 1.0);
    // What is behind the camera has no place on the screen: the stretch begins just in front of it.
    float near = projectionMatrix[3][2] / (1.0 - projectionMatrix[2][2]) * 1.01;
    if (a.z > near && b.z > near) {
      gl_Position = vec4(2.0, 2.0, 2.0, 1.0);
      vAt = vec2(0.0);
      vLength = 0.0;
      return;
    }
    if (a.z > near) a = mix(a, b, (a.z - near) / (a.z - b.z));
    if (b.z > near) b = mix(b, a, (b.z - near) / (b.z - a.z));
    vec4 ca = projectionMatrix * a;
    vec4 cb = projectionMatrix * b;
    vec2 pa = (ca.xy / ca.w) * 0.5 * uView;
    vec2 pb = (cb.xy / cb.w) * 0.5 * uView;
    vec2 d = pb - pa;
    float len = length(d);
    d = len > 0.01 ? d / len : vec2(1.0, 0.0);
    float reach = REACH * uPx;
    float along = position.x < 0.5 ? -reach : len + reach;
    float across = position.y * reach;
    vec2 p = pa + d * along + vec2(-d.y, d.x) * across;
    gl_Position = vec4(p / (0.5 * uView), 0.0, 1.0);
    vAt = vec2(along, across);
    vLength = len;
  }
`;

const lineFragment = /* glsl */ `
  uniform vec3 uColour;
  uniform float uPx;
  in vec2 vAt;
  flat in float vLength;
  out vec4 outColor;
  void main() {
    // How far from the line, px: round at its ends, so two stretches meet without a gap.
    float off = length(vec2(vAt.x - clamp(vAt.x, 0.0, vLength), vAt.y)) / uPx;
    float tube = 1.0 - smoothstep(${TUBE_PX.toFixed(1)} - 0.7, ${TUBE_PX.toFixed(1)} + 0.6, off);
    float hot = exp(-off * off * 1.1);
    float t = clamp(1.0 - off / ${GLOW_PX.toFixed(1)}, 0.0, 1.0);
    float glow = t * t * t * 0.85;
    // A neon tube: its colour in full, white along the middle, and round it the glow, which also darkens what is
    // behind it a little: over the bright core of the galaxy light alone would not be seen.
    vec3 light = mix(uColour * max(tube, glow), vec3(1.0), hot * 0.85);
    outColor = vec4(light, max(tube * 0.95, t * t * 0.6));
  }
`;

const layerVertex = /* glsl */ `
  out vec2 vUv;
  void main() {
    vUv = position.xy * 0.5 + 0.5;
    gl_Position = vec4(position.xy, 0.0, 1.0);
  }
`;

const layerFragment = /* glsl */ `
  uniform sampler2D tLines;
  in vec2 vUv;
  out vec4 outColor;
  void main() {
    vec4 c = texture(tLines, vUv);
    if (c.r + c.g + c.b <= 0.0) discard;
    outColor = c;
  }
`;

/** One stretch's strip: x from its start (0) to its end (1), y across it. */
const STRIP = new Float32Array([0, -1, 0, 1, -1, 0, 1, 1, 0, 0, -1, 0, 1, 1, 0, 0, 1, 0]);

export class NeonLayer {
  /** What lays the lines over the map; it stands among the overlay's markers. */
  readonly layer: THREE.Mesh<THREE.PlaneGeometry, THREE.ShaderMaterial>;
  private readonly scene = new THREE.Scene();
  private target: THREE.WebGLRenderTarget | null = null;
  private readonly uView = { value: new THREE.Vector2(1, 1) };
  private readonly uPx = { value: 1 };

  constructor(renderOrder: number) {
    this.layer = new THREE.Mesh(
      new THREE.PlaneGeometry(2, 2),
      new THREE.ShaderMaterial({
        glslVersion: THREE.GLSL3,
        vertexShader: layerVertex,
        fragmentShader: layerFragment,
        uniforms: { tLines: { value: null } },
        blending: THREE.CustomBlending,
        blendSrc: THREE.OneFactor,
        blendDst: THREE.OneMinusSrcAlphaFactor,
        transparent: true,
        depthTest: false,
        depthWrite: false,
      }),
    );
    this.layer.frustumCulled = false;
    this.layer.renderOrder = renderOrder;
    this.layer.visible = false;
  }

  /** A line through game points (at least two), drawn until it is removed. */
  add(pts: readonly GamePoint[], colour: number): NeonLine {
    const at = new Float32Array(pts.length * 3);
    pts.forEach((p, i) => at.set([p.x, p.y, -p.z], i * 3));
    const geo = new THREE.InstancedBufferGeometry();
    geo.setAttribute("position", new THREE.BufferAttribute(STRIP, 3));
    // The same points twice, one apart: where each stretch starts and where it ends.
    const points = new THREE.InstancedInterleavedBuffer(at, 3);
    geo.setAttribute("aFrom", new THREE.InterleavedBufferAttribute(points, 3, 0));
    geo.setAttribute("aTo", new THREE.InterleavedBufferAttribute(points, 3, 3));
    geo.instanceCount = pts.length - 1;
    const line = new THREE.Mesh(
      geo,
      new THREE.ShaderMaterial({
        glslVersion: THREE.GLSL3,
        vertexShader: lineVertex,
        fragmentShader: lineFragment,
        // The colour as it is written, not converted for lighting: the shader puts it on the screen itself.
        uniforms: { uColour: { value: new THREE.Color().setHex(colour, THREE.LinearSRGBColorSpace) }, uView: this.uView, uPx: this.uPx },
        blending: THREE.CustomBlending,
        blendEquation: THREE.MaxEquation,
        blendSrc: THREE.OneFactor,
        blendDst: THREE.OneFactor,
        side: THREE.DoubleSide,
        transparent: true,
        depthTest: false,
        depthWrite: false,
      }),
    );
    line.frustumCulled = false;
    this.scene.add(line);
    this.layer.visible = true;
    return line;
  }

  remove(line: NeonLine): void {
    this.scene.remove(line);
    line.geometry.dispose();
    line.material.dispose();
    if (this.scene.children.length) return;
    // No route on the map: nothing to lay over it, and no picture kept for it.
    this.layer.visible = false;
    this.target?.dispose();
    this.target = null;
  }

  /** The lines drawn into their picture, before the overlay is. `scale`: how wide, 1 = as close in. */
  render(renderer: THREE.WebGLRenderer, camera: THREE.Camera, scale: number): void {
    if (!this.layer.visible) return;
    const size = renderer.getDrawingBufferSize(this.uView.value);
    if (!this.target) {
      this.target = new THREE.WebGLRenderTarget(size.x, size.y, { depthBuffer: false });
      this.layer.material.uniforms.tLines!.value = this.target.texture;
    } else if (this.target.width !== size.x || this.target.height !== size.y) this.target.setSize(size.x, size.y);
    this.uPx.value = renderer.getPixelRatio() * scale;
    renderer.setRenderTarget(this.target);
    renderer.setClearColor(0x000000, 0);
    renderer.clear();
    renderer.render(this.scene, camera);
    renderer.setRenderTarget(null);
    renderer.setClearColor(0x05040a, 1);
  }

  dispose(): void {
    for (const l of [...this.scene.children]) this.remove(l as NeonLine);
    this.layer.geometry.dispose();
    this.layer.material.dispose();
  }
}

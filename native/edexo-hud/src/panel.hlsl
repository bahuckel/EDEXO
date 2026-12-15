// edexo_hud.dll B2: EDEXO's picture as a panel of its own in the cockpit, placed as a game panel is (HUD float, owner
// test only; docs/spec-hud-float-14122026.md §13.6-13.7). Drawn right after a game panel's draw, with that draw's
// instance buffer (slot 0) and the game's own placement data still bound: the panel record (t33), the camera's origin
// (b1 row 274) and its view-projection (b0 rows 4..7). The corners are ours (slot 1): a position in the game panel's
// own local space, from the panel's texture-to-local map, and a 0..1 picture coordinate.
// The pixel shader is the overlay's (overlay.hlsl PsMain). Compiled by build.mjs with fxc (kPanelVs).

cbuffer GameView : register(b0) { float4 view[12]; };      // rows 4..7: clip from camera-relative world
cbuffer GameFrame : register(b1) { float4 frame[275]; };   // row 274: the camera's origin

struct PanelRecord {
  uint4 head;      // x: bone base (0 = rigid), y: scale (float bits), z/w: rotation, four 16-bit parts
  float4 pos;      // xyz: the panel's position
  float4 rest[19];
};
StructuredBuffer<PanelRecord> panels : register(t33);

struct In {
  uint2 inst : INSTANCEANDMODELDATAINDEX;  // x: the panel's record
  float3 pos : POSITION;                   // in the panel's local space
  float2 uv : TEXCOORD0;                   // 0..1 across the picture
};

struct VsOut {
  float4 pos : SV_Position;
  float2 uv : TEXCOORD0;
};

VsOut VsPanel(In i) {
  PanelRecord r = panels[i.inst.x];
  float4 q = float4(r.head.z & 0xffff, r.head.z >> 16, r.head.w & 0xffff, r.head.w >> 16) / 32767.5 - 1.0;
  float3 v = i.pos;
  float3 w = v * (2.0 * q.w * q.w - 1.0) + 2.0 * dot(q.xyz, v) * q.xyz + 2.0 * q.w * cross(q.xyz, v);
  w = w * asfloat(r.head.y) + (r.pos.xyz - frame[274].xyz);
  float4 p = float4(w, 1.0);
  VsOut o;
  o.pos = float4(dot(view[4], p), dot(view[5], p), dot(view[6], p), dot(view[7], p));
  o.uv = i.uv;
  return o;
}

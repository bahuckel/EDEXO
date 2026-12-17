// edexo_hud.dll's texture fix (texfix.cpp, mode clean): a game picture copied mip by mip, alpha below the floor made 0
// (texfix.cpp then makes the faint islands empty on the CPU). Colour is kept, so filtering at a shape's edge does not
// darken it. One full-screen triangle per mip.
Texture2D<float4> src : register(t0);
cbuffer Clean : register(b0) {
  uint g_mip;
  float g_floor;
  float2 g_pad;
};

float4 VsFull(uint id : SV_VertexID) : SV_Position {
  float2 p = float2((id << 1) & 2, id & 2);
  return float4(p * float2(2, -2) + float2(-1, 1), 0, 1);
}

float4 PsClean(float4 pos : SV_Position) : SV_Target {
  float4 c = src.Load(int3(int2(pos.xy), g_mip));
  if (c.a < g_floor) c.a = 0;
  return c;
}

// edexo_hud.dll's antialiasing (aa.cpp): one full-screen triangle over the game's finished scene, before its HUD.
//
// The scene is drawn a fraction of a pixel aside each frame. Each pixel here finds where its piece of the world was in
// the frame before (from the depth and the game's two cameras), takes the smoothed picture from there, and adds this
// frame's sample to it. What does not fit the pixels around it any more (something moved, or came into view) is cut to
// what does.
Texture2D<float4> t_scene : register(t0);
Texture2D<float> t_depth : register(t1);     // reversed: near / distance, 0 at infinity
Texture2D<uint2> t_marks : register(t2);     // the game's stencil
Texture2D<float4> t_past : register(t3);     // the smoothed scene, and how many frames are in it
// its samples' swing, how near what is there was (-1: the cockpit, -2: held in the hands), and whether anything solid was there lately
Texture2D<float4> t_pastSwing : register(t4);
// The game's camera: 3 columns, the near plane, forward, the position. The solid things', then the sky's.
Buffer<float4> t_cam : register(t5);
Buffer<float4> t_pastCam : register(t6);
SamplerState s_linear : register(s0);

cbuffer Aa : register(b13) {
  float2 g_size;   // pixels
  float2 g_shift;  // how far aside this frame was drawn, pixels
  uint g_fresh;    // 1: nothing from before counts
  // The strength (aa.cpp's kStrengths):
  float g_least;   // the least a new frame adds to a picture that stands still
  float g_moving;  // and to one that moves
  float g_near;    // how far from the pixels around it the past may be
  float g_lines;   // how much further where thin lines come and go
  float g_slow;    // 1: that only in a picture that hardly moves
  float g_sharp;   // how much of what reading between pixels softened is put back in what is shown
  float g_soft;    // how far a pixel takes in the ones around it, pixels; 0: its own sample only
};

static const float kWhite = 5;     // the game's exposure shows about five times the scene's mean as nearly white
static const uint kCockpit = 0x80;  // the stencil bit of what moves with the camera: the cockpit, the SRV
static const uint kSky = 6;         // the row the sky's camera begins at
static const float kHeld = 1.2;    // on foot nothing says so: what is nearer than this (metres) may be held in the hands

struct Screen {
  float4 pos : SV_Position;
  nointerpolation float3 toX : X;  // this frame's (x, y, 1) on the screen, to the last frame's x, y and w
  nointerpolation float3 toY : Y;
  nointerpolation float3 toW : W;
  nointerpolation float3 skyToX : SKYX;  // the same for the sky
  nointerpolation float3 skyToY : SKYY;
  nointerpolation float3 skyToW : SKYW;
  nointerpolation float3 step : STEP;  // the camera's own way since, for something at distance 1 / depth
  nointerpolation float3 light : LIGHT;  // the scene's brightness; whether the last frame counts; the brightness' log
};

float Brightest(float3 c) { return max(c.r, max(c.g, c.b)); }

float3 Sane(float3 c) { return min(max(c, 0), 64000); }  // max(NaN, 0) is 0

// Rows for clip x, y and w from a position relative to the camera.
float3x3 ToClip(Buffer<float4> cam, uint first) {
  const float4 a = cam[first], b = cam[first + 1], c = cam[first + 2];
  return float3x3(a.x, b.x, c.x, a.y, b.y, c.y, a.w, b.w, c.w);
}

float3x3 Inverse(float3x3 m) {
  const float3 a = cross(m[1], m[2]), b = cross(m[2], m[0]), c = cross(m[0], m[1]);
  return transpose(float3x3(a, b, c)) / dot(m[0], a);
}

Screen VsAa(uint id : SV_VertexID) {
  Screen o;
  const float2 p = float2((id << 1) & 2, id & 2);
  o.pos = float4(p * float2(2, -2) + float2(-1, 1), 0, 1);

  const float3x3 now = ToClip(t_cam, 0), past = ToClip(t_pastCam, 0);
  const float3x3 turn = mul(past, Inverse(now)), skyTurn = mul(ToClip(t_pastCam, kSky), Inverse(ToClip(t_cam, kSky)));
  o.toX = turn[0];
  o.toY = turn[1];
  o.toW = turn[2];
  // No camera the sky's turn can be read from (what was drawn there brought other constants): the solid things' one.
  const bool skyFits = all(abs(skyTurn[0]) + abs(skyTurn[1]) + abs(skyTurn[2]) < 1e6);
  o.skyToX = skyFits ? skyTurn[0] : turn[0];
  o.skyToY = skyFits ? skyTurn[1] : turn[1];
  o.skyToW = skyFits ? skyTurn[2] : turn[2];
  const float nearNow = t_cam[3].z;
  o.step = mul(past, t_cam[5].xyz - t_pastCam[5].xyz) / nearNow;
  // Another camera (a cut, a map, another lens), or none that can be read: this frame starts anew.
  const bool same = !g_fresh && nearNow > 0 && nearNow == t_pastCam[3].z && dot(now[2], past[2]) > 0.9 &&
                    all(abs(o.step) < 1e9) && all(abs(turn[0]) + abs(turn[1]) + abs(turn[2]) < 1e6);

  // How bright the scene is: the mean of 256 points, followed slowly, at once where it is another by far. Kept in the
  // picture's first pixel, as a logarithm: a very dark scene's own value is too small for its half floats to move.
  float sum = 0;
  for (uint i = 0; i < 256; ++i) {
    const float2 at = (float2(i & 15, i >> 4) + 0.5) / 16 * g_size;
    sum += min(Brightest(Sane(t_scene.Load(int3(at, 0)).rgb)), 1000);
  }
  const float mean = log2(max(sum / 256, 1e-7));
  const float before = t_past.Load(int3(0, 0, 0)).a;
  const float light = same && abs(mean - before) < 3 ? lerp(before, mean, 0.05) : mean;
  o.light = float3(exp2(light), same, light);
  return o;
}

// Colours are weighed as the eye will see them, after the game's own exposure: a lone very bright sample must not
// outweigh its neighbours. x / (1 + x), per brightest channel, with what is nearly white as 1.
float3 Squeeze(float3 c, float unit) { return c / (unit + Brightest(c)); }
// Back again. Between colours far apart the mix can come out as next to 1, brighter than any of them: `most` is the brightest.
float3 Unsqueeze(float3 c, float unit, float most) {
  const float3 back = c * unit / max(1 - Brightest(c), 1e-7);
  return back * min(1, most / max(Brightest(back), 1e-9));
}

float3 ToYcc(float3 c) { return float3(dot(c, float3(0.25, 0.5, 0.25)), dot(c, float3(0.5, 0, -0.5)), dot(c, float3(-0.25, 0.5, -0.25))); }
float3 FromYcc(float3 c) { return float3(c.x + c.y - c.z, c.x + c.z, c.x - c.y - c.z); }

// The smoothed picture between its pixels, with a sharp (Catmull-Rom) filter: five bilinear reads, corners left out.
float3 Past(float2 at) {
  const float2 mid = floor(at - 0.5) + 0.5, f = at - mid;
  const float2 w0 = f * (-0.5 + f * (1 - 0.5 * f));
  const float2 w1 = 1 + f * f * (-2.5 + 1.5 * f);
  const float2 w2 = f * (0.5 + f * (2 - 1.5 * f));
  const float2 w3 = f * f * (-0.5 + 0.5 * f);
  const float2 w12 = w1 + w2;
  const float2 a = (mid - 1) / g_size, b = (mid + w2 / w12) / g_size, c = (mid + 2) / g_size;
  float4 sum = float4(t_past.SampleLevel(s_linear, b, 0).rgb, 1) * (w12.x * w12.y);
  sum += float4(t_past.SampleLevel(s_linear, float2(b.x, a.y), 0).rgb, 1) * (w12.x * w0.y);
  sum += float4(t_past.SampleLevel(s_linear, float2(a.x, b.y), 0).rgb, 1) * (w0.x * w12.y);
  sum += float4(t_past.SampleLevel(s_linear, float2(c.x, b.y), 0).rgb, 1) * (w3.x * w12.y);
  sum += float4(t_past.SampleLevel(s_linear, float2(b.x, c.y), 0).rgb, 1) * (w12.x * w3.y);
  return max(sum.rgb / sum.a, 0);
}

struct Out {
  float4 smooth : SV_Target0;  // kept for the next frame
  float4 swing : SV_Target1;   // likewise: how the samples here go up and down, how far, how near this is, whether solid
  float4 scene : SV_Target2;   // the game's scene
};

float2 OnScreen(float3 p) { return (p.xy / p.z * float2(0.5, -0.5) + 0.5) * g_size; }  // pixels

Out PsAa(Screen i) {
  const int2 p = int2(i.pos.xy);
  const int2 last = int2(g_size) - 1;
  const float unit = i.light.x * kWhite;

  float3 sum = 0, squares = 0, low = 1e9, high = -1e9, own = 0;
  float nearest = -1, most = 0, weights = 0;
  int2 nearestAt = p;
  for (int y = -1; y <= 1; ++y)
    for (int x = -1; x <= 1; ++x) {
      const int2 q = clamp(p + int2(x, y), 0, last);
      const float3 plain = Sane(t_scene.Load(int3(q, 0)).rgb);
      const float3 c = ToYcc(Squeeze(plain, unit));
      most = max(most, Brightest(plain));
      sum += c;
      squares += c * c;
      low = min(low, c);
      high = max(high, c);
      // This frame's samples lie aside of the pixels' middles: each counts by how far it is from this one's.
      const float2 aside = float2(x, y) - g_shift;
      const float weight = g_soft > 0 ? exp(-dot(aside, aside) / (2 * g_soft * g_soft)) : x == 0 && y == 0;
      own += c * weight;
      weights += weight;
      // An edge moves with what is in front: the nearest of the nine says where all of them came from.
      const float d = t_depth.Load(int3(q, 0));
      if (d > nearest) {
        nearest = d;
        nearestAt = q;
      }
    }

  own /= weights;

  // Where that was in the last frame.
  const float2 seen = (float2(nearestAt) + 0.5 - g_shift) / g_size;
  bool cockpit = t_marks.Load(int3(nearestAt, 0)).g & kCockpit;
  const float3 at = float3(seen * float2(2, -2) + float2(-1, 1), 1);
  const float3 turned = nearest > 0 ? float3(dot(i.toX, at), dot(i.toY, at), dot(i.toW, at))
                                    : float3(dot(i.skyToX, at), dot(i.skyToY, at), dot(i.skyToW, at));
  const float3 was = turned + (cockpit ? 0 : i.step * nearest);
  float2 way = OnScreen(was) - seen * g_size;
  bool there = i.light.y > 0 && was.z > 0;
  bool held = false;
  if (there && (cockpit || nearest * kHeld > t_cam[3].z)) {
    // The cockpit goes with the ship: it is where it was, unless the pilot looks about in it, then it turns past like
    // the world. The one that fits what is here better; where both do, it does not matter. The same for what is in the
    // hands, or a wall as near as that.
    const float3 here = sum / 9;
    const float3 a = here - ToYcc(Squeeze(t_past.SampleLevel(s_linear, i.pos.xy / g_size, 0).rgb, unit));
    const float3 b = here - ToYcc(Squeeze(t_past.SampleLevel(s_linear, (i.pos.xy + way) / g_size, 0).rgb, unit));
    if (dot(b, b) * 1.5 >= dot(a, a)) {
      way = 0;
      held = !cockpit;
      cockpit = true;
    }
  }
  const float2 from = i.pos.xy + way;
  there = there && all(from > 0) && all(from < g_size);

  Out o;
  float3 colour = Sane(t_scene.Load(int3(p, 0)).rgb), shown = colour;
  float age = 0;
  float2 swing = 0;
  float solid = nearest > 0;
  if (there) {
    const float3 pastPlain = Past(from);
    const float3 past = ToYcc(Squeeze(pastPlain, unit));
    const float speed = length(way);
    // This pixel's samples against the smoothed picture: their mean (x) and how far they go (y). A thin line that only
    // some of the shifted frames hit swings to both sides and its mean is near 0: the picture is right and is let be.
    // A real change goes one way: then the picture is cut to the pixels of now.
    const float off = own.x - past.x;
    // Something nearer that stood here and went another way has only just uncovered this: nothing of it may stay.
    const float then = t_pastSwing.Load(int3(clamp(int2(from), 0, last), 0)).z;
    const float3 its = turned + i.step * then * was.z;  // where that came from, had it been here now
    float apart = 0;
    if (then < -1.5 && !held) apart = 1;
    else if (cockpit || then < 0) apart = speed;
    else if (then * was.z > nearest) apart = its.z > 0 ? length(OnScreen(its) - OnScreen(was)) : 1;
    const float same = saturate(1 - apart);
    const float3 before = t_pastSwing.SampleLevel(s_linear, from / g_size, 0).xyw * same;
    swing = lerp(before.xy, float2(off, abs(off)), 0.2);
    solid = max(solid, before.z * 0.9);
    float slack = max(0, swing.y - 1.5 * abs(swing.x)) * g_lines * same * saturate(1 - speed * g_slow);
    // Not for what a hand holds, which has a way of its own, nor for the open sky of a picture that moves: the stars leave
    // no depth, a thin line does. Were either looked for in the wrong place, it would leave a row of copies behind it.
    slack *= held ? 0 : lerp(1, saturate(solid * 4), saturate(speed * 2));

    const float3 mean = sum / 9;
    const float3 spread = sqrt(max(squares / 9 - mean * mean, 0));
    const float3 a = max(low, mean - g_near * spread) - slack, b = min(high, mean + g_near * spread) + slack;
    const float3 reach = max((b - a) * 0.5, 1e-5), centre = (a + b) * 0.5;
    const float3 gap = abs(past - centre) / reach;
    const float cut = max(1, max(gap.x, max(gap.y, gap.z)));
    const float3 kept = centre + (past - centre) / cut;
    // Cut by far: something passed here on its own. What swung was no thin line, and is forgotten.
    swing *= 1 - saturate((cut - 1) / 3);

    // The first frames count alike (a plain mean), later ones a little less each. A picture cut hard is young again.
    const bool first = all(p == 0);
    age = first ? 16 : t_past.Load(int3(clamp(int2(from), 0, last), 0)).a;
    age = min(age, 64) / (cut > 1 ? min(cut, 4) : 1);
    // Reading the last picture between its pixels softens it a little each time: a moving one takes more of the new frame.
    const float moves = saturate(speed * 4);
    const float3 result = lerp(kept, own, max(lerp(g_least, g_moving, moves), 1 / (age + 1)));
    const float brightest = max(most, Brightest(pastPlain));
    colour = Sane(Unsqueeze(max(FromYcc(result), 0), unit, brightest));
    // Put back only in what is shown: kept, it would add up from frame to frame.
    float3 around = 0;
    [unroll] for (int s = 0; s < 4; ++s) {
      const float2 aside = float2(s < 2 ? s * 2 - 1 : 0, s < 2 ? 0 : s * 2 - 5);
      around += ToYcc(Squeeze(t_past.SampleLevel(s_linear, (from + aside) / g_size, 0).rgb, unit)) / 4;
    }
    const float2 beside = abs(frac(from) - 0.5);  // 0: a pixel's middle, where nothing was lost
    const float3 lost = (past - around) * saturate((beside.x + beside.y) * 2) * moves * g_sharp;
    const float3 crisp = clamp(result + lost, min(low, result), max(high, result));
    shown = Sane(Unsqueeze(max(FromYcc(crisp), 0), unit, brightest));
  }
  o.smooth = float4(colour, all(p == 0) ? i.light.z : min(age + 1, 64));
  o.swing = float4(swing, held ? -2 : cockpit ? -1 : nearest, solid);
  o.scene = float4(shown, 1);
  return o;
}

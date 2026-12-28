// EDEXO's frames made ready to be shrunk in real light (overlay.cpp EnsureImage).
#pragma once

#include <array>
#include <cmath>
#include <cstddef>
#include <cstdint>
#include <vector>

inline float LightOf(float screen) { return screen <= 0.04045f ? screen / 12.92f : powf((screen + 0.055f) / 1.055f, 2.4f); }
inline float ScreenOf(float light) { return light <= 0.0031308f ? light * 12.92f : 1.055f * powf(light, 1 / 2.4f) - 0.055f; }

/*
  The picture is drawn two or three times as large as it is seen, and its smaller levels are averages. Averaged as screen
  colours, a bright stroke thinner than a pixel comes out far too dark: small letters lost their thin parts. The texture
  is therefore an _SRGB one, which the graphics card averages as light. Chromium's frames have the screen colour already
  multiplied by the alpha, and that product read as a screen colour would darken every half-clear pixel (a line's glow):
  here it becomes the screen colour of the light multiplied by the alpha. Opaque and empty pixels stay as they are.
*/
inline void MultiplyAsLight(uint8_t* px, size_t pixels) {
  static const std::vector<std::array<uint8_t, 256>> table = [] {
    std::vector<std::array<uint8_t, 256>> t(256);
    for (int a = 1; a < 256; ++a)
      for (int c = 0; c < 256; ++c) {
        const float screen = c < a ? static_cast<float>(c) / static_cast<float>(a) : 1.0f;
        t[a][c] = static_cast<uint8_t>(ScreenOf(LightOf(screen) * static_cast<float>(a) / 255.0f) * 255.0f + 0.5f);
      }
    return t;
  }();
  for (uint8_t* const end = px + pixels * 4; px < end; px += 4) {
    if (px[3] == 255 || px[3] == 0) continue;
    const auto& of = table[px[3]];
    for (int i = 0; i < 3; ++i) px[i] = of[px[i]];
  }
}

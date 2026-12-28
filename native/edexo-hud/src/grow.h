// The HUD's panels drawn larger than they are set (a vehicle whose cockpit shows them small; overlay.cpp g_grow).
#pragma once

#include <algorithm>
#include <cstring>

constexpr int kGrowMost = 8;

/*
  r: each panel's x, y, width and height limit (0 = none), in shares of its surface; on: which surface it is on, below 0
  when it is not drawn. A panel grows from the middle of its top edge: its middle stays where it is, and it does not
  move up and down as its content changes. Panels that would run into each other grow as one, about the middle of their
  common top edge, so the gaps between them grow too and nothing covers a neighbour.
*/
inline void GrowRects(float (*r)[4], const int* on, int n, float by) {
  n = (std::min)(n, kGrowMost);
  int group[kGrowMost];
  float was[kGrowMost][4];
  for (int i = 0; i < n; ++i) group[i] = i;
  memcpy(was, r, sizeof(float) * 4 * static_cast<size_t>(n));
  auto meet = [&](int a, int b) {
    if (on[a] < 0 || on[a] != on[b] || group[a] == group[b]) return false;
    const float bottomA = r[a][3] > 0 ? r[a][1] + r[a][3] : 1e9f, bottomB = r[b][3] > 0 ? r[b][1] + r[b][3] : 1e9f;
    return r[a][0] < r[b][0] + r[b][2] && r[b][0] < r[a][0] + r[a][2] && r[a][1] < bottomB && r[b][1] < bottomA;
  };
  for (;;) {  // ends: every round but the last joins two groups
    for (int g = 0; g < n; ++g) {
      float left = 1e9f, right = -1e9f, top = 1e9f;
      for (int i = 0; i < n; ++i) {
        if (group[i] != g || on[i] < 0) continue;
        left = (std::min)(left, was[i][0]);
        right = (std::max)(right, was[i][0] + was[i][2]);
        top = (std::min)(top, was[i][1]);
      }
      const float mid = (left + right) * 0.5f;
      for (int i = 0; i < n; ++i) {
        if (group[i] != g || on[i] < 0) continue;
        r[i][0] = mid + (was[i][0] - mid) * by;
        r[i][1] = top + (was[i][1] - top) * by;
        r[i][2] = was[i][2] * by;
        r[i][3] = was[i][3] * by;
      }
    }
    int a = -1, b = -1;
    for (int i = 0; i < n && a < 0; ++i)
      for (int j = i + 1; j < n && a < 0; ++j)
        if (meet(i, j)) a = i, b = j;
    if (a < 0) return;
    const int from = group[b], to = group[a];
    for (int i = 0; i < n; ++i)
      if (group[i] == from) group[i] = to;
  }
}

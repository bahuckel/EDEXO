// edexo_hud.dll: how bright the game draws its own HUD, for the log. See gamelight.h.
#include <windows.h>
#include <d3d11_1.h>

#include <cmath>
#include <cstring>

#include "gamelight.h"
#include "log.h"

namespace {

// The rows overlay.hlsl reads: 61 to 90 of the shared constants (b1), 0 to 8 of the panel's own (b2).
constexpr UINT kSharedAt = 61, kShared = 30, kPanel = 9;
constexpr ULONGLONG kEveryMs = 1000, kGoneMs = 5000;
constexpr int kMostLines = 60;  // of a session

ID3D11Buffer* r_copy = nullptr;
bool r_asked = false;
ULONGLONG r_askedAt = 0;
float r_told[4] = {};
int r_lines = 0;

bool CopyRows(ID3D11DeviceContext* c, ID3D11DeviceContext1* c1, UINT slot, UINT from, UINT rows, UINT to) {
  ID3D11Buffer* b = nullptr;
  UINT first = 0, count = 0;  // in rows, where the game binds a part of a larger buffer
  if (c1) c1->PSGetConstantBuffers1(slot, 1, &b, &first, &count);
  else c->PSGetConstantBuffers(slot, 1, &b);
  if (!b) return false;
  D3D11_BUFFER_DESC d{};
  b->GetDesc(&d);
  const D3D11_BOX box{(first + from) * 16, 0, 0, (first + from + rows) * 16, 1, 1};
  const bool ok = box.right <= d.ByteWidth;
  if (ok) c->CopySubresourceRegion(r_copy, 0, to * 16, 0, 0, b, 0, &box);
  b->Release();
  return ok;
}

void Tell(const float (*shared)[4], const float (*panel)[4]) {
  auto row = [&](UINT n) { return shared[n - kSharedAt]; };
  const float now[4] = {panel[0][0] * (std::fmax)(panel[8][0], (std::fmax)(panel[8][1], panel[8][2])), row(84)[2], row(61)[1],
                        row(90)[1]};
  bool moved = r_lines == 0;
  for (int i = 0; i < 4; ++i) moved = moved || !(std::fabs(now[i] - r_told[i]) <= 0.1f * std::fabs(r_told[i]));
  if (!moved || r_lines >= kMostLines) return;
  ++r_lines;
  memcpy(r_told, now, sizeof(now));
  const bool known = row(82)[3] == -1 && row(88)[3] == 1;
  Log("game HUD brightness: %.4g (panel %.4g, set %.4g, exposure %.4g and %.4g)%s", now[0] * now[1] * now[2] * now[3], now[0],
      now[1], now[2], now[3], known ? "" : "; not where it is known to be: the brightness of the settings instead");
}

}  // namespace

void GameLightNote(ID3D11DeviceContext* c) {
  const ULONGLONG now = GetTickCount64();
  if (r_asked) {
    D3D11_MAPPED_SUBRESOURCE m{};
    if (SUCCEEDED(c->Map(r_copy, 0, D3D11_MAP_READ, D3D11_MAP_FLAG_DO_NOT_WAIT, &m))) {
      float rows[kShared + kPanel][4];
      memcpy(rows, m.pData, sizeof(rows));
      c->Unmap(r_copy, 0);
      r_asked = false;
      Tell(rows, rows + kShared);
    } else if (now - r_askedAt > kGoneMs) {
      r_asked = false;
    }
    return;
  }
  if (now - r_askedAt < kEveryMs || r_lines >= kMostLines) return;
  r_askedAt = now;
  ID3D11Device* dev = nullptr;
  c->GetDevice(&dev);
  if (!dev) return;
  if (!r_copy) {
    D3D11_BUFFER_DESC d{};
    d.ByteWidth = (kShared + kPanel) * 16;
    d.Usage = D3D11_USAGE_STAGING;
    d.CPUAccessFlags = D3D11_CPU_ACCESS_READ;
    if (FAILED(dev->CreateBuffer(&d, nullptr, &r_copy))) r_copy = nullptr;
  }
  dev->Release();
  if (!r_copy) return;
  ID3D11DeviceContext1* c1 = nullptr;
  if (FAILED(c->QueryInterface(__uuidof(ID3D11DeviceContext1), reinterpret_cast<void**>(&c1)))) c1 = nullptr;
  r_asked = CopyRows(c, c1, 1, kSharedAt, kShared, 0) && CopyRows(c, c1, 2, 0, kPanel, kShared);
  if (c1) c1->Release();
}

void GameLightForgetDevice() {
  if (r_copy) r_copy->Release();
  r_copy = nullptr;
  r_asked = false;
}

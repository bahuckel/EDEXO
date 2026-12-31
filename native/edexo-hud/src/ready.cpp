// edexo_hud.dll: EDEXO's pictures put on the graphics card by the thread that receives them. See ready.h.
#include "ready.h"

#include <windows.h>

#include "log.h"

namespace {

SRWLOCK g_devLock = SRWLOCK_INIT;
ID3D11Device* g_makeOn = nullptr;       // held; null: none, or not one for this
ID3D11Device* r_lookedInto = nullptr;  // the drawing thread's: an address to compare with

template <typename T>
void Rel(T*& p) {
  if (p) p->Release();
  p = nullptr;
}

bool MakesOnAnyThread(ID3D11Device* dev) {
  if (dev->GetCreationFlags() & D3D11_CREATE_DEVICE_SINGLETHREADED) return false;
  D3D11_FEATURE_DATA_THREADING t{};
  return SUCCEEDED(dev->CheckFeatureSupport(D3D11_FEATURE_THREADING, &t, sizeof(t))) && t.DriverConcurrentCreates;
}

}  // namespace

DXGI_FORMAT PictureFormat(bool bgra) { return bgra ? DXGI_FORMAT_B8G8R8A8_UNORM_SRGB : DXGI_FORMAT_R8G8B8A8_UNORM_SRGB; }

bool MakeMipTexture(ID3D11Device* dev, UINT w, UINT h, DXGI_FORMAT f, ID3D11Texture2D** tex, ID3D11ShaderResourceView** view) {
  UINT support = 0;
  constexpr UINT kNeeds = D3D11_FORMAT_SUPPORT_MIP_AUTOGEN | D3D11_FORMAT_SUPPORT_RENDER_TARGET;
  if (FAILED(dev->CheckFormatSupport(f, &support)) || (support & kNeeds) != kNeeds) return false;
  D3D11_TEXTURE2D_DESC d{};
  d.Width = w;
  d.Height = h;
  d.MipLevels = 0;  // every level down to 1x1
  d.ArraySize = 1;
  d.Format = f;
  d.SampleDesc.Count = 1;
  d.Usage = D3D11_USAGE_DEFAULT;
  d.BindFlags = D3D11_BIND_SHADER_RESOURCE | D3D11_BIND_RENDER_TARGET;
  d.MiscFlags = D3D11_RESOURCE_MISC_GENERATE_MIPS;
  if (SUCCEEDED(dev->CreateTexture2D(&d, nullptr, tex)) && SUCCEEDED(dev->CreateShaderResourceView(*tex, nullptr, view)))
    return true;
  Rel(*tex);
  return false;
}

void ReadyFor(ID3D11Device* dev) {
  if (dev == r_lookedInto) return;
  r_lookedInto = dev;
  const bool can = MakesOnAnyThread(dev);
  if (can) dev->AddRef();
  AcquireSRWLockExclusive(&g_devLock);
  ID3D11Device* before = g_makeOn;
  g_makeOn = can ? dev : nullptr;
  ReleaseSRWLockExclusive(&g_devLock);
  Rel(before);
  if (!can) Log("overlay: this device makes textures on one thread at a time: pictures are handed over while drawing");
}

void ReadyForget() {
  r_lookedInto = nullptr;
  AcquireSRWLockExclusive(&g_devLock);
  ID3D11Device* before = g_makeOn;
  g_makeOn = nullptr;
  ReleaseSRWLockExclusive(&g_devLock);
  Rel(before);
}

bool ReadyMake(const uint8_t* px, UINT w, UINT h, bool bgra, const UINT* size, Ready* out) {
  AcquireSRWLockShared(&g_devLock);
  ID3D11Device* dev = g_makeOn;
  if (dev) dev->AddRef();
  ReleaseSRWLockShared(&g_devLock);
  if (!dev) return false;
  D3D11_TEXTURE2D_DESC d{};
  d.Width = w;
  d.Height = h;
  d.MipLevels = d.ArraySize = 1;
  d.Format = PictureFormat(bgra);
  d.SampleDesc.Count = 1;
  d.Usage = D3D11_USAGE_IMMUTABLE;
  d.BindFlags = D3D11_BIND_SHADER_RESOURCE;
  const D3D11_SUBRESOURCE_DATA data{px, w * 4, 0};
  bool ok = SUCCEEDED(dev->CreateTexture2D(&d, &data, &out->part));
  if (ok && size) ok = MakeMipTexture(dev, size[0], size[1], d.Format, &out->whole, &out->view);
  if (!ok) Rel(out->part);
  out->on = dev;
  dev->Release();
  return ok;
}

void ReadyRelease(std::vector<Ready>& list) {
  for (Ready& r : list) {
    Rel(r.part);
    Rel(r.view);
    Rel(r.whole);
  }
  list.clear();
}

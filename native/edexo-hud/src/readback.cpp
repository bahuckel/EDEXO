// readback.h: reading a settings file and a piece of a GPU buffer.
#include "readback.h"

#include <share.h>

#include <cstdio>

namespace {
std::wstring Trim(const std::wstring& s) {
  size_t a = s.find_first_not_of(L" \t\r\n");
  size_t b = s.find_last_not_of(L" \t\r\n");
  return a == std::wstring::npos ? L"" : s.substr(a, b - a + 1);
}
}  // namespace

bool ReadIniFile(const std::wstring& path, const std::function<void(const std::wstring&, const std::wstring&)>& on) {
  // shared: EDEXO may read or write it at the same moment (_wfopen_s would ask for it alone)
  FILE* f = _wfsopen(path.c_str(), L"rt, ccs=UTF-8", _SH_DENYNO);
  if (!f) return false;
  wchar_t line[1024];
  while (fgetws(line, 1024, f)) {
    std::wstring l = line;
    size_t c = l.find_first_of(L";#");
    if (c != std::wstring::npos) l = l.substr(0, c);
    size_t eq = l.find(L'=');
    if (eq != std::wstring::npos) on(Trim(l.substr(0, eq)), Trim(l.substr(eq + 1)));
  }
  fclose(f);
  return true;
}

bool ReadBuffer(ID3D11Device* dev, ID3D11DeviceContext* ctx, ID3D11Buffer* b, UINT offset, UINT bytes,
                std::vector<uint8_t>* out, PastEnd pastEnd) {
  out->clear();
  if (!b || !bytes) return false;
  D3D11_BUFFER_DESC d;
  b->GetDesc(&d);
  if (offset >= d.ByteWidth) return false;
  if (offset + bytes > d.ByteWidth) {
    if (pastEnd == PastEnd::kFail) return false;
    bytes = d.ByteWidth - offset;
  }
  D3D11_BUFFER_DESC sd{};
  sd.ByteWidth = (bytes + 15) & ~15u;
  sd.Usage = D3D11_USAGE_STAGING;
  sd.CPUAccessFlags = D3D11_CPU_ACCESS_READ;
  ID3D11Buffer* st = nullptr;
  if (FAILED(dev->CreateBuffer(&sd, nullptr, &st))) return false;
  D3D11_BOX box{offset, 0, 0, offset + bytes, 1, 1};
  ctx->CopySubresourceRegion(st, 0, 0, 0, 0, b, 0, &box);
  D3D11_MAPPED_SUBRESOURCE m{};
  bool ok = false;
  if (SUCCEEDED(ctx->Map(st, 0, D3D11_MAP_READ, 0, &m))) {
    out->assign(static_cast<const uint8_t*>(m.pData), static_cast<const uint8_t*>(m.pData) + bytes);
    ctx->Unmap(st, 0);
    ok = true;
  }
  st->Release();
  return ok;
}

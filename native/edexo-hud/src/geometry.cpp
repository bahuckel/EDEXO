// edexo_hud.dll: the cockpit panels' geometry, measured on request (see geometry.h). Read-only: every read goes
// through a staging copy, waited on (a dump round only, a few draws, once).
#include <windows.h>
#include <d3d11.h>
#include <d3d11_1.h>

#include <cstdint>
#include <cstdio>
#include <cstring>
#include <string>
#include <unordered_map>
#include <vector>

#include "geometry.h"
#include "log.h"
#include "overlay.h"

namespace {

struct Elem {
  std::string name;
  UINT index, format, slot, offset, perInstance;
};

SRWLOCK g_layoutLock = SRWLOCK_INIT;
std::unordered_map<ID3D11InputLayout*, std::vector<Elem>>* g_layouts = nullptr;
LONG g_round = 0;
int g_left = 0;
int g_seq = 0;

constexpr int kPerRound = 24;

bool ReadBuffer(ID3D11Device* dev, ID3D11DeviceContext* ctx, ID3D11Buffer* b, UINT offset, UINT bytes,
                std::vector<uint8_t>* out) {
  out->clear();
  if (!b || !bytes) return false;
  D3D11_BUFFER_DESC d;
  b->GetDesc(&d);
  if (offset >= d.ByteWidth) return false;
  if (offset + bytes > d.ByteWidth) bytes = d.ByteWidth - offset;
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

// Floats, four to a group: "(a b c d) (e f g h)"; a dword that is not a plain float is shown as hex too.
std::string Floats(const uint8_t* p, size_t bytes) {
  std::string s;
  char buf[48];
  for (size_t i = 0; i + 4 <= bytes; i += 4) {
    float f;
    UINT u;
    memcpy(&f, p + i, 4);
    memcpy(&u, p + i, 4);
    if (i % 16 == 0) s += i ? ") (" : "(";
    else s += ' ';
    const bool plain = (f == f) && (f > -1e7f && f < 1e7f) && (u == 0 || (f > 1e-6f || f < -1e-6f));
    if (plain) snprintf(buf, sizeof(buf), "%.5g", f);
    else snprintf(buf, sizeof(buf), "#%08X", u);
    s += buf;
  }
  if (!s.empty()) s += ")";
  return s;
}

void LogConstants(ID3D11Device* dev, ID3D11DeviceContext* ctx, const char* stage, UINT slot, ID3D11Buffer* cb,
                  UINT first, UINT num) {
  if (!cb) return;
  D3D11_BUFFER_DESC d;
  cb->GetDesc(&d);
  // first/num in constants (16 bytes) when the game binds a part of the buffer (ID3D11DeviceContext1)
  const UINT off = first * 16;
  UINT bytes = num ? num * 16 : d.ByteWidth;
  if (bytes > 64 * 16) bytes = 64 * 16;  // rows 0..63 are enough to see what moves
  std::vector<uint8_t> data;
  if (!ReadBuffer(dev, ctx, cb, off, bytes, &data)) {
    Log("    %s cb%u: %u bytes, not read", stage, slot, d.ByteWidth);
    return;
  }
  Log("    %s cb%u: %u bytes (bound from constant %u, %u constants)", stage, slot, d.ByteWidth, first, num);
  for (size_t r = 0; r * 16 < data.size(); r += 4)
    Log("      rows %zu..%zu: %s", r, r + 3, Floats(data.data() + r * 16, data.size() - r * 16 < 64 ? data.size() - r * 16 : 64).c_str());
}

}  // namespace

void GeomRecordLayout(ID3D11InputLayout* layout, const D3D11_INPUT_ELEMENT_DESC* elems, UINT n) {
  if (!layout || !elems) return;
  std::vector<Elem> v;
  for (UINT i = 0; i < n && i < 32; ++i)
    v.push_back({elems[i].SemanticName ? elems[i].SemanticName : "?", elems[i].SemanticIndex,
                 static_cast<UINT>(elems[i].Format), elems[i].InputSlot, elems[i].AlignedByteOffset,
                 elems[i].InputSlotClass == D3D11_INPUT_PER_INSTANCE_DATA ? 1u : 0u});
  AcquireSRWLockExclusive(&g_layoutLock);
  if (!g_layouts) g_layouts = new std::unordered_map<ID3D11InputLayout*, std::vector<Elem>>();
  (*g_layouts)[layout] = std::move(v);
  ReleaseSRWLockExclusive(&g_layoutLock);
}

void GeomOnPanelDraw(ID3D11Device* dev, ID3D11DeviceContext* ctx, const DrawArgs& a, UINT surfW, UINT surfH, UINT slot,
                     uint64_t vsHash) {
  const LONG round = OverlayDumpRound();
  if (!OverlayDumpWanted()) return;
  if (round != g_round) {
    g_round = round;
    g_left = kPerRound;
    g_seq = 0;
    Log("geometry: the next %d panel draws, in full", kPerRound);
  }
  if (g_left <= 0) return;
  --g_left;
  ++g_seq;
  // the panel's vertex shader, once a round (disassembled on the build PC; never shipped)
  static uint64_t savedHash = 0;
  static LONG savedRound = 0;
  if (vsHash && (vsHash != savedHash || savedRound != round)) {
    std::vector<uint8_t> code;
    if (VsCodeOf(vsHash, &code) && *LogDir()) {
      wchar_t path[MAX_PATH];
      swprintf_s(path, L"%s\\vs-%016llX.bin", LogDir(), vsHash);
      HANDLE h = CreateFileW(path, GENERIC_WRITE, 0, nullptr, CREATE_ALWAYS, FILE_ATTRIBUTE_NORMAL, nullptr);
      DWORD wrote = 0;
      if (h != INVALID_HANDLE_VALUE) {
        WriteFile(h, code.data(), static_cast<DWORD>(code.size()), &wrote, nullptr);
        CloseHandle(h);
      }
      Log("geometry: vertex shader %016llX saved (%zu bytes)", vsHash, code.size());
    }
    savedHash = vsHash;
    savedRound = round;
  }

  D3D11_PRIMITIVE_TOPOLOGY topo{};
  ctx->IAGetPrimitiveTopology(&topo);
  Log("geometry #%d: surface %ux%u at t%u; %s count %u instances %u start %u base %d start instance %u; topology %u",
      g_seq, surfW, surfH, slot, a.kind, a.count, a.instances, a.start, a.base, a.startInstance, static_cast<UINT>(topo));

  ID3D11InputLayout* il = nullptr;
  ctx->IAGetInputLayout(&il);
  bool perInstance[2] = {false, false};
  if (il) {
    std::string elems;
    AcquireSRWLockShared(&g_layoutLock);
    if (g_layouts) {
      auto it = g_layouts->find(il);
      if (it != g_layouts->end())
        for (const Elem& e : it->second) {
          if (e.slot < 2 && e.perInstance) perInstance[e.slot] = true;
          char buf[128];
          snprintf(buf, sizeof(buf), " [%s%u fmt %u slot %u +%u%s]", e.name.c_str(), e.index, e.format, e.slot, e.offset,
                   e.perInstance ? " per instance" : "");
          elems += buf;
        }
    }
    ReleaseSRWLockShared(&g_layoutLock);
    Log("    input layout %p:%s", static_cast<void*>(il), elems.empty() ? " (not seen created)" : elems.c_str());
    il->Release();
  } else {
    Log("    no input layout (vertices made in the shader)");
  }

  ID3D11Buffer* vbs[2] = {};
  UINT strides[2] = {}, offsets[2] = {};
  ctx->IAGetVertexBuffers(0, 2, vbs, strides, offsets);
  ID3D11Buffer* ib = nullptr;
  DXGI_FORMAT ifmt = DXGI_FORMAT_UNKNOWN;
  UINT ioff = 0;
  ctx->IAGetIndexBuffer(&ib, &ifmt, &ioff);

  UINT instanceWords[4] = {~0u, ~0u, ~0u, ~0u};  // the first instance's data (indices into the shader's buffers)
  // the vertices this draw reads: from its indices, or start..start+count
  UINT lo = a.start, hi = a.start + (a.count ? a.count - 1 : 0);
  if (a.indexed && ib) {
    const UINT isz = ifmt == DXGI_FORMAT_R32_UINT ? 4 : 2;
    std::vector<uint8_t> idx;
    if (ReadBuffer(dev, ctx, ib, ioff + a.start * isz, a.count * isz, &idx)) {
      std::string list;
      lo = 0xFFFFFFFF;
      hi = 0;
      for (size_t i = 0; i + isz <= idx.size(); i += isz) {
        UINT v = 0;
        memcpy(&v, idx.data() + i, isz);
        lo = v < lo ? v : lo;
        hi = v > hi ? v : hi;
        if (i / isz < 24) list += " " + std::to_string(v);
      }
      Log("    indices (format %u, offset %u):%s", static_cast<UINT>(ifmt), ioff, list.c_str());
      lo += static_cast<UINT>(a.base);
      hi += static_cast<UINT>(a.base);
    }
  }
  for (UINT s = 0; s < 2; ++s) {
    if (!vbs[s]) continue;
    D3D11_BUFFER_DESC bd;
    vbs[s]->GetDesc(&bd);
    Log("    vb%u: stride %u, offset %u, buffer %u bytes (usage %u)", s, strides[s], offsets[s], bd.ByteWidth,
        static_cast<UINT>(bd.Usage));
    if (!strides[s]) continue;
    UINT first = perInstance[s] ? a.startInstance : lo, last = perInstance[s] ? a.startInstance + a.instances - 1 : hi;
    if (last < first || last - first > 15) last = first + 15;  // a quad or two: 16 vertices at most
    std::vector<uint8_t> v;
    if (ReadBuffer(dev, ctx, vbs[s], offsets[s] + first * strides[s], (last - first + 1) * strides[s], &v))
      for (UINT k = 0; (k + 1) * strides[s] <= v.size(); ++k) {
        Log("      %s%u: %s", perInstance[s] ? "instance " : "v", first + k,
            Floats(v.data() + k * strides[s], strides[s]).c_str());
        if (perInstance[s] && k == 0)
          for (UINT w = 0; w < 4 && (w + 1) * 4 <= strides[s]; ++w) memcpy(&instanceWords[w], v.data() + w * 4, 4);
      }
  }
  for (auto* b : vbs)
    if (b) b->Release();
  if (ib) ib->Release();

  // the vertex shader's constants and its instance buffer (EDWorld: an instance record at t33)
  ID3D11Buffer* cbs[4] = {};
  UINT firsts[4] = {}, nums[4] = {};
  ID3D11DeviceContext1* c1 = nullptr;
  if (SUCCEEDED(ctx->QueryInterface(__uuidof(ID3D11DeviceContext1), reinterpret_cast<void**>(&c1))) && c1) {
    c1->VSGetConstantBuffers1(0, 4, cbs, firsts, nums);
    c1->Release();
  } else {
    ctx->VSGetConstantBuffers(0, 4, cbs);
  }
  for (UINT s = 0; s < 4; ++s) {
    LogConstants(dev, ctx, "vs", s, cbs[s], firsts[s], nums[s]);
    if (cbs[s]) cbs[s]->Release();
  }
  ID3D11ShaderResourceView* vsrv[40] = {};
  ctx->VSGetShaderResources(0, 40, vsrv);
  for (UINT s = 0; s < 40; ++s) {
    if (!vsrv[s]) continue;
    D3D11_SHADER_RESOURCE_VIEW_DESC sd;
    vsrv[s]->GetDesc(&sd);
    ID3D11Resource* r = nullptr;
    vsrv[s]->GetResource(&r);
    ID3D11Buffer* buf = nullptr;
    if (r && SUCCEEDED(r->QueryInterface(__uuidof(ID3D11Buffer), reinterpret_cast<void**>(&buf))) && buf) {
      D3D11_BUFFER_DESC bd;
      buf->GetDesc(&bd);
      Log("    vs t%u: buffer %u bytes, stride %u, view dimension %u first %u count %u", s, bd.ByteWidth,
          bd.StructureByteStride, static_cast<UINT>(sd.ViewDimension), sd.Buffer.FirstElement, sd.Buffer.NumElements);
      const UINT rec = bd.StructureByteStride ? bd.StructureByteStride : 336;
      // the record at the draw's start instance, then at each word of the instance's data (which one the shader
      // uses is in its disassembly)
      UINT tried[5] = {a.startInstance, instanceWords[0], instanceWords[1], instanceWords[2], instanceWords[3]};
      for (int q = 0; q < 5; ++q) {
        const UINT idx = tried[q];
        bool dup = idx == ~0u || idx >= sd.Buffer.NumElements;
        for (int z = 0; z < q && !dup; ++z) dup = tried[z] == idx;
        if (dup) continue;
        std::vector<uint8_t> v;
        if (ReadBuffer(dev, ctx, buf, (sd.Buffer.FirstElement + idx) * rec, rec > 512 ? 512 : rec, &v)) {
          Log("      record %u (%s):", idx, q == 0 ? "start instance" : "an instance word");
          for (size_t r16 = 0; r16 * 16 < v.size(); r16 += 4)
            Log("        rows %zu..%zu: %s", r16, r16 + 3,
                Floats(v.data() + r16 * 16, v.size() - r16 * 16 < 64 ? v.size() - r16 * 16 : 64).c_str());
        }
      }
      buf->Release();
    } else {
      Log("    vs t%u: a texture (view dimension %u, format %u)", s, static_cast<UINT>(sd.ViewDimension),
          static_cast<UINT>(sd.Format));
    }
    if (r) r->Release();
    vsrv[s]->Release();
  }

  D3D11_VIEWPORT vp[2];
  UINT nvp = 2;
  ctx->RSGetViewports(&nvp, vp);
  ID3D11RenderTargetView* rtv = nullptr;
  ctx->OMGetRenderTargets(1, &rtv, nullptr);
  UINT rw = 0, rh = 0;
  if (rtv) {
    ID3D11Resource* r = nullptr;
    rtv->GetResource(&r);
    ID3D11Texture2D* t = nullptr;
    if (r && SUCCEEDED(r->QueryInterface(__uuidof(ID3D11Texture2D), reinterpret_cast<void**>(&t))) && t) {
      D3D11_TEXTURE2D_DESC td;
      t->GetDesc(&td);
      rw = td.Width;
      rh = td.Height;
      t->Release();
    }
    if (r) r->Release();
    rtv->Release();
  }
  Log("    viewport %.0f,%.0f %.0fx%.0f depth %.2f..%.2f; target %ux%u", vp[0].TopLeftX, vp[0].TopLeftY, vp[0].Width,
      vp[0].Height, vp[0].MinDepth, vp[0].MaxDepth, rw, rh);
}

bool GeomLayoutIsPanel(ID3D11InputLayout* layout) {
  bool inst = false, a = false, b = false;
  AcquireSRWLockShared(&g_layoutLock);
  if (g_layouts) {
    auto it = g_layouts->find(layout);
    if (it != g_layouts->end())
      for (const Elem& e : it->second) {
        if (e.name == "INSTANCEANDMODELDATAINDEX" && e.slot == 0 && e.perInstance && e.format == DXGI_FORMAT_R32G32_UINT)
          inst = true;
        if (e.name == "PACKEDVERTEXDATAA" && e.slot == 1 && e.offset == 0 && e.format == DXGI_FORMAT_R32G32B32A32_UINT)
          a = true;
        if (e.name == "PACKEDVERTEXDATAB" && e.slot == 1 && e.offset == 16 && e.format == DXGI_FORMAT_R32G32B32A32_UINT)
          b = true;
      }
  }
  ReleaseSRWLockShared(&g_layoutLock);
  return inst && a && b;
}

// fileout.h: the DLL's file writers.
#include "fileout.h"

#include <algorithm>
#include <utility>

bool WritePng(IWICImagingFactory* wic, const std::wstring& path, UINT w, UINT h, std::vector<uint8_t> rgba) {
  IWICStream* stream = nullptr;
  IWICBitmapEncoder* enc = nullptr;
  IWICBitmapFrameEncode* frame = nullptr;
  IPropertyBag2* props = nullptr;
  bool ok = false;
  WICPixelFormatGUID pf = GUID_WICPixelFormat32bppRGBA;
  if (wic && SUCCEEDED(wic->CreateStream(&stream)) &&
      SUCCEEDED(stream->InitializeFromFilename(path.c_str(), GENERIC_WRITE)) &&
      SUCCEEDED(wic->CreateEncoder(GUID_ContainerFormatPng, nullptr, &enc)) &&
      SUCCEEDED(enc->Initialize(stream, WICBitmapEncoderNoCache)) && SUCCEEDED(enc->CreateNewFrame(&frame, &props)) &&
      SUCCEEDED(frame->Initialize(props)) && SUCCEEDED(frame->SetSize(w, h)) && SUCCEEDED(frame->SetPixelFormat(&pf))) {
    // The encoder may take BGRA only: red and blue swapped in this copy.
    if (pf == GUID_WICPixelFormat32bppBGRA)
      for (size_t i = 0; i + 3 < rgba.size(); i += 4) std::swap(rgba[i], rgba[i + 2]);
    ok = (pf == GUID_WICPixelFormat32bppRGBA || pf == GUID_WICPixelFormat32bppBGRA) &&
         SUCCEEDED(frame->WritePixels(h, w * 4, static_cast<UINT>(rgba.size()), rgba.data())) &&
         SUCCEEDED(frame->Commit()) && SUCCEEDED(enc->Commit());
  }
  if (props) props->Release();
  if (frame) frame->Release();
  if (enc) enc->Release();
  if (stream) stream->Release();
  return ok;
}

bool WriteBytes(const std::wstring& path, const void* data, size_t size, bool onlyNew) {
  HANDLE h = CreateFileW(path.c_str(), GENERIC_WRITE, FILE_SHARE_READ, nullptr, onlyNew ? CREATE_NEW : CREATE_ALWAYS,
                         FILE_ATTRIBUTE_NORMAL, nullptr);
  if (h == INVALID_HANDLE_VALUE) return false;
  bool ok = true;
  const auto* p = static_cast<const uint8_t*>(data);
  while (ok && size) {
    const DWORD chunk = static_cast<DWORD>(std::min<size_t>(size, 1u << 30));
    DWORD wrote = 0;
    ok = WriteFile(h, p, chunk, &wrote, nullptr) && wrote == chunk;
    p += chunk;
    size -= chunk;
  }
  CloseHandle(h);
  return ok;
}

// Writing files from the DLL's worker threads, in one place (code review 2026-12-20: the overlay and the frame log each
// had their own copy of the PNG writer).
#pragma once
#include <windows.h>
#include <wincodec.h>

#include <cstddef>
#include <cstdint>
#include <string>
#include <vector>

// RGBA8 pixels (w x h, rows top down) as a PNG; false when WIC is missing or any step fails.
bool WritePng(IWICImagingFactory* wic, const std::wstring& path, UINT w, UINT h, std::vector<uint8_t> rgba);

// The bytes as a new file (replacing one there), written whole or false.
bool WriteBytes(const std::wstring& path, const void* data, size_t size);

// FNV-1a, 64 bit: the shaders' fingerprints (hooks.cpp; EDWorld's basis, so theirs match).
inline uint64_t Fnv1a(const void* data, size_t size) {
  uint64_t h = 1469598103934665603ull;
  const auto* p = static_cast<const unsigned char*>(data);
  for (size_t i = 0; i < size; ++i) {
    h ^= p[i];
    h *= 1099511628211ull;
  }
  return h;
}

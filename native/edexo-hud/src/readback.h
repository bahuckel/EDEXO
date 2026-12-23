// Reading back for the DLL's worker and its measurements: a settings file, a piece of a GPU buffer.
#pragma once
#include <windows.h>
#include <d3d11.h>

#include <cstdint>
#include <functional>
#include <string>
#include <vector>

// Every "key = value" line of a settings file, trimmed, comments (; #) cut off. False when it cannot be read now (not
// there, or held by whoever writes it): keep what was read before and try again.
bool ReadIniFile(const std::wstring& path, const std::function<void(const std::wstring& key, const std::wstring& value)>& on);

enum class PastEnd { kFail, kCut };

// `bytes` of a buffer from `offset`, through a staging copy; waits for the GPU. A range past the buffer's end fails or
// is cut to what is there.
bool ReadBuffer(ID3D11Device* dev, ID3D11DeviceContext* ctx, ID3D11Buffer* b, UINT offset, UINT bytes,
                std::vector<uint8_t>* out, PastEnd pastEnd = PastEnd::kFail);

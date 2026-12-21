// An optional extra part of the DLL: build.mjs --ext <folder> compiles that folder's sources in (a developer's own
// tools). A build without it, as every release is, has none: the two calls below do nothing.
#pragma once
#include <wincodec.h>

#include <string>
#include <vector>

#include "hooks.h"

#ifdef EDEXO_HUD_EXT
// Before a device and its context get their live tables: the part may add hooks, or put its own function in place of one
// that is there (and call that one from it).
void ExtHooks(std::vector<Hook>& device, std::vector<Hook>& context);
// The overlay's worker, every 300 ms; `dir` is the log's folder.
void ExtWorker(const std::wstring& dir, IWICImagingFactory* wic);
#else
inline void ExtHooks(std::vector<Hook>&, std::vector<Hook>&) {}
inline void ExtWorker(const std::wstring&, IWICImagingFactory*) {}
#endif

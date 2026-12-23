// An optional extra part of the DLL: build.mjs --ext <folder> compiles that folder's sources in (a developer's own
// tools). A build without it, as every release is, has none: the two calls below do nothing.
#pragma once
#include <wincodec.h>

#include <string>
#include <vector>

#include "hooks.h"

#ifdef EDEXO_HUD_EXT
// In the log's first line, and how EDEXO tells such a DLL (src/server/hudDllInstall.ts): its update by itself never puts
// one without the extra part in its place.
#define EDEXO_HUD_EXT_NOTE "edexo_hud.dll+ext "
// Before a device and its context get their live tables: the part may add hooks, or put its own function in place of one
// that is there (and call that one from it).
void ExtHooks(std::vector<Hook>& device, std::vector<Hook>& context);
// The overlay's worker, every 300 ms; `dir` is the log's folder.
void ExtWorker(const std::wstring& dir, IWICImagingFactory* wic);
#else
#define EDEXO_HUD_EXT_NOTE ""
inline void ExtHooks(std::vector<Hook>&, std::vector<Hook>&) {}
inline void ExtWorker(const std::wstring&, IWICImagingFactory*) {}
#endif

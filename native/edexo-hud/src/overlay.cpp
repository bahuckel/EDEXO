// edexo_hud.dll: EDEXO's picture drawn into an area of a cockpit panel's surface texture, so it rides the cockpit
// exactly as the game's own panel does. See overlay.h.
//
// The game renders its cockpit UI into a few surface textures, then draws each as a holo panel in the cockpit
// (hooks.cpp finds those draws). At such a draw of the chosen surface, the surface is copied into a texture of ours, the
// picture drawn into the copy, and the copy bound in the surface's place for that one draw; the game's own surface is
// never written. (Drawing into the surface itself built up: the game does not redraw every surface every frame, so the
// picture's soft edges were drawn over themselves until the next redraw, brighter, then reset: a pulse.) Every piece of
// pipeline state touched is saved first and put back.
#include <windows.h>
#include <d3d11.h>
#include <wincodec.h>

#include <algorithm>
#include <cmath>
#include <cstdlib>
#include <cstdint>
#include <cstdio>
#include <cwchar>
#include <deque>
#include <set>
#include <string>
#include <utility>
#include <vector>

#include "aa.h"
#include "ext.h"
#include "fileout.h"
#include "texfix.h"
#include "gamelight.h"
#include "geometry.h"
#include "giants.h"
#include "grow.h"
#include "guicolour.h"
#include "hudlayer.h"
#include "light.h"
#include "log.h"
#include "overlay.h"
#include "panel_vs.h"    // kPanelVs (fxc, build.mjs)
#include "overlay_ps.h"  // kOverlayPs (fxc, build.mjs)
#include "overlay_vs.h"  // kOverlayVs
#include "readback.h"
#include "ready.h"
#include "screen.h"

volatile bool g_overlayBusy = false;

namespace {

// HUD slots (owner 2026-12-15, spec §13.11): up to 8 pictures, each placed on its own. Slot 1 ([0]) is the file's
// top-level keys and the only one in the one-panel mode; slot K the `slotK.` keys, drawn while `slotmode = 1`.
constexpr int kMaxSlots = 8;
static_assert(kMaxSlots <= kHudLayerSlots);
struct SlotSet {
  bool present = false;
  UINT shapeW = 2200, shapeH = 1800;             // which surface, by its shape (EDWorld's sizes, at 4K)
  bool screen = false;                           // none: flat on the screen, for on foot (screen.h; SpotOf)
  float rect[4] = {0.03f, 0.38f, 0.24f, 0.24f};  // x, y, width, height as shares of the surface
  float turn = 0.0f;        // yaw: degrees about its upright middle line (place = panel)
  // 3D rotate (owner 2026-12-15): pitch tips the top edge toward the viewer (+), roll turns it in its own plane (+
  // clockwise); depth moves it along the panel's normal, toward the viewer (+), in shares of the surface's width.
  float pitch = 0.0f, roll = 0.0f, depth = 0.0f;
  float brightness = 1.0f;  // the picture's colour times this (the cockpit's holo panels glow)
  float opacity = 1.0f;
  // A dark see-through backing behind the picture, 0 (none) .. 1 (owner 2026-12-18: bright backgrounds made the HUD
  // hard to read; the game's own panels have one). On unless the file says otherwise.
  float shadow = 0.5f;
  // Behind the game's own HUD (hudlayer.h) instead of over the panels drawn before it; place = panel only.
  bool behind = false;
  float at[2] = {0.0f, 0.0f};  // the middle of its top edge as set: which of the game's panels it goes by, grown or not
};
struct Settings {
  bool on = true;
  std::wstring image = L"test.png";
  bool panel = false;     // place = panel: a quad of ours placed through the nearest panel (rect may leave 0..1)
  int colour = 0;         // place = panel: 0 auto (from the target's format), 1 linear, 2 screen
  bool slotMode = false;  // every slot drawn (always as panels of their own), not slot 1 alone
  int edit = 0;           // the slot with the green dotted outline, 1-based; 0 none
  bool scanner = false;   // the slots as a scanner (FSS, DSS) shows them: for as long as it is open (SeeCockpit)
  bool giants = false;    // the gas giant scanner (giants.h); with or without the overlay
  bool gameLight = false;  // every slot as bright as the game's own HUD; `brightness` where that cannot be told
  bool layerTwice = false;  // behind the game's HUD: each of its draws made twice always (hudlayer.h), to compare
  SlotSet slot[kMaxSlots];
};

struct DumpJob {
  UINT w = 0, h = 0;
  std::vector<uint8_t> rgba;
};

// ---- shared between the DLL's thread and the game's render thread (g_lock) ------------------------------------------
SRWLOCK g_lock = SRWLOCK_INIT;
Settings g_set;
/** Bumped with every new g_set: the render thread copies it only then (review 2026-12-18: a heap copy per draw). */
volatile LONG g_setVersion = 0;
/*
  The radar's sweep in a live picture (version 6): EDEXO leaves it out and says where it is, and it is turned here, by the
  game's own frames. Turned in the picture it stuttered: with the game in front, EDEXO's pictures come unevenly.
*/
struct Sweep {
  float to[9] = {};  // rows: from the picture (x, y in its widths, 1) to the radar's own x, y and w, its rim at 1
  float turn = 0.0f, steps = 0.0f;  // seconds a turn takes; steps a second
  float alpha = 0.0f;               // at the rim, on its leading edge; 0: no sweep
  float colour[3] = {};             // screen colour
};
struct Picture {
  std::vector<uint8_t> px;
  UINT w = 0, h = 0;
  volatile uint64_t version = 0;  // read without the lock at every draw of the slot; everything else under it
  bool bgra = false;    // the pixels are B,G,R,A (the live feed) rather than R,G,B,A (a file)
  bool premul = false;  // colour already multiplied by alpha (the live feed: Chromium's frames, through MultiplyAsLight)
  bool live = false;    // EDEXO's own frame: a part of it that changed may be written into it (version 5)
  Sweep sweep;          // drawn over a live one
  // What the render thread has not uploaded yet, in pixels, right and bottom past the end.
  UINT left = 0, top = 0, right = 0, bottom = 0;
  // All of that as textures already (ready.h), in the order it came; empty when any of it is not.
  std::vector<Ready> ready;

  void AllNew() {
    left = top = 0;
    right = w;
    bottom = h;
  }
  void PartNew(UINT x, UINT y, UINT pw, UINT ph) {
    if (right <= left) {  // nothing waits: this part alone
      left = x, top = y, right = x + pw, bottom = y + ph;
      return;
    }
    left = (std::min)(left, x), top = (std::min)(top, y);
    right = (std::max)(right, x + pw), bottom = (std::max)(bottom, y + ph);
  }
};
Picture g_pic[kMaxSlots];  // a file's picture is slot 1's
// When the render thread last asked for each slot's picture (GetTickCount64): one nobody draws is not made ready.
volatile ULONGLONG g_askedAt[kMaxSlots] = {};
constexpr ULONGLONG kDrawnMs = 250;
constexpr size_t kMostReady = 8;  // changes waiting for a slot; more: they are handed over as one
volatile LONG g_madeReady = 0;    // since the last summary, as g_liveFrames
volatile LONG g_liveWanted = 0;  // the settings say `image = live`: the pipe reader runs
/*
  Each slot's picture width that puts one texel on one screen pixel, as last measured on the render thread (0 = not
  yet). The worker writes them to edexo_hud.seen, and EDEXO draws that slot's page at that size (owner 2026-12-15: the
  picture was 970 px shown ~530 px wide, through mips: far softer than the Electron HUD).
*/
volatile LONG g_seenW[kMaxSlots] = {};
// How tall each slot's picture can be, in thousandths of its width, before it leaves the lower edge of the screen or is
// cut at the slot's height limit (0 = not known). Written beside the width: EDEXO keeps the page that short (owner
// 2026-12-23: "HUD goes outside of the screen").
volatile LONG g_seenTall[kMaxSlots] = {};
// It is on the screen, its width known to the pixel: every change is written, or the picture would be a little off.
volatile bool g_seenExact[kMaxSlots] = {};
volatile LONG g_liveFrames = 0;  // frames read since the last summary
// EDEXO's word that the HUD is out of the way, and how long it takes to fade (the pipe's version 3 message; Shown).
volatile LONG g_away = 0;
volatile LONG g_awayMs = 0;
// EDEXO's word how large the panels are drawn, in thousandths (version 4; grow.h). With g_setVersion, as a setting is.
volatile LONG g_grow = 1000;
std::deque<DumpJob> g_dumps;
volatile LONG g_dumpWanted = 0;  // a `dump` file is there
volatile LONG g_dumpRound = 0;   // counts requests, so each one saves every surface again
ULONGLONG g_dumpFirstSaved = 0;  // the worker's: when this request's first surface was saved

std::wstring Dir() { return LogDir(); }

bool FileTime(const std::wstring& path, FILETIME* t) {
  WIN32_FILE_ATTRIBUTE_DATA a;
  if (!GetFileAttributesExW(path.c_str(), GetFileExInfoStandard, &a)) return false;
  *t = a.ftLastWriteTime;
  return true;
}

const char kDefaultIni[] =
    "; EDEXO cockpit HUD. Read again within a second when it changes; nothing to restart.\r\n"
    "; overlay: 1 draws the picture, 0 stops.\r\n"
    "; surface: which cockpit panel surface, by its shape at 4K: 2200x1800, 3072x660, 2048x1280 or 1024x1534; or screen,\r\n"
    ";   on foot, where there is none (x and y from 0 to 1 across the screen, width by that of a 16:9 one).\r\n"
    "; rect: x y width height, as shares of that surface (0..1, from its top left).\r\n"
    "; image: a PNG beside this file, or live (EDEXO's own HUD, while EDEXO runs). The picture keeps its shape:\r\n"
    ";   rect height: the picture keeps its shape (from the width) and is cut at the height.\r\n"
    ";   A file named `dump` here saves every panel surface as a PNG (and the panels' geometry to the log).\r\n"
    "; brightness: the picture's colour times this (0..2); opacity: 0..1; shadow: a dark backing behind it, 0 (none)..1.\r\n"
    "; gamelight: 1 draws it as bright as the game's own HUD is at the moment, whatever brightness says.\r\n"
    "; place: texture (into the panel's own picture) or panel (a panel of ours, placed through the nearest game panel:\r\n"
    ";   the rect may go past 0..1, e.g. x = -0.3 is left of the panel, in its plane).\r\n"
    "; colour (place = panel): auto (from the game's target), linear or screen.\r\n"
    "; behind (place = panel): 1 draws it behind the game's own HUD, 0 over the panels drawn before it.\r\n"
    "; giants: 1 writes the colours of every gas giant the game draws to giant_scans.tsv, for EDEXO; 0 (or no line) not.\r\n"
    "overlay = 1\r\n"
    "surface = 2200x1800\r\n"
    "rect = 0.03 0.38 0.24 0.24\r\n"
    "image = test.png\r\n";

// One slot's key (surface, rect, turn, pitch, roll, depth, brightness, opacity, shadow, behind); false when it is not one.
bool SlotKey(SlotSet* t, const std::wstring& k, const std::wstring& v) {
  if (k == L"surface") {
    UINT w = 0, h = 0;
    t->screen = v == L"screen";
    if (swscanf_s(v.c_str(), L"%ux%u", &w, &h) == 2 && w && h) t->shapeW = w, t->shapeH = h;
  } else if (k == L"rect") {
    float r[4];
    if (swscanf_s(v.c_str(), L"%f %f %f %f", &r[0], &r[1], &r[2], &r[3]) == 4) {
      for (int i = 0; i < 4; ++i) t->rect[i] = r[i] < -4 ? -4 : r[i] > 5 ? 5 : r[i];  // clamped where drawn
      t->present = true;
    }
  } else if (k == L"turn") {
    float a = 0;
    if (swscanf_s(v.c_str(), L"%f", &a) == 1) t->turn = a < -80 ? -80 : a > 80 ? 80 : a;
  } else if (k == L"pitch") {
    float a = 0;
    if (swscanf_s(v.c_str(), L"%f", &a) == 1) t->pitch = a < -80 ? -80 : a > 80 ? 80 : a;
  } else if (k == L"roll") {
    float a = 0;
    if (swscanf_s(v.c_str(), L"%f", &a) == 1) t->roll = a < -180 ? -180 : a > 180 ? 180 : a;
  } else if (k == L"depth") {
    float d = 0;
    if (swscanf_s(v.c_str(), L"%f", &d) == 1) t->depth = d < -1 ? -1 : d > 1 ? 1 : d;
  } else if (k == L"brightness") {
    float b = 1;
    if (swscanf_s(v.c_str(), L"%f", &b) == 1) t->brightness = b < 0 ? 0 : b > 2 ? 2 : b;
  } else if (k == L"opacity") {
    float o = 1;
    if (swscanf_s(v.c_str(), L"%f", &o) == 1) t->opacity = o < 0 ? 0 : o > 1 ? 1 : o;
  } else if (k == L"shadow") {
    float o = 0.5f;
    if (swscanf_s(v.c_str(), L"%f", &o) == 1) t->shadow = o < 0 ? 0 : o > 1 ? 1 : o;
  } else if (k == L"behind") {
    t->behind = v == L"1";
  } else {
    return false;
  }
  return true;
}

bool ReadIni(const std::wstring& path, Settings* out) {
  Settings s;
  s.slot[0].present = true;
  const bool read = ReadIniFile(path, [&s](const std::wstring& k, const std::wstring& v) {
    int n = 0;
    wchar_t rest[32] = {};
    if (k.compare(0, 4, L"slot") == 0 && swscanf_s(k.c_str(), L"slot%d.%31s", &n, rest, 32) == 2 && n >= 2 &&
        n <= kMaxSlots) {
      SlotKey(&s.slot[n - 1], rest, v);
      return;
    }
    if (SlotKey(&s.slot[0], k, v)) return;
    if (k == L"overlay") s.on = v != L"0";
    else if (k == L"image" && !v.empty()) s.image = v;
    else if (k == L"place") s.panel = v == L"panel";
    else if (k == L"colour") s.colour = v == L"linear" ? 1 : v == L"screen" ? 2 : 0;
    else if (k == L"slotmode") s.slotMode = v == L"1";
    else if (k == L"giants") s.giants = v == L"1";
    else if (k == L"gamelight") s.gameLight = v == L"1";
    else if (k == L"scanner") s.scanner = v == L"1";
    else if (k == L"layer") s.layerTwice = v == L"twice";
    else if (k == L"edit") {
      int e = 0;
      if (swscanf_s(v.c_str(), L"%d", &e) == 1) s.edit = e < 0 ? 0 : e > kMaxSlots ? 0 : e;
    }
  });
  s.slot[0].present = true;
  // slot K is there while slot K-1 is (EDEXO writes them in a row)
  for (int k = 1; k < kMaxSlots; ++k)
    if (!s.slot[k - 1].present) s.slot[k].present = false;
  if (read) *out = s;
  return read;
}

bool Decode(IWICImagingFactory* wic, const std::wstring& path, std::vector<uint8_t>* out, UINT* w, UINT* h) {
  IWICBitmapDecoder* dec = nullptr;
  IWICBitmapFrameDecode* frame = nullptr;
  IWICFormatConverter* conv = nullptr;
  bool ok = false;
  if (SUCCEEDED(wic->CreateDecoderFromFilename(path.c_str(), nullptr, GENERIC_READ, WICDecodeMetadataCacheOnDemand, &dec)) &&
      SUCCEEDED(dec->GetFrame(0, &frame)) && SUCCEEDED(wic->CreateFormatConverter(&conv)) &&
      SUCCEEDED(conv->Initialize(frame, GUID_WICPixelFormat32bppRGBA, WICBitmapDitherTypeNone, nullptr, 0,
                                 WICBitmapPaletteTypeCustom)) &&
      SUCCEEDED(conv->GetSize(w, h)) && *w && *h && *w <= 4096 && *h <= 4096) {
    out->resize(static_cast<size_t>(*w) * *h * 4);
    ok = SUCCEEDED(conv->CopyPixels(nullptr, *w * 4, static_cast<UINT>(out->size()), out->data()));
  }
  if (conv) conv->Release();
  if (frame) frame->Release();
  if (dec) dec->Release();
  return ok;
}

// The live feed (electron/hudCockpit.cjs): a 24-byte header ("EDXH", version 1, width, height, flags, byte count),
// then BGRA pixels. EDEXO is the pipe's server; this end connects while the settings say `live`, and drops the pictures
// when EDEXO goes away, so a stale HUD never stays in the cockpit. HUD slots: this end says "EDXC" + 2 first, and EDEXO
// then sends the other slots' frames too, as version 2 (the slot, 0-based, after the byte count). A pipe it cannot
// write to (an EDEXO that only sends) is read as before: slot 1 only. This end says 3: it also knows the version 3
// header, no picture: the HUD goes (width 1) or comes back (0), fading over `height` milliseconds. And 4: the panels
// are drawn `width` thousandths of their size. And 5: the part of a slot's picture that changed (after the byte count the
// slot, x, y, width and height), written into the picture there is. And 6: a slot's radar sweep (the slot as the width,
// its colour 0xRRGGBB as the flags, then the floats of Sweep up to `alpha`; no bytes: none), drawn here.
constexpr UINT kFrameMagic = 0x48584445;
constexpr UINT kHelloMagic = 0x43584445;
constexpr UINT kFlagPremul = 1, kFlagBgra = 2;

bool ReadAll(HANDLE h, void* buf, DWORD n) {
  auto* p = static_cast<uint8_t*>(buf);
  while (n) {
    DWORD got = 0;
    if (!ReadFile(h, p, n, &got, nullptr) || got == 0) return false;
    p += got;
    n -= got;
  }
  return true;
}

// The textures waiting in `pic` are of no use any more: moved to `old`, to be let go outside the lock.
void Unready(Picture& pic, std::vector<Ready>& old) {
  old.insert(old.end(), pic.ready.begin(), pic.ready.end());
  pic.ready.clear();
}

void DropPicture() {
  std::vector<Ready> old;
  AcquireSRWLockExclusive(&g_lock);
  for (Picture& pic : g_pic) {
    Unready(pic, old);
    pic.px.clear();
    pic.w = pic.h = 0;
    pic.live = false;
    pic.sweep = Sweep{};
    pic.version = pic.version + 1;
  }
  ReleaseSRWLockExclusive(&g_lock);
  ReadyRelease(old);
}

constexpr UINT kSweepFloats = 12;
bool SetSweep(UINT slot, UINT colour, const float* f) {
  Sweep s;
  if (f) {
    for (UINT i = 0; i < kSweepFloats; ++i)
      if (!isfinite(f[i])) return false;
    memcpy(s.to, f, sizeof(s.to));
    s.turn = f[9], s.steps = f[10], s.alpha = f[11];
    if (s.turn < 0.1f || s.turn > 600 || s.steps < 1 || s.steps > 1000 || s.alpha < 0 || s.alpha > 1) return false;
    for (int i = 0; i < 3; ++i) s.colour[i] = static_cast<float>(colour >> (16 - i * 8) & 255) / 255.0f;
  }
  AcquireSRWLockExclusive(&g_lock);
  g_pic[slot].sweep = s;
  g_pic[slot].version = g_pic[slot].version + 1;
  ReleaseSRWLockExclusive(&g_lock);
  return true;
}

void SetGrow(LONG thousandths) {
  if (InterlockedExchange(&g_grow, thousandths) == thousandths) return;
  InterlockedIncrement(&g_setVersion);
  Log("overlay: live HUD: panels at %.2f times their size", static_cast<double>(thousandths) / 1000.0);
}

DWORD WINAPI PipeReader(void*) {
  wchar_t name[128] = L"\\\\.\\pipe\\edexo-hud";
  GetEnvironmentVariableW(L"EDEXO_HUD_PIPE", name, 128);  // the build's test harness uses its own pipe
  bool waitLogged = false;
  for (;;) {
    if (!g_liveWanted) {
      Sleep(500);
      continue;
    }
    bool slots = true;
    // Identification only: whoever made the pipe may not act as the game (review 2026-12-18).
    const DWORD sqos = SECURITY_SQOS_PRESENT | SECURITY_IDENTIFICATION;
    HANDLE h = CreateFileW(name, GENERIC_READ | GENERIC_WRITE, 0, nullptr, OPEN_EXISTING, sqos, nullptr);
    if (h == INVALID_HANDLE_VALUE && GetLastError() == ERROR_ACCESS_DENIED) {
      slots = false;
      h = CreateFileW(name, GENERIC_READ, 0, nullptr, OPEN_EXISTING, sqos, nullptr);
    }
    if (h == INVALID_HANDLE_VALUE) {
      if (!waitLogged) Log("overlay: live HUD: waiting for EDEXO (%ls)", name);
      waitLogged = true;
      Sleep(1000);
      continue;
    }
    waitLogged = false;
    if (slots) {
      const UINT hello[2] = {kHelloMagic, 6};
      DWORD wrote = 0;
      slots = WriteFile(h, hello, sizeof(hello), &wrote, nullptr) && wrote == sizeof(hello);
    }
    Log("overlay: live HUD: connected to EDEXO%s", slots ? " (HUD slots)" : " (slot 1 only)");
    uint64_t frames = 0;
    bool firstOf[kMaxSlots] = {}, awayLogged = false, sweepLogged = false;
    std::vector<uint8_t> px;
    for (;;) {
      UINT hdr[6];
      if (!ReadAll(h, hdr, sizeof(hdr))) break;
      const UINT w = hdr[2], hh = hdr[3], flags = hdr[4], bytes = hdr[5];
      UINT slot = 0;
      if (hdr[0] == kFrameMagic && hdr[1] == 3 && w <= 1 && hh <= 10000 && !bytes) {
        InterlockedExchange(&g_awayMs, static_cast<LONG>(hh));
        InterlockedExchange(&g_away, static_cast<LONG>(w));
        if (w && !awayLogged) Log("overlay: live HUD: hidden while the game shows a panel, a map or a menu");
        awayLogged = awayLogged || w;
        continue;
      }
      if (hdr[0] == kFrameMagic && hdr[1] == 4 && w >= 250 && w <= 4000 && !hh && !bytes) {
        SetGrow(static_cast<LONG>(w));
        continue;
      }
      if (hdr[0] == kFrameMagic && hdr[1] == 6 && w < static_cast<UINT>(kMaxSlots) && !hh &&
          (!bytes || bytes == kSweepFloats * sizeof(float))) {
        float f[kSweepFloats];
        if (bytes && !ReadAll(h, f, bytes)) break;
        if (!SetSweep(w, flags, bytes ? f : nullptr)) {
          Log("overlay: live HUD: a radar sweep not understood; disconnecting");
          break;
        }
        if (bytes && !sweepLogged) Log("overlay: live HUD: the radar's sweep is turned here, %.0f steps a second", static_cast<double>(f[10]));
        sweepLogged = sweepLogged || bytes;
        continue;
      }
      const bool part = hdr[0] == kFrameMagic && hdr[1] == 5;
      UINT at[4] = {0, 0, w, hh};  // x, y, width and height of what comes
      if (hdr[0] == kFrameMagic && (hdr[1] == 2 || part) && !ReadAll(h, &slot, 4)) break;
      if (part && !ReadAll(h, at, sizeof(at))) break;
      if (hdr[0] != kFrameMagic || (hdr[1] != 1 && hdr[1] != 2 && !part) || slot >= static_cast<UINT>(kMaxSlots) || !w || !hh ||
          w > 4096 || hh > 4096 || !at[2] || !at[3] || at[2] > w || at[3] > hh || at[0] > w - at[2] || at[1] > hh - at[3] ||
          bytes != at[2] * at[3] * 4) {
        Log("overlay: live HUD: a frame not understood (magic %08X version %u slot %u %ux%u %u bytes); disconnecting",
            hdr[0], hdr[1], slot, w, hh, bytes);
        break;
      }
      px.resize(bytes);
      if (!ReadAll(h, px.data(), bytes)) break;
      if (flags & kFlagPremul) MultiplyAsLight(px.data(), static_cast<size_t>(at[2]) * at[3]);
      // Made ready for the render thread before the lock is taken. A picture of another size brings the slot's next texture.
      std::vector<Ready> old;
      Ready next;
      const bool bgra = (flags & kFlagBgra) != 0;
      AcquireSRWLockShared(&g_lock);
      const Picture& now = g_pic[slot];
      const bool fits = now.live && now.w == w && now.h == hh && now.bgra == bgra;
      ReleaseSRWLockShared(&g_lock);
      const UINT size[2] = {w, hh};
      const bool made = (fits || !part) && GetTickCount64() - g_askedAt[slot] < kDrawnMs &&
                        ReadyMake(px.data(), at[2], at[3], bgra, fits ? nullptr : size, &next);
      next.x = at[0], next.y = at[1];
      // Only while the settings still say `live`: a frame read after a switch to a file must not cover the file's
      // picture (the worker swaps under the same lock).
      AcquireSRWLockExclusive(&g_lock);
      Picture& pic = g_pic[slot];
      // A part of a picture that is not here (a file's took its place, say): connected anew, EDEXO sends all of it.
      const bool take = g_liveWanted != 0 && (!part || (pic.live && pic.w == w && pic.h == hh));
      // Kept only while it is all that waits, with what is ready already: else it is handed over from `px`, in one.
      const bool waits = pic.right > pic.left && pic.ready.empty();
      const bool keep = take && made && (!part || (!waits && pic.ready.size() < kMostReady));
      if (take && (!part || !keep)) Unready(pic, old);
      if (keep) pic.ready.push_back(next);
      else if (made) old.push_back(next);
      if (take && part) {
        for (UINT y = 0; y < at[3]; ++y)
          memcpy(pic.px.data() + (static_cast<size_t>(at[1] + y) * w + at[0]) * 4, px.data() + static_cast<size_t>(y) * at[2] * 4,
                 static_cast<size_t>(at[2]) * 4);
        pic.PartNew(at[0], at[1], at[2], at[3]);
        pic.version = pic.version + 1;
      } else if (take) {
        pic.px.swap(px);
        pic.w = w;
        pic.h = hh;
        pic.bgra = bgra;
        pic.premul = (flags & kFlagPremul) != 0;
        pic.live = true;
        pic.AllNew();
        pic.version = pic.version + 1;
      }
      ReleaseSRWLockExclusive(&g_lock);
      ReadyRelease(old);
      if (!take) break;
      if (keep) InterlockedIncrement(&g_madeReady);
      InterlockedIncrement(&g_liveFrames);
      ++frames;
      if (!firstOf[slot]) {
        firstOf[slot] = true;
        if (slot == 0) Log("overlay: live HUD: first frame %ux%u", w, hh);
        else Log("overlay: live HUD: slot %u first frame %ux%u", slot + 1, w, hh);
      }
    }
    CloseHandle(h);
    // EDEXO gone while live is wanted: no stale HUD. After a switch to a file (EDEXO closes its pipe a few seconds
    // later) the picture is the file's and stays (found 2026-12-14: the grid shown for a moment, then dropped).
    if (g_liveWanted) DropPicture();
    InterlockedExchange(&g_away, 0);  // whoever comes next says so again
    SetGrow(1000);
    Log("overlay: live HUD: disconnected after %llu frames", frames);
  }
}

// The settings as they are now, a line for each slot.
std::string SurfaceName(const SlotSet& t) {
  return t.screen ? "screen" : std::to_string(t.shapeW) + "x" + std::to_string(t.shapeH);
}

void LogSettings(const Settings& s) {
  const SlotSet& one = s.slot[0];
  int count = 0;
  while (count < kMaxSlots && s.slot[count].present) ++count;
  Log("overlay: settings %s, surface %s, rect %.3f %.3f %.3f %.3f, image %ls, brightness %.2f%s, opacity %.2f, "
      "shadow %.2f, place %s, colour %s, turn %.1f, slots %d (%s), edit %d%s",
      s.on ? "on" : "off", SurfaceName(one).c_str(), one.rect[0], one.rect[1], one.rect[2], one.rect[3],
      s.image.c_str(), one.brightness, s.gameLight ? " (the game's)" : "", one.opacity, one.shadow, s.panel ? "panel" : "texture",
      s.colour == 1 ? "linear" : s.colour == 2 ? "screen" : "auto", one.turn, count, s.slotMode ? "on" : "off",
      s.edit, one.behind ? ", behind the game's HUD" : "");
  for (int k = 1; k < count; ++k) {
    const SlotSet& o = s.slot[k];
    Log("overlay:   slot %d: surface %s, rect %.3f %.3f %.3f %.3f, turn %.1f, pitch %.1f, roll %.1f, depth %.3f, "
        "brightness %.2f, opacity %.2f, shadow %.2f%s",
        k + 1, SurfaceName(o).c_str(), o.rect[0], o.rect[1], o.rect[2], o.rect[3], o.turn, o.pitch, o.roll, o.depth,
        o.brightness, o.opacity, o.shadow, o.behind ? ", behind the game's HUD" : "");
  }
}

DWORD WINAPI Worker(void*) {
  HRESULT co = CoInitializeEx(nullptr, COINIT_MULTITHREADED);
  IWICImagingFactory* wic = nullptr;
  if (FAILED(CoCreateInstance(CLSID_WICImagingFactory, nullptr, CLSCTX_INPROC_SERVER, IID_PPV_ARGS(&wic)))) {
    Log("overlay: no imaging (WIC) on this PC; the picture and the dumps are off");
    if (SUCCEEDED(co)) CoUninitialize();
    return 0;
  }
  const std::wstring dir = Dir();
  const std::wstring ini = dir + L"\\edexo_hud.ini";
  if (GetFileAttributesW(ini.c_str()) == INVALID_FILE_ATTRIBUTES &&
      WriteBytes(ini, kDefaultIni, sizeof(kDefaultIni) - 1, /*onlyNew*/ true))
    Log("overlay: wrote the default settings %ls", ini.c_str());
  FILETIME iniTime{}, imgTime{};
  std::wstring imgPath;
  LONG seenWritten[kMaxSlots] = {}, tallWritten[kMaxSlots] = {};
  ULONGLONG seenAt = 0, settingsAt = 0, toldAt = 0;
  int untold = 0;  // changes of the settings the log has not told
  bool giants = false;
  for (;;) {
    FILETIME t;
    // The measured widths (Measure) for EDEXO, when one moved by 4 % or more, once a second at most.
    {
      bool moved = false;
      LONG now[kMaxSlots], tall[kMaxSlots];
      auto changed = [](LONG is, LONG was) { return is && (!was || labs(is - was) * 25 >= was); };
      for (int k = 0; k < kMaxSlots; ++k) {
        now[k] = g_seenW[k];
        tall[k] = g_seenTall[k];
        if (changed(now[k], seenWritten[k]) || changed(tall[k], tallWritten[k]) || (g_seenExact[k] && now[k] != seenWritten[k])) moved = true;
      }
      if (moved && GetTickCount64() - seenAt >= 1000) {
        std::string text = "; edexo_hud.dll: each HUD slot's picture width for a texel per screen pixel, and how tall it can\r\n"
                           "; be, in thousandths of its width, before it leaves the screen (EDEXO reads them)\r\n";
        for (int k = 0; k < kMaxSlots; ++k) {
          const std::string slot = "slot" + std::to_string(k + 1);
          if (now[k]) text += slot + " = " + std::to_string(now[k]) + "\r\n";
          if (tall[k]) text += slot + ".tall = " + std::to_string(tall[k]) + "\r\n";
        }
        const std::wstring tmp = dir + L"\\edexo_hud.seen.tmp", seen = dir + L"\\edexo_hud.seen";
        if (WriteBytes(tmp, text.data(), text.size()) &&
            MoveFileExW(tmp.c_str(), seen.c_str(), MOVEFILE_REPLACE_EXISTING)) {
          for (int k = 0; k < kMaxSlots; ++k) seenWritten[k] = now[k], tallWritten[k] = tall[k];
        }
        seenAt = GetTickCount64();
      }
    }
    Settings s;
    if (FileTime(ini, &t) && CompareFileTime(&t, &iniTime) != 0 && ReadIni(ini, &s)) {
      iniTime = t;
      giants = s.giants;
      AcquireSRWLockExclusive(&g_lock);
      g_set = s;
      InterlockedIncrement(&g_setVersion);
      ReleaseSRWLockExclusive(&g_lock);
      bool screen = false;
      for (int k = 0; k < (s.slotMode ? kMaxSlots : 1); ++k) screen = screen || (s.slot[k].present && s.slot[k].screen);
      ScreenWant(s.on && screen);
      imgTime = {};  // read the picture again too (its name may have changed)
      const bool live = _wcsicmp(s.image.c_str(), L"live") == 0;
      if (live != (g_liveWanted != 0)) {
        InterlockedExchange(&g_liveWanted, live ? 1 : 0);
        if (!live) DropPicture();  // the file's picture comes next round
      }
      imgPath = live ? L"" : dir + L"\\" + s.image;
      settingsAt = GetTickCount64();
      ++untold;
    }
    if (untold && GetTickCount64() - toldAt >= 1000) {  // once a second while they are being moved, and how they ended
      LogSettings(g_set);  // written by this thread only
      if (untold > 1) Log("overlay:   %d changes in a row", untold);
      toldAt = GetTickCount64();
      untold = 0;
    }
    if (!imgPath.empty() && FileTime(imgPath, &t) && CompareFileTime(&t, &imgTime) != 0) {
      std::vector<uint8_t> px;
      UINT w = 0, h = 0;
      if (Decode(wic, imgPath, &px, &w, &h)) {  // a picture half written is tried again on the next round
        imgTime = t;
        std::vector<Ready> old;
        AcquireSRWLockExclusive(&g_lock);
        Picture& pic = g_pic[0];
        Unready(pic, old);
        pic.px.swap(px);
        pic.w = w;
        pic.h = h;
        pic.bgra = false;
        pic.premul = false;
        pic.live = false;
        pic.AllNew();
        pic.version = pic.version + 1;
        ReleaseSRWLockExclusive(&g_lock);
        ReadyRelease(old);
        Log("overlay: picture %ls, %ux%u", imgPath.c_str(), w, h);
      }
    }
    const std::wstring req = dir + L"\\dump";
    if (GetFileAttributesW(req.c_str()) != INVALID_FILE_ATTRIBUTES) {
      if (!g_dumpWanted) {
        InterlockedIncrement(&g_dumpRound);
        InterlockedExchange(&g_dumpWanted, 1);
        g_dumpFirstSaved = 0;
        Log("overlay: dump asked for (kept open until the cockpit panels are drawn)");
      } else if (g_dumpFirstSaved && GetTickCount64() - g_dumpFirstSaved > 3000) {
        DeleteFileW(req.c_str());
        InterlockedExchange(&g_dumpWanted, 0);
        Log("overlay: dump done");
      }
    }
    TexFixCheckFile(dir);  // texture_fix.ini (texfix.h)
    AaCheckFile(dir);      // antialiasing.ini (aa.h)
    if (ColourCheckFile(dir)) settingsAt = GetTickCount64();  // game_colour.ini (guicolour.h)
    GiantsWorker(dir, giants);
    ExtWorker(dir, wic);   // an extra part's own (ext.h); nothing in a plain build
    for (;;) {
      DumpJob job;
      AcquireSRWLockExclusive(&g_lock);
      const bool have = !g_dumps.empty();
      if (have) {
        job = std::move(g_dumps.front());
        g_dumps.pop_front();
      }
      ReleaseSRWLockExclusive(&g_lock);
      if (!have) break;
      wchar_t name[64];
      swprintf_s(name, L"\\surface-%ux%u.png", job.w, job.h);
      const bool a = WritePng(wic, dir + name, job.w, job.h, job.rgba);
      for (size_t i = 3; i < job.rgba.size(); i += 4) job.rgba[i] = 255;
      swprintf_s(name, L"\\surface-%ux%u-opaque.png", job.w, job.h);
      const bool b = WritePng(wic, dir + name, job.w, job.h, std::move(job.rgba));
      Log("overlay: saved surface %ux%u (%s)", job.w, job.h, a && b ? "ok" : "FAILED");
      if (!g_dumpFirstSaved) g_dumpFirstSaved = GetTickCount64();
    }
    // The next round. While the settings are being moved (a slider or a joystick of EDEXO's held), a new value is taken at
    // once: the HUD glides along instead of hopping three times a second.
    if (GetTickCount64() - settingsAt > 2000) {
      Sleep(300);
      continue;
    }
    for (int ms = 0; ms < 300; ms += 20) {
      Sleep(20);
      if (FileTime(ini, &t) && CompareFileTime(&t, &iniTime) != 0) break;
      if (ColourFileMoved(dir)) break;
    }
  }
}

// ---- the game's render thread ---------------------------------------------------------------------------------------
ID3D11VertexShader* r_vs = nullptr;
ID3D11PixelShader* r_ps = nullptr;
ID3D11SamplerState* r_samp = nullptr;
ID3D11BlendState* r_blend = nullptr;        // straight alpha (a file's picture)
ID3D11BlendState* r_blendPremul = nullptr;  // premultiplied (the live feed)
ID3D11BlendState* r_blendShows = nullptr;   // both once more for a target whose alpha is what still shows (AlphaShows)
ID3D11BlendState* r_blendPremulShows = nullptr;
ID3D11BlendState* r_blendNone = nullptr;    // writes no colour: the size measurement
struct SlotMeasure {
  ID3D11Query* q = nullptr;
  bool pending = false, noQuery = false;  // noQuery: this device makes none
  ULONGLONG issued = 0;
  UINT samples = 1;  // the target's MSAA count: the query counts samples
  float aspect = 1.0f, turn = 0.0f, pitch = 0.0f;
  // The corners' places on the screen (MeasureCorners): written by the GPU, copied, read a few frames later.
  ID3D11Buffer *corners = nullptr, *cornersRead = nullptr;
  bool cornersPending = false;
  float shape = 1.0f, limit = 0.0f;  // the picture's height by its width when they were taken; the slot's own limit
};
SlotMeasure r_meas[kMaxSlots];
constexpr ULONGLONG kMeasureMs = 500;
ID3D11GeometryShader* r_cornersGs = nullptr;  // the panel's vertex shader's own output, as it is (MeasureCorners)
bool r_cornersFailed = false;
ID3D11Buffer* r_look = nullptr;  // the pixel shader's own constants (kLook floats)
constexpr UINT kLook = 28, kLookOwn = 12;
// Each slot's picture on the GPU.
struct SlotTex {
  ID3D11Texture2D* tex = nullptr;
  ID3D11ShaderResourceView* srv = nullptr;
  D3D11_TEXTURE2D_DESC desc{};
  bool premul = false;
  // A full mip chain, made again from each frame (owner 2026-12-15: 1 px lines broke up and shimmered): the panel is
  // drawn smaller than the picture and at an angle, and one level read bilinearly skips texels. False: one level, as
  // before (a device that cannot make mips of the format).
  bool mips = false;
  UINT w = 0, h = 0;
  uint64_t version = 0;
  Sweep sweep;
};
SlotTex r_tex[kMaxSlots];
ID3D11RasterizerState* r_rs = nullptr;
ID3D11DepthStencilState* r_ds = nullptr;
bool r_failed = false;
// The copy of the surface the panel draws instead (same size and format), its views, and the game's view it stands in
// for during one draw.
ID3D11Texture2D* r_comp = nullptr;
ID3D11RenderTargetView* r_compRtv = nullptr;
ID3D11ShaderResourceView* r_compSrv = nullptr;
D3D11_TEXTURE2D_DESC r_compDesc{};
DXGI_FORMAT r_compSrvFormat = DXGI_FORMAT_UNKNOWN;
ID3D11ShaderResourceView* r_gameSrv = nullptr;
UINT r_gameSlot = 0;
bool r_noCompLogged = false;
DXGI_FORMAT r_targetLogged = DXGI_FORMAT_FORCE_UINT;
bool r_showsLogged = false;

// Whether a render target holds linear light: float formats, and sRGB views (the hardware encodes on write).
bool LinearTarget(DXGI_FORMAT f) {
  switch (f) {
    case DXGI_FORMAT_R16G16B16A16_FLOAT:
    case DXGI_FORMAT_R32G32B32A32_FLOAT:
    case DXGI_FORMAT_R11G11B10_FLOAT:
    case DXGI_FORMAT_R32G32B32_FLOAT:
    case DXGI_FORMAT_R16G16_FLOAT:
    case DXGI_FORMAT_R8G8B8A8_UNORM_SRGB:
    case DXGI_FORMAT_B8G8R8A8_UNORM_SRGB:
    case DXGI_FORMAT_B8G8R8X8_UNORM_SRGB:
      return true;
    default:
      return false;
  }
}
uint64_t r_draws = 0, r_screenDraws = 0;
LONG r_dumpRound = 0;
std::set<std::pair<UINT, UINT>>* r_dumped = nullptr;

bool Ensure(ID3D11Device* dev) {
  if (r_vs) return true;
  if (r_failed) return false;
  D3D11_SAMPLER_DESC sd{};
  // Anisotropic over the mip chain (EnsureImage): the panel is seen at an angle, and plain trilinear blurs it along
  // the slant or, without mips, drops thin lines (owner 2026-12-15).
  sd.Filter = D3D11_FILTER_ANISOTROPIC;
  sd.MaxAnisotropy = 16;
  sd.AddressU = sd.AddressV = sd.AddressW = D3D11_TEXTURE_ADDRESS_CLAMP;
  sd.MaxLOD = D3D11_FLOAT32_MAX;
  D3D11_BLEND_DESC bd{};
  auto& rt = bd.RenderTarget[0];
  rt.BlendEnable = TRUE;
  rt.SrcBlend = D3D11_BLEND_SRC_ALPHA;
  rt.DestBlend = D3D11_BLEND_INV_SRC_ALPHA;
  rt.BlendOp = D3D11_BLEND_OP_ADD;
  rt.SrcBlendAlpha = D3D11_BLEND_ONE;
  rt.DestBlendAlpha = D3D11_BLEND_INV_SRC_ALPHA;
  rt.BlendOpAlpha = D3D11_BLEND_OP_ADD;
  rt.RenderTargetWriteMask = D3D11_COLOR_WRITE_ENABLE_ALL;
  D3D11_RASTERIZER_DESC rd{};
  rd.FillMode = D3D11_FILL_SOLID;
  rd.CullMode = D3D11_CULL_NONE;
  rd.DepthClipEnable = TRUE;
  rd.ScissorEnable = TRUE;  // the picture is cut at the rect (Draw)
  D3D11_DEPTH_STENCIL_DESC dd{};
  dd.DepthEnable = FALSE;
  dd.DepthWriteMask = D3D11_DEPTH_WRITE_MASK_ZERO;
  dd.DepthFunc = D3D11_COMPARISON_ALWAYS;
  const bool ok = SUCCEEDED(dev->CreateVertexShader(kOverlayVs, sizeof(kOverlayVs), nullptr, &r_vs)) &&
                  SUCCEEDED(dev->CreatePixelShader(kOverlayPs, sizeof(kOverlayPs), nullptr, &r_ps)) &&
                  SUCCEEDED(dev->CreateSamplerState(&sd, &r_samp)) && SUCCEEDED(dev->CreateBlendState(&bd, &r_blend)) &&
                  [&] {
                    rt.SrcBlendAlpha = D3D11_BLEND_ZERO;
                    if (FAILED(dev->CreateBlendState(&bd, &r_blendShows))) return false;
                    rt.SrcBlend = D3D11_BLEND_ONE;
                    if (FAILED(dev->CreateBlendState(&bd, &r_blendPremulShows))) return false;
                    rt.SrcBlendAlpha = D3D11_BLEND_ONE;
                    if (FAILED(dev->CreateBlendState(&bd, &r_blendPremul))) return false;
                    rt.RenderTargetWriteMask = 0;
                    const bool none = SUCCEEDED(dev->CreateBlendState(&bd, &r_blendNone));
                    rt.RenderTargetWriteMask = D3D11_COLOR_WRITE_ENABLE_ALL;
                    return none;
                  }() &&
                  SUCCEEDED(dev->CreateRasterizerState(&rd, &r_rs)) &&
                  [&] {
                    D3D11_BUFFER_DESC cb{};
                    cb.ByteWidth = kLook * sizeof(float);
                    cb.Usage = D3D11_USAGE_DYNAMIC;
                    cb.BindFlags = D3D11_BIND_CONSTANT_BUFFER;
                    cb.CPUAccessFlags = D3D11_CPU_ACCESS_WRITE;
                    return SUCCEEDED(dev->CreateBuffer(&cb, nullptr, &r_look));
                  }() &&
                  SUCCEEDED(dev->CreateDepthStencilState(&dd, &r_ds));
  if (!ok) {
    r_failed = true;
    Log("overlay: could not make its shaders or states; the picture stays off");
  }
  return ok;
}

void DropTexture(int k) {
  SlotTex& t = r_tex[k];
  if (t.srv) t.srv->Release();
  if (t.tex) t.tex->Release();
  t.srv = nullptr;
  t.tex = nullptr;
  t.mips = false;
  t.w = t.h = 0;
}

// What waits for slot k's picture, made ready by the pipe's thread: the card copies it in. False: nothing of the kind.
bool TakeReady(ID3D11Device* dev, ID3D11DeviceContext* ctx, int k, std::vector<Ready>& parts, UINT w, UINT h, DXGI_FORMAT fmt) {
  SlotTex& t = r_tex[k];
  for (const Ready& r : parts)
    if (r.on != dev) return false;  // for the device before
  for (Ready& r : parts) {
    if (!r.whole) continue;
    DropTexture(k);
    t.tex = r.whole;
    t.srv = r.view;
    r.whole = nullptr;
    r.view = nullptr;
    t.tex->GetDesc(&t.desc);
    t.mips = true;
    Log("overlay: slot %d's picture %ux%u, %u mip levels, made ahead", k + 1, w, h, t.desc.MipLevels);
  }
  if (!t.tex || !t.mips || t.desc.Width != w || t.desc.Height != h || t.desc.Format != fmt) return false;
  for (const Ready& r : parts) ctx->CopySubresourceRegion(t.tex, 0, r.x, r.y, 0, r.part, 0, nullptr);
  ctx->GenerateMips(t.srv);
  return true;
}

// Slot k's picture on the GPU, brought up to date: written into the texture there is when its size and channel order
// are the same (a live frame), made again when not.
bool EnsureImage(ID3D11Device* dev, ID3D11DeviceContext* ctx, int k) {
  SlotTex& t = r_tex[k];
  Picture& pic = g_pic[k];
  ReadyFor(dev);
  g_askedAt[k] = GetTickCount64();
  if (pic.version == t.version) return t.srv != nullptr;
  if (!TryAcquireSRWLockExclusive(&g_lock)) return t.srv != nullptr;  // being written: the frame never waits for it
  t.version = pic.version;
  std::vector<Ready> parts;
  parts.swap(pic.ready);
  if (!pic.w) {
    ReleaseSRWLockExclusive(&g_lock);
    ReadyRelease(parts);
    DropTexture(k);
    return false;
  }
  const DXGI_FORMAT fmt = PictureFormat(pic.bgra);
  t.premul = pic.premul;
  t.sweep = pic.live ? pic.sweep : Sweep{};
  bool ok = false;
  if (t.tex && pic.right <= pic.left) {
    ok = true;  // the sweep alone is another one
  } else if (!parts.empty() && TakeReady(dev, ctx, k, parts, pic.w, pic.h, fmt)) {
    ok = true;
  } else if (t.tex && t.mips && t.desc.Width == pic.w && t.desc.Height == pic.h && t.desc.Format == fmt) {
    const D3D11_BOX box{pic.left, pic.top, 0, pic.right, pic.bottom, 1};
    ctx->UpdateSubresource(t.tex, 0, &box, pic.px.data() + (static_cast<size_t>(pic.top) * pic.w + pic.left) * 4, pic.w * 4, 0);
    ctx->GenerateMips(t.srv);
    ok = true;
  } else if (t.tex && !t.mips && t.desc.Width == pic.w && t.desc.Height == pic.h && t.desc.Format == fmt) {
    D3D11_MAPPED_SUBRESOURCE m{};
    if (SUCCEEDED(ctx->Map(t.tex, 0, D3D11_MAP_WRITE_DISCARD, 0, &m))) {
      for (UINT y = 0; y < pic.h; ++y)
        memcpy(static_cast<uint8_t*>(m.pData) + static_cast<size_t>(y) * m.RowPitch,
               pic.px.data() + static_cast<size_t>(y) * pic.w * 4, static_cast<size_t>(pic.w) * 4);
      ctx->Unmap(t.tex, 0);
      ok = true;
    }
  } else {
    DropTexture(k);
    if (MakeMipTexture(dev, pic.w, pic.h, fmt, &t.tex, &t.srv)) {
      t.tex->GetDesc(&t.desc);
      t.mips = true;
      ctx->UpdateSubresource(t.tex, 0, nullptr, pic.px.data(), pic.w * 4, 0);
      ctx->GenerateMips(t.srv);
      ok = true;
      Log("overlay: slot %d's picture %ux%u, %u mip levels", k + 1, pic.w, pic.h, t.desc.MipLevels);
    } else {
      D3D11_TEXTURE2D_DESC td{};
      td.Width = pic.w;
      td.Height = pic.h;
      td.MipLevels = td.ArraySize = 1;
      td.Format = fmt;
      td.SampleDesc.Count = 1;
      td.Usage = D3D11_USAGE_DYNAMIC;
      td.BindFlags = D3D11_BIND_SHADER_RESOURCE;
      td.CPUAccessFlags = D3D11_CPU_ACCESS_WRITE;
      D3D11_SUBRESOURCE_DATA init{pic.px.data(), pic.w * 4, 0};
      if (SUCCEEDED(dev->CreateTexture2D(&td, &init, &t.tex)) && SUCCEEDED(dev->CreateShaderResourceView(t.tex, nullptr, &t.srv))) {
        t.desc = td;
        t.mips = false;
        ok = true;
        Log("overlay: slot %d's picture %ux%u, one level (no mips for this format here)", k + 1, pic.w, pic.h);
      } else {
        DropTexture(k);
        Log("overlay: no texture for slot %d's picture (%ux%u)", k + 1, pic.w, pic.h);
      }
    }
  }
  if (ok) {
    t.w = pic.w;
    t.h = pic.h;
    pic.right = pic.left;  // nothing waits any more
  }
  ReleaseSRWLockExclusive(&g_lock);
  ReadyRelease(parts);
  return ok && t.srv != nullptr;
}

DXGI_FORMAT RenderFormat(DXGI_FORMAT f) {
  switch (f) {
    // Never an _SRGB view: the picture's bytes are stored as they are, read back the way the game reads its own UI.
    case DXGI_FORMAT_R8G8B8A8_TYPELESS:
    case DXGI_FORMAT_R8G8B8A8_UNORM_SRGB: return DXGI_FORMAT_R8G8B8A8_UNORM;
    case DXGI_FORMAT_B8G8R8A8_TYPELESS:
    case DXGI_FORMAT_B8G8R8A8_UNORM_SRGB: return DXGI_FORMAT_B8G8R8A8_UNORM;
    case DXGI_FORMAT_R16G16B16A16_TYPELESS: return DXGI_FORMAT_R16G16B16A16_FLOAT;
    case DXGI_FORMAT_R10G10B10A2_TYPELESS: return DXGI_FORMAT_R10G10B10A2_UNORM;
    default: return f;
  }
}

void DropComposite() {
  if (r_compSrv) r_compSrv->Release();
  if (r_compRtv) r_compRtv->Release();
  if (r_comp) r_comp->Release();
  r_compSrv = nullptr;
  r_compRtv = nullptr;
  r_comp = nullptr;
  r_compSrvFormat = DXGI_FORMAT_UNKNOWN;
}

// Our copy of a surface: the surface's size and format (so it can be copied into as it is), seen by the panel through a
// view of the game's own view format, drawn into through a non-sRGB one.
bool EnsureComposite(ID3D11Device* dev, const D3D11_TEXTURE2D_DESC& d, DXGI_FORMAT srvFormat) {
  if (r_comp && r_compDesc.Width == d.Width && r_compDesc.Height == d.Height && r_compDesc.Format == d.Format &&
      r_compSrvFormat == srvFormat)
    return true;
  DropComposite();
  D3D11_TEXTURE2D_DESC cd{};
  cd.Width = d.Width;
  cd.Height = d.Height;
  cd.MipLevels = cd.ArraySize = 1;
  cd.Format = d.Format;
  cd.SampleDesc.Count = 1;
  cd.Usage = D3D11_USAGE_DEFAULT;
  cd.BindFlags = D3D11_BIND_SHADER_RESOURCE | D3D11_BIND_RENDER_TARGET;
  D3D11_RENDER_TARGET_VIEW_DESC rv{};
  rv.Format = RenderFormat(d.Format);
  rv.ViewDimension = D3D11_RTV_DIMENSION_TEXTURE2D;
  D3D11_SHADER_RESOURCE_VIEW_DESC sv{};
  sv.Format = srvFormat;
  sv.ViewDimension = D3D11_SRV_DIMENSION_TEXTURE2D;
  sv.Texture2D.MipLevels = 1;
  if (FAILED(dev->CreateTexture2D(&cd, nullptr, &r_comp)) || FAILED(dev->CreateRenderTargetView(r_comp, &rv, &r_compRtv)) ||
      FAILED(dev->CreateShaderResourceView(r_comp, &sv, &r_compSrv))) {
    if (!r_noCompLogged)
      Log("overlay: no copy of surface %ux%u (format %u, view %u); the picture stays off", d.Width, d.Height,
          static_cast<UINT>(d.Format), static_cast<UINT>(srvFormat));
    r_noCompLogged = true;
    DropComposite();
    return false;
  }
  r_compDesc = cd;
  r_compSrvFormat = srvFormat;
  Log("overlay: drawing into a copy of surface %ux%u (format %u, the game's view %u, ours to draw %u)", d.Width, d.Height,
      static_cast<UINT>(d.Format), static_cast<UINT>(srvFormat), static_cast<UINT>(rv.Format));
  return true;
}

void Dump(ID3D11Device* dev, ID3D11DeviceContext* ctx, ID3D11Texture2D* surface, const D3D11_TEXTURE2D_DESC& d) {
  if (!r_dumped) r_dumped = new std::set<std::pair<UINT, UINT>>();
  const LONG round = g_dumpRound;
  if (round != r_dumpRound) {
    r_dumpRound = round;
    r_dumped->clear();
  }
  if (!r_dumped->insert({d.Width, d.Height}).second) return;
  const DXGI_FORMAT f = RenderFormat(d.Format);
  if (f != DXGI_FORMAT_R8G8B8A8_UNORM && f != DXGI_FORMAT_B8G8R8A8_UNORM) {
    Log("overlay: surface %ux%u format %u not saved (not 8-bit RGBA)", d.Width, d.Height, static_cast<UINT>(d.Format));
    return;
  }
  D3D11_TEXTURE2D_DESC sd = d;
  sd.MipLevels = 1;
  sd.ArraySize = 1;
  sd.Usage = D3D11_USAGE_STAGING;
  sd.BindFlags = 0;
  sd.CPUAccessFlags = D3D11_CPU_ACCESS_READ;
  sd.MiscFlags = 0;
  ID3D11Texture2D* staging = nullptr;
  if (FAILED(dev->CreateTexture2D(&sd, nullptr, &staging))) return;
  ctx->CopySubresourceRegion(staging, 0, 0, 0, 0, surface, 0, nullptr);
  D3D11_MAPPED_SUBRESOURCE m{};
  if (SUCCEEDED(ctx->Map(staging, 0, D3D11_MAP_READ, 0, &m))) {  // waits once, on request only
    DumpJob job;
    job.w = d.Width;
    job.h = d.Height;
    job.rgba.resize(static_cast<size_t>(d.Width) * d.Height * 4);
    for (UINT y = 0; y < d.Height; ++y)
      memcpy(job.rgba.data() + static_cast<size_t>(y) * d.Width * 4, static_cast<const uint8_t*>(m.pData) + static_cast<size_t>(y) * m.RowPitch,
             static_cast<size_t>(d.Width) * 4);
    ctx->Unmap(staging, 0);
    if (f == DXGI_FORMAT_B8G8R8A8_UNORM)
      for (size_t i = 0; i + 3 < job.rgba.size(); i += 4) std::swap(job.rgba[i], job.rgba[i + 2]);
    AcquireSRWLockExclusive(&g_lock);
    g_dumps.push_back(std::move(job));
    ReleaseSRWLockExclusive(&g_lock);
  }
  staging->Release();
}

// Every piece of state the overlay's draw touches, as the game had it.
struct Saved {
  ID3D11InputLayout* il = nullptr;
  D3D11_PRIMITIVE_TOPOLOGY topo = D3D11_PRIMITIVE_TOPOLOGY_UNDEFINED;
  ID3D11VertexShader* vs = nullptr;
  ID3D11PixelShader* ps = nullptr;
  ID3D11GeometryShader* gs = nullptr;
  ID3D11HullShader* hs = nullptr;
  ID3D11DomainShader* ds = nullptr;
  ID3D11ShaderResourceView* srv[D3D11_COMMONSHADER_INPUT_RESOURCE_SLOT_COUNT] = {};
  ID3D11SamplerState* samp = nullptr;
  ID3D11Buffer* pscb = nullptr;
  UINT nVp = D3D11_VIEWPORT_AND_SCISSORRECT_OBJECT_COUNT_PER_PIPELINE;
  D3D11_VIEWPORT vp[D3D11_VIEWPORT_AND_SCISSORRECT_OBJECT_COUNT_PER_PIPELINE] = {};
  UINT nSc = D3D11_VIEWPORT_AND_SCISSORRECT_OBJECT_COUNT_PER_PIPELINE;
  D3D11_RECT sc[D3D11_VIEWPORT_AND_SCISSORRECT_OBJECT_COUNT_PER_PIPELINE] = {};
  ID3D11RasterizerState* rs = nullptr;
  ID3D11RenderTargetView* rtv[D3D11_SIMULTANEOUS_RENDER_TARGET_COUNT] = {};
  ID3D11DepthStencilView* dsv = nullptr;
  ID3D11BlendState* bs = nullptr;
  float factor[4] = {};
  UINT mask = 0;
  ID3D11DepthStencilState* dss = nullptr;
  UINT ref = 0;
};

template <typename T>
void Rel(T*& p) {
  if (p) p->Release();
  p = nullptr;
}

void Save(ID3D11DeviceContext* c, Saved& s) {
  c->IAGetInputLayout(&s.il);
  c->IAGetPrimitiveTopology(&s.topo);
  UINT n = 0;
  c->VSGetShader(&s.vs, nullptr, &n);
  n = 0;
  c->PSGetShader(&s.ps, nullptr, &n);
  n = 0;
  c->GSGetShader(&s.gs, nullptr, &n);
  n = 0;
  c->HSGetShader(&s.hs, nullptr, &n);
  n = 0;
  c->DSGetShader(&s.ds, nullptr, &n);
  c->PSGetShaderResources(0, D3D11_COMMONSHADER_INPUT_RESOURCE_SLOT_COUNT, s.srv);
  c->PSGetSamplers(0, 1, &s.samp);
  c->PSGetConstantBuffers(0, 1, &s.pscb);
  c->RSGetViewports(&s.nVp, s.vp);
  c->RSGetScissorRects(&s.nSc, s.sc);
  c->RSGetState(&s.rs);
  c->OMGetRenderTargets(D3D11_SIMULTANEOUS_RENDER_TARGET_COUNT, s.rtv, &s.dsv);
  c->OMGetBlendState(&s.bs, s.factor, &s.mask);
  c->OMGetDepthStencilState(&s.dss, &s.ref);
}

void Release(Saved& s) {
  Rel(s.il);
  Rel(s.vs);
  Rel(s.ps);
  Rel(s.gs);
  Rel(s.hs);
  Rel(s.ds);
  for (auto*& v : s.srv) Rel(v);
  Rel(s.samp);
  Rel(s.pscb);
  Rel(s.rs);
  for (auto*& v : s.rtv) Rel(v);
  Rel(s.dsv);
  Rel(s.bs);
  Rel(s.dss);
}

void Restore(ID3D11DeviceContext* c, Saved& s) {
  c->OMSetRenderTargets(D3D11_SIMULTANEOUS_RENDER_TARGET_COUNT, s.rtv, s.dsv);  // our target off before the surface is
  c->OMSetBlendState(s.bs, s.factor, s.mask);                                     // bound for reading again
  c->OMSetDepthStencilState(s.dss, s.ref);
  c->RSSetState(s.rs);
  c->RSSetViewports(s.nVp, s.vp);
  c->RSSetScissorRects(s.nSc, s.sc);
  c->PSSetShaderResources(0, D3D11_COMMONSHADER_INPUT_RESOURCE_SLOT_COUNT, s.srv);
  c->PSSetSamplers(0, 1, &s.samp);
  c->PSSetConstantBuffers(0, 1, &s.pscb);
  c->DSSetShader(s.ds, nullptr, 0);
  c->HSSetShader(s.hs, nullptr, 0);
  c->GSSetShader(s.gs, nullptr, 0);
  c->PSSetShader(s.ps, nullptr, 0);
  c->VSSetShader(s.vs, nullptr, 0);
  c->IASetPrimitiveTopology(s.topo);
  c->IASetInputLayout(s.il);
  Release(s);
}

// ---- B2: the picture as a panel of its own (`place = panel`) -------------------------------------------------------------
// Each panel draw of the configured surface is learned once (its quads: texture coordinate -> the panel's local space),
// the rect is mapped through the nearest quad's map (extended past its edges), and right after that panel's draw a quad
// of ours is drawn with the game's own placement data (panel.hlsl). spec-hud-float-14122026 §13.6-13.7.
struct PanelQuad {
  float u0 = 0, v0 = 0, u1 = 0, v1 = 0;  // its part of the surface
  float uo = 0, vo = 0;                  // the map: local = p0 + (u - uo) * du + (v - vo) * dv
  float p0[3] = {}, du[3] = {}, dv[3] = {};
};
struct PanelMesh {
  UINT start = 0;  // the draw's start index and base vertex: the mesh's place in the game's static buffers
  INT base = 0;
  bool rigid = true;
  // When the game last made this draw (GetTickCount64), and how often: `rate` = its draws in the surface's last count,
  // `count` in the running one (SurfaceDrawn). A slot is placed only through a `steady` draw, made in the last kMeshFreshMs
  // and at least half as often as the surface's busiest (Weigh): it stayed on a draw the game had stopped making and
  // showed for one frame every few seconds, then jumped onto one the game makes every few seconds.
  ULONGLONG seen = 0;
  UINT count = 0, rate = 0;
  bool steady = false;
  ULONGLONG steadyAt = 0;  // the last time it was
  std::vector<PanelQuad> quads;
};
constexpr ULONGLONG kMeshFreshMs = 400;
constexpr ULONGLONG kPauseMs = 200;  // no draw of a surface for this long: the cockpit was away, not one draw dropped
constexpr ULONGLONG kMeetMs = 100;
constexpr ULONGLONG kCountMs = 1000;   // the draws are counted for this long
constexpr ULONGLONG kRecountMs = 100;  // and for this long when one has just come (back), and until the busiest has kRecountDraws
constexpr UINT kRecountDraws = 6;
constexpr ULONGLONG kHoldMs = 3000;  // a slot waits this long for its part of a panel before it goes to another part
constexpr float kSamePart = 0.005f;  // parts as near to a slot as this are one part: another vehicle's, another draw of it
// The panel draws learned, by their surface's size (slots may be placed through different game panels).
struct SurfaceMeshes {
  UINT w = 0, h = 0;
  std::vector<PanelMesh> meshes;
  int anchorLogged[kMaxSlots];
  ULONGLONG waitFrom[kMaxSlots] = {};  // the slot waits for its part since then; 0: it does not
  ULONGLONG last = 0;       // the surface's last draw, any of them
  ULONGLONG since = 0;      // drawn without a pause from here on
  ULONGLONG winStart = 0;   // the running `count`, one for all its draws, and how long it takes
  ULONGLONG winMs = kCountMs;
  ULONGLONG placeFrom = 0;  // a surface just met: no slot yet, its other draws come within a frame
};
std::vector<SurfaceMeshes*>* r_surfaces = nullptr;
SurfaceMeshes* r_slotOn[kMaxSlots] = {};  // the surface each slot was last placed through
// The draw it was last placed through. Two draws are two panels in the cockpit, each in its own place (Grow).
struct SlotDraw {
  bool known = false;
  UINT start = 0;
  INT base = 0;
};
SlotDraw r_slotDraw[kMaxSlots];
bool r_regrow = false;  // one of them changed
ID3D11VertexShader* r_panelVs = nullptr;
ID3D11InputLayout* r_panelIl = nullptr;
ID3D11Buffer* r_panelVb = nullptr;
ID3D11RasterizerState* r_rsPanel = nullptr;
bool r_panelFailed = false;
// The slots to draw right after the game's draw of the panel they are placed through.
struct Pending {
  int slot = 0;
  UINT instance = 0;
  float corners[4][5] = {};  // x y z (local), u v (picture)
  float vcut = 1.0f;
  float limit = 0.0f;  // the slot's height limit by its width, in the picture's shape
  float brightness = 1.0f, opacity = 1.0f, shadow = 0.0f;
  float turn = 0.0f, pitch = 0.0f;  // degrees, for the size measurement
  int colour = 0;
  bool outline = false;
  bool behind = false;
  bool gameLight = false;
};
Pending r_pend[kMaxSlots];
int r_pendCount = 0;

SurfaceMeshes& MeshesFor(UINT w, UINT h) {
  if (!r_surfaces) r_surfaces = new std::vector<SurfaceMeshes*>();
  for (SurfaceMeshes* m : *r_surfaces)
    if (m->w == w && m->h == h) return *m;
  auto* m = new SurfaceMeshes();
  m->w = w;
  m->h = h;
  m->meshes.reserve(16);  // LearnMesh hands out pointers into it
  for (int& a : m->anchorLogged) a = -1;
  r_surfaces->push_back(m);
  return *m;
}

/*
  A draw of this surface came now. Its draws are compared with each other (PlanAnchor), so they are measured alike:
  - the time the whole surface was away (a map, a menu) does not count. Without that, the first draw after it was the
    only fresh one, and a slot of the panel's right half hung on its left half for that frame;
  - all of them change to a new count together. With a second of its own each, the first to change was compared with the
    others' old, lower counts: the same wrong half, one frame, a second after the cockpit came back.
*/
void SurfaceDrawn(SurfaceMeshes& sm, ULONGLONG now) {
  const ULONGLONG away = sm.last ? now - sm.last : 0;
  if (away > kPauseMs) {
    for (PanelMesh& m : sm.meshes) m.seen += away, m.steadyAt += m.steadyAt ? away : 0;
    sm.winStart += away;
  }
  if (!sm.last || away > kPauseMs) sm.since = now;
  if (!sm.last) sm.placeFrom = now + kMeetMs;
  sm.last = now;
  if (now - sm.winStart < sm.winMs) return;
  if (now - sm.winStart < kCountMs) {  // a short count, too short yet to compare by
    UINT most = 0;
    for (const PanelMesh& m : sm.meshes) most = (std::max)(most, m.count);
    if (most < kRecountDraws) return;
  }
  for (PanelMesh& m : sm.meshes) {
    m.rate = m.count;
    m.count = 0;
  }
  sm.winStart = now;
  sm.winMs = kCountMs;
}

/*
  The draw made now is counted, and all of them weighed. One that is new or comes back says nothing with its old count, and
  in the running one it is behind the others: all are counted anew, for a short time. Until the next whole second it
  was taken for one the game hardly makes, and its slots hung on another part of the panel.
*/
void Weigh(SurfaceMeshes& sm, PanelMesh& here) {
  if (sm.last - here.seen > kMeshFreshMs) {
    for (PanelMesh& m : sm.meshes) m.count = 0;
    here.rate = 0;
    sm.winStart = sm.last;
    sm.winMs = kRecountMs;
  }
  here.seen = sm.last;
  ++here.count;
  UINT busiest = 0;
  for (const PanelMesh& m : sm.meshes)
    if (sm.last - m.seen <= kMeshFreshMs) busiest = (std::max)(busiest, m.rate);
  for (PanelMesh& m : sm.meshes) {
    m.steady = sm.last - m.seen <= kMeshFreshMs && (m.rate + 1) * 2 >= busiest;  // + 1: a count ends between two draws of a frame
    if (m.steady) m.steadyAt = m.seen;
  }
}

bool IsShape(UINT w, UINT h, UINT ofW, UINT ofH) {
  const double have = static_cast<double>(w) / h, want = static_cast<double>(ofW) / ofH;
  return have > want * 0.98 && have < want * 1.02;
}
bool HasShape(UINT w, UINT h, const SlotSet& s) { return IsShape(w, h, s.shapeW, s.shapeH); }

/*
  Slot k stays with the surface it is on. A panel the game opens over the cockpit can have one of the same shape (1408x880
  beside the cockpit's 1365x853), and the slot was drawn on that as well until EDEXO had it hidden. It goes to another
  only when its own is no longer drawn while the other is; after a map, when neither was, either may come first.
*/
bool OnAnother(int k, const SurfaceMeshes& sm, const SlotSet& s) {
  const SurfaceMeshes* own = r_slotOn[k];
  if (!own || own == &sm || !HasShape(own->w, own->h, s)) return false;
  return sm.last - own->last <= kPauseMs || sm.last - sm.since <= kPauseMs;
}

// The game's packed local position (PACKEDVERTEXDATAA), both of its forms (spec §13.6).
void DecodePos(const UINT a[4], float p[3]) {
  const UINT e = (a[2] >> 24) & 0x7F;
  if (e == 64) {
    const float k = 2.0f / 65535.0f;
    const float mag = exp2f(static_cast<float>(a[1] >> 16) / 4096.0f) - 1.0f;
    p[0] = mag * (static_cast<float>(a[0] & 0xFFFF) * k - 1.0f);
    p[1] = mag * (static_cast<float>(a[0] >> 16) * k - 1.0f);
    p[2] = mag * (static_cast<float>(a[1] & 0xFFFF) * k - 1.0f);
    return;
  }
  if (e >= 20) {
    p[0] = p[1] = p[2] = 0;  // not a form the game uses for panels
    return;
  }
  const float scale = 1.0f / static_cast<float>((1u << (20 - e)) - 1u);
  const float off = static_cast<float>(1u << ((a[2] >> 24) & 31));
  const UINT x = a[0] & 0x1FFFFF, y = (a[0] >> 21) | ((a[1] & 0x3FF) << 11), z = (a[1] >> 10) & 0x1FFFFF;
  p[0] = static_cast<float>(x) * scale - off;
  p[1] = static_cast<float>(y) * scale - off;
  p[2] = static_cast<float>(z) * scale - off;
}

// The game's packed texture coordinate (PACKEDVERTEXDATAB.x).
void DecodeUv(UINT b, float uv[2]) {
  const float k = 2.0f / 65535.0f;
  uv[0] = (static_cast<float>(b & 0xFFFF) * k - 1.0f) * 16.0f;
  uv[1] = (static_cast<float>(b >> 16) * k - 1.0f) * 16.0f;
}

// One quad's texture-to-local map, fitted to its four corners (least squares, so a slightly uneven quad still maps).
bool FitQuad(const float uv[4][2], const float pos[4][3], PanelQuad* q) {
  q->u0 = q->u1 = uv[0][0];
  q->v0 = q->v1 = uv[0][1];
  for (int i = 1; i < 4; ++i) {
    q->u0 = uv[i][0] < q->u0 ? uv[i][0] : q->u0;
    q->u1 = uv[i][0] > q->u1 ? uv[i][0] : q->u1;
    q->v0 = uv[i][1] < q->v0 ? uv[i][1] : q->v0;
    q->v1 = uv[i][1] > q->v1 ? uv[i][1] : q->v1;
  }
  q->uo = uv[0][0];
  q->vo = uv[0][1];
  double suu = 0, suv = 0, svv = 0, su[3] = {}, sv[3] = {};
  for (int i = 1; i < 4; ++i) {
    const double du = uv[i][0] - q->uo, dv = uv[i][1] - q->vo;
    suu += du * du;
    suv += du * dv;
    svv += dv * dv;
    for (int c = 0; c < 3; ++c) {
      su[c] += du * (pos[i][c] - pos[0][c]);
      sv[c] += dv * (pos[i][c] - pos[0][c]);
    }
  }
  const double det = suu * svv - suv * suv;
  if (det < 1e-12) return false;
  for (int c = 0; c < 3; ++c) {
    q->p0[c] = pos[0][c];
    q->du[c] = static_cast<float>((su[c] * svv - sv[c] * suv) / det);
    q->dv[c] = static_cast<float>((sv[c] * suu - su[c] * suv) / det);
  }
  return true;
}

// The quads of this panel draw, read once (its indices and vertices from the game's buffers), and whether the panel is
// rigid (its record's bone base 0; a boned one would need the bones, which our shader leaves out).
PanelMesh* LearnMesh(ID3D11Device* dev, ID3D11DeviceContext* ctx, const DrawArgs& a, std::vector<PanelMesh>& meshes) {
  for (PanelMesh& m : meshes)
    if (m.start == a.start && m.base == a.base) return &m;
  PanelMesh mesh;
  mesh.start = a.start;
  mesh.base = a.base;
  ID3D11InputLayout* il = nullptr;
  ctx->IAGetInputLayout(&il);
  const bool layoutOk = il && GeomLayoutIsPanel(il);
  if (il) il->Release();
  ID3D11Buffer* vbs[2] = {};
  UINT strides[2] = {}, offs[2] = {};
  ctx->IAGetVertexBuffers(0, 2, vbs, strides, offs);
  ID3D11Buffer* ib = nullptr;
  DXGI_FORMAT ifmt = DXGI_FORMAT_UNKNOWN;
  UINT ioff = 0;
  ctx->IAGetIndexBuffer(&ib, &ifmt, &ioff);
  bool ok = layoutOk && a.indexed && ib && vbs[0] && vbs[1] && strides[0] == 8 && strides[1] == 40 && a.count % 6 == 0 &&
            a.count <= 96;
  std::vector<uint8_t> idx, vtx, inst, rec;
  const UINT isz = ifmt == DXGI_FORMAT_R32_UINT ? 4 : 2;
  if (ok) ok = ReadBuffer(dev, ctx, ib, ioff + a.start * isz, a.count * isz, &idx);
  UINT lo = 0xFFFFFFFF, hi = 0;
  std::vector<UINT> ids;
  for (size_t i = 0; ok && i + isz <= idx.size(); i += isz) {
    UINT v = 0;
    memcpy(&v, idx.data() + i, isz);
    ids.push_back(v);
    lo = v < lo ? v : lo;
    hi = v > hi ? v : hi;
  }
  if (ok) ok = hi >= lo && hi - lo < 64 &&
               ReadBuffer(dev, ctx, vbs[1], offs[1] + (static_cast<UINT>(a.base) + lo) * 40, (hi - lo + 1) * 40, &vtx);
  // the panel's record: its instance word 0 (slot 0, at the draw's start instance), then t33 at that index
  if (ok && ReadBuffer(dev, ctx, vbs[0], offs[0] + a.startInstance * 8, 8, &inst)) {
    UINT recIndex = 0;
    memcpy(&recIndex, inst.data(), 4);
    ID3D11ShaderResourceView* t33 = nullptr;
    ctx->VSGetShaderResources(33, 1, &t33);
    if (t33) {
      ID3D11Resource* res = nullptr;
      t33->GetResource(&res);
      ID3D11Buffer* rb = nullptr;
      if (res && SUCCEEDED(res->QueryInterface(__uuidof(ID3D11Buffer), reinterpret_cast<void**>(&rb))) && rb) {
        // the whole record: a copy of part of a structured buffer element is dropped by D3D (found in the self-test)
        if (ReadBuffer(dev, ctx, rb, recIndex * 336, 336, &rec)) {
          UINT boneBase = 0;
          memcpy(&boneBase, rec.data(), 4);
          mesh.rigid = boneBase == 0;
          Log("    its record %u: bone base %u (record bytes %zu)", recIndex, boneBase, rec.size());
        }
        rb->Release();
      }
      if (res) res->Release();
      t33->Release();
    }
  }
  for (size_t g = 0; ok && g + 6 <= ids.size(); g += 6) {
    UINT corner[4];
    int n = 0;
    for (size_t k = g; k < g + 6; ++k) {
      bool seen = false;
      for (int j = 0; j < n; ++j) seen = seen || corner[j] == ids[k];
      if (!seen && n < 4) corner[n++] = ids[k];
    }
    if (n != 4) continue;
    float uv[4][2], pos[4][3];
    for (int j = 0; j < 4; ++j) {
      const uint8_t* v = vtx.data() + (corner[j] - lo) * 40;
      UINT aw[4], bw[4];
      memcpy(aw, v, 16);
      memcpy(bw, v + 16, 16);
      DecodePos(aw, pos[j]);
      DecodeUv(bw[0], uv[j]);
    }
    PanelQuad q;
    if (FitQuad(uv, pos, &q)) mesh.quads.push_back(q);
  }
  for (auto* b : vbs)
    if (b) b->Release();
  if (ib) ib->Release();
  Log("overlay: panel draw (start %u, base %d) learned: %zu quads%s%s", a.start, a.base, mesh.quads.size(),
      mesh.rigid ? "" : ", boned (not used: our shader leaves bones out)", layoutOk ? "" : ", not the panel layout");
  for (const PanelQuad& q : mesh.quads)
    Log("    quad u %.3f..%.3f v %.3f..%.3f: local origin (%.4f %.4f %.4f), per u (%.4f %.4f %.4f), per v (%.4f %.4f %.4f)",
        q.u0, q.u1, q.v0, q.v1, q.p0[0], q.p0[1], q.p0[2], q.du[0], q.du[1], q.du[2], q.dv[0], q.dv[1], q.dv[2]);
  if (!mesh.rigid) mesh.quads.clear();
  meshes.push_back(std::move(mesh));
  return &meshes.back();
}

bool EnsurePanel(ID3D11Device* dev) {
  if (r_panelVs) return true;
  if (r_panelFailed) return false;
  const D3D11_INPUT_ELEMENT_DESC el[] = {
      {"INSTANCEANDMODELDATAINDEX", 0, DXGI_FORMAT_R32G32_UINT, 0, 0, D3D11_INPUT_PER_INSTANCE_DATA, 1},
      {"POSITION", 0, DXGI_FORMAT_R32G32B32_FLOAT, 1, 0, D3D11_INPUT_PER_VERTEX_DATA, 0},
      {"TEXCOORD", 0, DXGI_FORMAT_R32G32_FLOAT, 1, 12, D3D11_INPUT_PER_VERTEX_DATA, 0},
  };
  D3D11_BUFFER_DESC vb{};
  vb.ByteWidth = sizeof(Pending::corners);
  vb.Usage = D3D11_USAGE_DYNAMIC;
  vb.BindFlags = D3D11_BIND_VERTEX_BUFFER;
  vb.CPUAccessFlags = D3D11_CPU_ACCESS_WRITE;
  D3D11_RASTERIZER_DESC rd{};
  rd.FillMode = D3D11_FILL_SOLID;
  rd.CullMode = D3D11_CULL_NONE;
  rd.DepthClipEnable = TRUE;
  const bool ok = SUCCEEDED(dev->CreateVertexShader(kPanelVs, sizeof(kPanelVs), nullptr, &r_panelVs)) &&
                  SUCCEEDED(dev->CreateInputLayout(el, 3, kPanelVs, sizeof(kPanelVs), &r_panelIl)) &&
                  SUCCEEDED(dev->CreateBuffer(&vb, nullptr, &r_panelVb)) &&
                  SUCCEEDED(dev->CreateRasterizerState(&rd, &r_rsPanel));
  if (!ok) {
    r_panelFailed = true;
    Log("overlay: could not make the panel shader or its buffers; place = panel stays off");
  }
  return ok;
}

// Slot k's rect, through the nearest learned quad of this surface: its four corners, if this draw is that quad's. The game
// can leave a panel's nearer half out for a moment and draw the other one on: the slot waits for its own (kHoldMs).
// 3D rotate (owner 2026-12-15): about the picture's middle, roll in its own plane, then pitch about its level middle
// line, then the turn (yaw) about its upright one, out of the panel's plane; then depth along the plane's normal. The
// normal du x dv points away from the viewer (owner 2026-12-15: "further/closer are actually switched up"), so toward
// the viewer is its opposite. All zero: the corners as before (the turn alone gives what it always gave: + sends the
// right edge away).
bool PlanAnchor(const PanelMesh& here, SurfaceMeshes& sm, const SlotSet& s, int k, Pending* out) {
  const PanelQuad* best = nullptr;
  const PanelMesh* bestMesh = nullptr;
  int bestIndex = 0, i = 0;
  float bestDist = 1e9f, waitDist = 1e9f;
  const float cu = s.at[0], cv = s.at[1];
  const ULONGLONG now = sm.last;
  if (now < sm.placeFrom) return false;
  for (const PanelMesh& m : sm.meshes) {
    if (!m.steady && (!m.steadyAt || now - m.steadyAt > kHoldMs)) {
      i += static_cast<int>(m.quads.size());
      continue;
    }
    for (const PanelQuad& q : m.quads) {
      const float du = cu < q.u0 ? q.u0 - cu : cu > q.u1 ? cu - q.u1 : 0.0f;
      const float dv = cv < q.v0 ? q.v0 - cv : cv > q.v1 ? cv - q.v1 : 0.0f;
      // of two as near, the one it is on: the game can draw another panel from the same surface beside the cockpit's
      const float d = sqrtf(du * du + dv * dv) - (i == sm.anchorLogged[k] ? kSamePart * 0.5f : 0.0f);
      if (!m.steady) {
        waitDist = (std::min)(waitDist, d);
      } else if (d < bestDist) {
        bestDist = d;
        best = &q;
        bestMesh = &m;
        bestIndex = i;
      }
      ++i;
    }
  }
  if (waitDist < bestDist - kSamePart) {
    if (!sm.waitFrom[k]) sm.waitFrom[k] = now;
    return false;
  }
  const SlotTex& tex = r_tex[k];
  if (!best || bestMesh != &here || !tex.w) return false;
  if (bestIndex != sm.anchorLogged[k]) {
    Log("overlay: slot %d placed on the panel quad u %.3f..%.3f v %.3f..%.3f (draw start %u)", k + 1, best->u0, best->u1,
        best->v0, best->v1, here.start);
    sm.anchorLogged[k] = bestIndex;
  }
  if (sm.waitFrom[k]) {
    static int r_waits = 0;
    if (++r_waits <= 40)
      Log("overlay: slot %d waited %llu ms for its part of the panel, which the game did not draw (now draw start %u)", k + 1,
          now - sm.waitFrom[k], here.start);
    sm.waitFrom[k] = 0;
  }
  SlotDraw& on = r_slotDraw[k];
  if (!on.known || on.start != here.start || on.base != here.base) {
    on = {true, here.start, here.base};
    r_regrow = true;
  }
  const float lenU = sqrtf(best->du[0] * best->du[0] + best->du[1] * best->du[1] + best->du[2] * best->du[2]);
  const float lenV = sqrtf(best->dv[0] * best->dv[0] + best->dv[1] * best->dv[1] + best->dv[2] * best->dv[2]);
  if (lenU <= 0 || lenV <= 0) return false;
  // the picture keeps its shape in the cockpit; cut at the rect's height
  const float w = s.rect[2];
  float h = w * lenU / lenV * static_cast<float>(tex.h) / static_cast<float>(tex.w);
  float vcut = 1.0f;
  if (s.rect[3] > 0 && h > s.rect[3]) {
    vcut = s.rect[3] / h;
    h = s.rect[3];
  }
  out->limit = s.rect[3] > 0 && w > 0 ? s.rect[3] * lenV / (w * lenU) : 0.0f;
  // the panel plane's normal, as long as one unit of u
  float n[3] = {best->du[1] * best->dv[2] - best->du[2] * best->dv[1], best->du[2] * best->dv[0] - best->du[0] * best->dv[2],
                best->du[0] * best->dv[1] - best->du[1] * best->dv[0]};
  const float nl = sqrtf(n[0] * n[0] + n[1] * n[1] + n[2] * n[2]);
  if (nl <= 0) return false;
  for (float& c : n) c *= lenU / nl;
  const float kDeg = 3.14159265f / 180.0f;
  const float ct = cosf(s.turn * kDeg), st = sinf(s.turn * kDeg);
  const float cp = cosf(s.pitch * kDeg), sp = sinf(s.pitch * kDeg);
  const float cr = cosf(s.roll * kDeg), sr = sinf(s.roll * kDeg);
  const float mid = s.rect[0] + w * 0.5f, midV = s.rect[1] + h * 0.5f;
  // unit axes: right (u), down (v), toward the viewer (n); offsets below are in the panel's local length
  float eu[3], ev[3], en[3];
  for (int c = 0; c < 3; ++c) eu[c] = best->du[c] / lenU, ev[c] = best->dv[c] / lenV, en[c] = -n[c] / lenU;
  const float sideU[4] = {-0.5f, 0.5f, -0.5f, 0.5f}, sideV[4] = {-0.5f, -0.5f, 0.5f, 0.5f};  // from the middle
  const float pu[4] = {0, 1, 0, 1}, pv[4] = {0, 0, vcut, vcut};
  const float depthL = s.depth * lenU;  // a share of the surface's width
  for (int c4 = 0; c4 < 4; ++c4) {
    const float x0 = sideU[c4] * w * lenU, y0 = sideV[c4] * h * lenV;
    const float x1 = x0 * cr - y0 * sr, y1 = x0 * sr + y0 * cr;  // roll, in its own plane (y down: + is clockwise)
    const float y2 = y1 * cp, z2 = -y1 * sp;                     // pitch: the top (y < 0) comes toward the viewer
    const float x3 = x1 * ct + z2 * st, z3 = -x1 * st + z2 * ct;  // turn (yaw): + the right edge away, as always
    for (int c = 0; c < 3; ++c)
      out->corners[c4][c] = best->p0[c] + (mid - best->uo) * best->du[c] + (midV - best->vo) * best->dv[c] +
                            x3 * eu[c] + y2 * ev[c] + (z3 + depthL) * en[c];
    out->corners[c4][3] = pu[c4];
    out->corners[c4][4] = pv[c4];
  }
  out->vcut = vcut;
  out->turn = s.turn;
  out->pitch = s.pitch;
  return true;
}

// How far down the screen a line from `top` through `bottom` (clip space) goes before its lower edge: 1 is `bottom`,
// more when that is still above the edge; 0 when it never gets there or the top is not on this side of it.
float DownTo(const float* top, const float* bottom) {
  const float a = top[1] + top[3], b = bottom[1] + bottom[3];
  return top[3] > 0 && bottom[3] > 0 && a > 0 && b < a ? a / (a - b) : 0.0f;
}

/*
  How tall the slot's picture can be before it leaves the screen. The size measurement counts pixels, and those past the
  edge are none, so the corners themselves are asked for: the panel's vertex shader run once more over them, its
  positions written to a buffer (stream output) and nothing drawn. The two upright edges are straight on the screen, so
  where they meet its lower edge follows, wherever the picture ends now.
*/
void MeasureCorners(ID3D11DeviceContext* c, SlotMeasure& m, const Pending& p) {
  const SlotTex& tex = r_tex[p.slot];
  if (r_cornersFailed) return;
  if (!m.corners) {
    ID3D11Device* dev = nullptr;
    c->GetDevice(&dev);
    if (!dev) return;
    const D3D11_SO_DECLARATION_ENTRY pos{0, "SV_Position", 0, 0, 4, 0};
    const UINT stride = 16;
    D3D11_BUFFER_DESC d{};
    d.ByteWidth = 4 * stride;
    d.BindFlags = D3D11_BIND_STREAM_OUTPUT;
    D3D11_BUFFER_DESC r = d;
    r.Usage = D3D11_USAGE_STAGING;
    r.BindFlags = 0;
    r.CPUAccessFlags = D3D11_CPU_ACCESS_READ;
    r_cornersFailed =
        (!r_cornersGs && FAILED(dev->CreateGeometryShaderWithStreamOutput(kPanelVs, sizeof(kPanelVs), &pos, 1, &stride, 1,
                                                                           D3D11_SO_NO_RASTERIZED_STREAM, nullptr,
                                                                           &r_cornersGs))) ||
        FAILED(dev->CreateBuffer(&d, nullptr, &m.corners)) || FAILED(dev->CreateBuffer(&r, nullptr, &m.cornersRead));
    dev->Release();
    if (r_cornersFailed) {
      Log("overlay: where a slot leaves the screen cannot be measured here; its height limit alone counts");
      return;
    }
  }
  ID3D11Buffer* game = nullptr;
  c->SOGetTargets(1, &game);
  if (game) {  // the game writes one itself: its place in it could not be put back
    game->Release();
    return;
  }
  const UINT start = 0;
  ID3D11Buffer* const none = nullptr;
  c->IASetPrimitiveTopology(D3D11_PRIMITIVE_TOPOLOGY_POINTLIST);
  c->GSSetShader(r_cornersGs, nullptr, 0);
  c->SOSetTargets(1, &m.corners, &start);
  c->DrawInstanced(4, 1, 0, p.instance);
  c->SOSetTargets(1, &none, &start);
  c->CopyResource(m.cornersRead, m.corners);
  m.shape = static_cast<float>(tex.h) * p.vcut / static_cast<float>(tex.w);
  m.limit = p.limit;
  m.cornersPending = true;
}

void ReadCorners(ID3D11DeviceContext* c, SlotMeasure& m, int slot) {
  D3D11_MAPPED_SUBRESOURCE at{};
  if (FAILED(c->Map(m.cornersRead, 0, D3D11_MAP_READ, D3D11_MAP_FLAG_DO_NOT_WAIT, &at))) return;  // not there yet
  float v[4][4];
  memcpy(v, at.pData, sizeof(v));
  c->Unmap(m.cornersRead, 0);
  m.cornersPending = false;
  const float left = DownTo(v[0], v[2]), right = DownTo(v[1], v[3]);
  if (left <= 0 || right <= 0) return;  // looking away: what was measured stays
  float tall = (std::min)(left, right) * m.shape;
  if (m.limit > 0) tall = (std::min)(tall, m.limit);
  const LONG was = InterlockedExchange(&g_seenTall[slot], static_cast<LONG>((std::min)(tall, 100.0f) * 1000.0f + 0.5f));
  if (!was) Log("overlay: slot %d can be %.2f times as tall as wide on this screen", slot + 1, tall);
}

/*
  The slot's on-screen size: its quad drawn once more, writing nothing and with no depth test, inside an occlusion
  query (the samples it covers, cockpit struts or not), twice a second at most; the answer is read a few frames later
  without waiting. pixels = W x H with W / H the picture's shape; a turn about the upright line narrows W by cos(turn)
  while the texels across stay as many, so the width that gives a texel per pixel up the picture is
  sqrt(pixels x shape / cos(turn)). A pitch narrows H by cos(pitch) the same way (3D rotate, owner 2026-12-15): the
  area shrinks by both; a roll keeps it.
*/
void Measure(ID3D11DeviceContext* c, const Pending& p, ID3D11RenderTargetView* rtv) {
  SlotMeasure& m = r_meas[p.slot];
  const SlotTex& tex = r_tex[p.slot];
  if (m.cornersPending) ReadCorners(c, m, p.slot);
  if (m.pending) {
    UINT64 n = 0;
    const HRESULT hr = c->GetData(m.q, &n, sizeof(n), D3D11_ASYNC_GETDATA_DONOTFLUSH);
    if (hr == S_FALSE) return;  // not there yet
    m.pending = false;
    if (hr == S_OK && n > 0) {
      const double pixels = static_cast<double>(n) / m.samples;
      const double ct =
          (std::max)(0.2, cos(m.turn * 3.14159265358979 / 180.0) * cos(m.pitch * 3.14159265358979 / 180.0));
      const LONG w = static_cast<LONG>(sqrt(pixels * m.aspect / ct) + 0.5);
      g_seenExact[p.slot] = false;
      if (InterlockedExchange(&g_seenW[p.slot], w) == 0) Log("overlay: slot %d measured %ld px wide on screen", p.slot + 1, w);
    }
  }
  const ULONGLONG now = GetTickCount64();
  if (m.noQuery || now - m.issued < kMeasureMs || !tex.w || !tex.h || !rtv) return;
  if (!m.q) {
    ID3D11Device* dev = nullptr;
    c->GetDevice(&dev);
    D3D11_QUERY_DESC qd{D3D11_QUERY_OCCLUSION, 0};
    const bool ok = dev && SUCCEEDED(dev->CreateQuery(&qd, &m.q));
    if (dev) dev->Release();
    if (!ok) {
      m.noQuery = true;
      return;
    }
  }
  ID3D11Resource* res = nullptr;
  rtv->GetResource(&res);
  ID3D11Texture2D* t2 = nullptr;
  if (res && SUCCEEDED(res->QueryInterface(IID_PPV_ARGS(&t2)))) {
    D3D11_TEXTURE2D_DESC d{};
    t2->GetDesc(&d);
    m.samples = (std::max)(1u, d.SampleDesc.Count);
    t2->Release();
  }
  if (res) res->Release();
  m.aspect = static_cast<float>(tex.w) / (static_cast<float>(tex.h) * (std::max)(0.01f, p.vcut));
  m.turn = p.turn;
  m.pitch = p.pitch;
  c->OMSetBlendState(r_blendNone, nullptr, 0xFFFFFFFF);
  c->OMSetDepthStencilState(r_ds, 0);
  c->Begin(m.q);
  c->DrawInstanced(4, 1, 0, p.instance);
  c->End(m.q);
  m.issued = now;
  m.pending = true;
  if (!m.cornersPending) MeasureCorners(c, m, p);
}

/*
  Whether the target's alpha is how much of the scene still shows below it, told by the blending of the panel's own draw:
  it takes its share away and puts nothing in. The game's scene has no alpha. A mod in front that draws the game's HUD
  into a picture of its own and lays it over the scene later (ED-UP, after its upscaler) keeps it so. With our cover put
  in, as usual, the scene would show in full behind the picture: no shadow, no opacity, only its light added.
*/
bool AlphaShows(ID3D11BlendState* panel) {
  if (!panel) return false;
  D3D11_BLEND_DESC d{};
  panel->GetDesc(&d);
  const auto& rt = d.RenderTarget[0];
  return rt.BlendEnable && rt.SrcBlendAlpha == D3D11_BLEND_ZERO && (rt.RenderTargetWriteMask & D3D11_COLOR_WRITE_ENABLE_ALPHA);
}

float r_shown = 1.0f;  // how much of the HUD shows, 0 .. 1 (StepShown)

double Seconds() {
  static LARGE_INTEGER freq{};
  if (!freq.QuadPart) QueryPerformanceFrequency(&freq);
  LARGE_INTEGER now;
  QueryPerformanceCounter(&now);
  return static_cast<double>(now.QuadPart) / static_cast<double>(freq.QuadPart);
}

// The pixel shader's constants (overlay.hlsl Look): `own`, then the picture's radar sweep where it has come to by now.
void PutLook(ID3D11DeviceContext* c, const float (&own)[kLookOwn], const SlotTex& tex) {
  D3D11_MAPPED_SUBRESOURCE m{};
  if (FAILED(c->Map(r_look, 0, D3D11_MAP_WRITE_DISCARD, 0, &m))) return;
  float all[kLook] = {};
  memcpy(all, own, sizeof(own));
  const Sweep& s = tex.sweep;
  if (s.alpha > 0) {
    const double turns = floor(Seconds() * s.steps) / s.steps / s.turn;
    const double angle = (turns - floor(turns)) * 6.283185307179586;
    float* const to = all + kLookOwn;
    for (int row = 0; row < 3; ++row) memcpy(to + row * 4, s.to + row * 3, 3 * sizeof(float));
    to[3] = static_cast<float>(cos(angle));
    to[7] = static_cast<float>(sin(angle));
    to[11] = s.alpha;
    memcpy(to + 12, s.colour, sizeof(s.colour));
    to[15] = static_cast<float>(tex.h) / static_cast<float>(tex.w);
  }
  memcpy(m.pData, all, sizeof(all));
  c->Unmap(r_look, 0);
}

void DrawAnchored(ID3D11DeviceContext* c, const Pending& p) {
  const SlotTex& tex = r_tex[p.slot];
  if (!tex.srv) return;
  if (p.gameLight) GameLightNote(c);
  Saved s;
  Save(c, s);
  // The game's own target, for which the HUD's layer may stand (hudlayer.h). A slot in front goes where the HUD goes.
  ID3D11RenderTargetView* const game = HudLayerStandsFor(s.rtv[0]);
  ID3D11RenderTargetView* into = s.rtv[0];
  // Behind the game's HUD: what it has drawn of it so far; null (nothing yet, or no layer here) is in front, as without.
  ID3D11ShaderResourceView* hud = nullptr;
  if (p.behind && !HudLayerSlot(p.slot, s.rtv[0], &into, &hud)) return Release(s);
  DXGI_FORMAT target = DXGI_FORMAT_UNKNOWN;
  if (game) {
    D3D11_RENDER_TARGET_VIEW_DESC rd{};
    game->GetDesc(&rd);
    target = rd.Format;
  }
  const bool linear = p.colour == 1 || (p.colour == 0 && LinearTarget(target));
  if (target != r_targetLogged) {
    Log("overlay: the panel's target is format %u: the picture's colours go in as %s", static_cast<UINT>(target),
        linear ? "linear light" : "screen colours");
    r_targetLogged = target;
  }
  ID3D11Buffer* vb1 = nullptr;
  UINT stride1 = 0, off1 = 0;
  c->IAGetVertexBuffers(1, 1, &vb1, &stride1, &off1);
  D3D11_MAPPED_SUBRESOURCE m{};
  if (SUCCEEDED(c->Map(r_panelVb, 0, D3D11_MAP_WRITE_DISCARD, 0, &m))) {
    memcpy(m.pData, p.corners, sizeof(p.corners));
    c->Unmap(r_panelVb, 0);
  }
  PutLook(c, {p.brightness, p.opacity, tex.premul ? 1.0f : 0.0f, linear ? 1.0f : 0.0f, p.outline ? 1.0f : 0.0f, p.vcut,
              p.shadow, hud ? 1.0f : 0.0f, p.gameLight ? 1.0f : 0.0f}, tex);
  const UINT stride = 20, off = 0;
  c->IASetInputLayout(r_panelIl);
  c->IASetPrimitiveTopology(D3D11_PRIMITIVE_TOPOLOGY_TRIANGLESTRIP);
  c->IASetVertexBuffers(1, 1, &r_panelVb, &stride, &off);  // slot 0 stays the game's: this panel's instance
  c->VSSetShader(r_panelVs, nullptr, 0);                   // b0, b1, t33 stay the game's: its placement data
  c->GSSetShader(nullptr, nullptr, 0);
  c->HSSetShader(nullptr, nullptr, 0);
  c->DSSetShader(nullptr, nullptr, 0);
  c->PSSetShader(r_ps, nullptr, 0);
  ID3D11ShaderResourceView* const pictures[2] = {tex.srv, hud};
  c->PSSetShaderResources(0, 2, pictures);
  c->PSSetSamplers(0, 1, &r_samp);
  c->PSSetConstantBuffers(0, 1, &r_look);
  c->RSSetState(r_rsPanel);
  const bool shows = game == s.rtv[0] && AlphaShows(s.bs), premul = tex.premul || hud;
  if (shows && !r_showsLogged) Log("overlay: another mod draws the game's HUD into a layer of its own: blended to suit it");
  r_showsLogged = r_showsLogged || shows;
  c->OMSetBlendState(shows ? (premul ? r_blendPremulShows : r_blendShows) : premul ? r_blendPremul : r_blend, nullptr, 0xFFFFFFFF);
  c->OMSetRenderTargets(1, &into, s.dsv);  // the game's colour target and depth, the panel's own depth test
  c->DrawInstanced(4, 1, 0, p.instance);
  Measure(c, p, into);
  c->IASetVertexBuffers(1, 1, &vb1, &stride1, &off1);
  if (vb1) vb1->Release();
  Restore(c, s);
}

// A picture drawn flat into `rtv`: `vp` is the place of all of it, `cut` what of it may be seen.
void DrawFlat(ID3D11DeviceContext* c, ID3D11RenderTargetView* rtv, const SlotTex& tex, const D3D11_VIEWPORT& vp, const D3D11_RECT& cut,
              const float (&look)[kLookOwn]) {
  Saved s;
  Save(c, s);
  PutLook(c, look, tex);
  c->IASetInputLayout(nullptr);
  c->IASetPrimitiveTopology(D3D11_PRIMITIVE_TOPOLOGY_TRIANGLESTRIP);
  c->VSSetShader(r_vs, nullptr, 0);
  c->PSSetShader(r_ps, nullptr, 0);
  c->GSSetShader(nullptr, nullptr, 0);
  c->HSSetShader(nullptr, nullptr, 0);
  c->DSSetShader(nullptr, nullptr, 0);
  c->OMSetRenderTargets(1, &rtv, nullptr);  // a surface leaves its PS slot here; Restore binds it again
  c->PSSetShaderResources(0, 1, &tex.srv);
  c->PSSetSamplers(0, 1, &r_samp);
  c->PSSetConstantBuffers(0, 1, &r_look);
  c->RSSetViewports(1, &vp);
  c->RSSetScissorRects(1, &cut);
  c->RSSetState(r_rs);
  c->OMSetBlendState(tex.premul ? r_blendPremul : r_blend, nullptr, 0xFFFFFFFF);
  c->OMSetDepthStencilState(r_ds, 0);
  c->Draw(4, 0);
  Restore(c, s);
}

// Slot 1's picture into a game panel's own (`place = texture`).
void Draw(ID3D11DeviceContext* c, ID3D11RenderTargetView* rtv, const D3D11_TEXTURE2D_DESC& d, const float rect[4],
          float brightness, float opacity, float shadow) {
  const SlotTex& tex = r_tex[0];
  // The rect's width; the height follows the picture's shape (the live HUD's height changes with what it shows).
  const float w = rect[2] * d.Width;
  const float h = tex.w ? w * static_cast<float>(tex.h) / static_cast<float>(tex.w) : rect[3] * d.Height;
  D3D11_VIEWPORT vp{rect[0] * d.Width, rect[1] * d.Height, w, h, 0.0f, 1.0f};
  // Cut at the rect: a tall picture (the HUD grows with what it shows) never reaches a neighbouring panel's part of
  // the surface (owner 2026-12-14: the HUD's bottom split into the small panels below).
  const LONG x0 = static_cast<LONG>(vp.TopLeftX), y0 = static_cast<LONG>(vp.TopLeftY);
  LONG x1 = static_cast<LONG>(vp.TopLeftX + w + 0.5f), y1 = static_cast<LONG>((rect[1] + rect[3]) * d.Height + 0.5f);
  const LONG pictureBottom = static_cast<LONG>(vp.TopLeftY + h + 0.5f);
  if (y1 > pictureBottom) y1 = pictureBottom;
  if (x1 > static_cast<LONG>(d.Width)) x1 = static_cast<LONG>(d.Width);
  if (y1 > static_cast<LONG>(d.Height)) y1 = static_cast<LONG>(d.Height);
  const D3D11_RECT cut{x0, y0, x1, y1};
  DrawFlat(c, rtv, tex, vp, cut, {brightness, opacity, tex.premul ? 1.0f : 0.0f, 0.0f, 0.0f, 1.0f, shadow});
}

/*
  A slot's place on the screen. x 0 is at its left edge and 1 at its right one, whatever the HUD's width; y its top, as a
  share of the height. The width is a share of a 16:9 screen as high as this one, as the game measures its own HUD: the
  same on every screen of that height. Whole pixels, and a picture that is all but as wide as its place is drawn as it is:
  its letters stay sharp.
*/
struct Spot {
  float x = 0, y = 0, w = 0, h = 0;  // the whole picture, in pixels
  float bottom = 0;                  // cut here: the slot's height limit, or the screen's edge
  float asked = 0;                   // as wide as it is set
};
constexpr float kAsItIs = 0.02f;
Spot SpotOf(const SlotSet& t, const SlotTex& tex, UINT screenW, UINT screenH) {
  const float W = static_cast<float>(screenW), H = static_cast<float>(screenH);
  Spot p;
  p.asked = std::clamp(floorf(t.rect[2] * (std::min)(W, H * 16.0f / 9.0f) + 0.5f), 1.0f, W);
  const float picture = static_cast<float>(tex.w);
  p.w = fabsf(picture - p.asked) <= p.asked * kAsItIs && picture <= W ? picture : p.asked;
  p.h = p.w * static_cast<float>(tex.h) / picture;
  p.x = floorf(std::clamp(t.rect[0], 0.0f, 1.0f) * (W - p.w) + 0.5f);
  p.y = floorf(std::clamp(t.rect[1], 0.0f, 0.95f) * H + 0.5f);
  p.bottom = (std::min)(H, p.y + (std::max)(1.0f, floorf(t.rect[3] * H + 0.5f)));
  return p;
}

// How bright the suit's own HUD draws its brightest letters, in screen colours.
constexpr float kSuitWhite = 0.86f;
constexpr float kScreenGamma = 2.2f;

void DrawOnScreen(ID3D11DeviceContext* c, int k, const Settings& s, UINT screenW, UINT screenH) {
  const SlotSet& t = s.slot[k];
  const SlotTex& tex = r_tex[k];
  const Spot p = SpotOf(t, tex, screenW, screenH);
  ID3D11RenderTargetView* into = nullptr;
  c->OMGetRenderTargets(1, &into, nullptr);
  if (!into) return;
  D3D11_RENDER_TARGET_VIEW_DESC vd{};
  into->GetDesc(&vd);
  const bool linear = s.colour == 1 || (s.colour == 0 && LinearTarget(vd.Format));
  // The brightness is one of light, as in the cockpit's scene.
  const float light = s.gameLight ? powf(kSuitWhite, kScreenGamma) : t.brightness;
  const float bottom = (std::min)(p.bottom, p.y + p.h);
  const D3D11_VIEWPORT vp{p.x, p.y, p.w, p.h, 0.0f, 1.0f};
  const D3D11_RECT cut{static_cast<LONG>(p.x), static_cast<LONG>(p.y), static_cast<LONG>(p.x + p.w), static_cast<LONG>(bottom + 0.5f)};
  DrawFlat(c, into, tex, vp, cut,
           {linear ? light : powf(light, 1.0f / kScreenGamma), t.opacity * r_shown, tex.premul ? 1.0f : 0.0f, linear ? 1.0f : 0.0f,
            s.edit == k + 1 ? 1.0f : 0.0f, (bottom - p.y) / p.h, t.shadow});
  into->Release();
  g_seenExact[k] = true;
  InterlockedExchange(&g_seenTall[k], static_cast<LONG>((p.bottom - p.y) / p.asked * 1000.0f));
  if (InterlockedExchange(&g_seenW[k], static_cast<LONG>(p.asked)) != static_cast<LONG>(p.asked))
    Log("overlay: slot %d on the screen (%ux%u): %.0f px wide at %.0f, %.0f", k + 1, screenW, screenH, p.w, p.x, p.y);
  ++r_screenDraws;
}

/*
  In a scanner the game draws its Comms and Info panels alone. EDEXO hears that one was left from the game's status file,
  1 to 1.5 s after the cockpit is back, and for so long the scanner's HUD stayed on the Comms panel. The cockpit's upright
  panels are there at once: with the first of them the HUD goes, as if EDEXO had said so, until it has the ship's in place.
  Where they never were away it stays: nothing says then that the scanner was left. Nor does a pause in which the game
  drew no panel at all.
*/
constexpr ULONGLONG kCockpitMs = 500;  // none of a kind of panel for this long: they are not there
constexpr LONG kLeaveMs = 200;
ULONGLONG r_uprightAt = 0, r_seenAt = 0;
bool r_inScanner = false;  // its two panels alone
bool r_leftScanner = false;
void SeeCockpit(UINT w, UINT h, bool scanner, ULONGLONG now) {
  const bool upright = IsShape(w, h, 2200, 1800) || IsShape(w, h, 2048, 1280);
  if (now - r_seenAt > kCockpitMs) r_uprightAt = now;
  r_seenAt = now;
  if (!scanner) {
    r_inScanner = r_leftScanner = false;
  } else if (upright) {
    r_leftScanner = r_leftScanner || r_inScanner;
    r_inScanner = false;
  } else if (now - r_uprightAt > kCockpitMs) {
    r_inScanner = true;
    r_leftScanner = false;
  }
  if (upright) r_uprightAt = now;
}

/*
  One step of the fade to where EDEXO wants the HUD (g_away). The cockpit panels are not drawn at all while a map covers
  them: back from there, the HUD is gone at once when it should be, and fades in from where it was, never in one step
  (kMostMs of the fade a frame at most; a game slower than that still gets there).
*/
constexpr double kMostMs = 50.0;
void StepShown() {
  const double now = Seconds();
  static double last = now;
  double ms = (now - last) * 1000.0;
  last = now;
  const bool away = g_away != 0 || r_leftScanner;
  if (away ? r_shown <= 0.0f : r_shown >= 1.0f) return;
  if (!away) ms = (std::min)(ms, kMostMs);
  const LONG fade = r_leftScanner && !g_away ? kLeaveMs : g_awayMs;
  const float step = fade > 0 ? static_cast<float>(ms / fade) : 1.0f;
  r_shown = away ? (std::max)(0.0f, r_shown - step) : (std::min)(1.0f, r_shown + step);
}

// The render thread's settings with the panels as large as EDEXO wants them. Not `place = texture`: a picture drawn into
// a surface of the game's would grow over the game's own part of it. Slots on two halves of one surface are on two panels
// and do not meet, however close their numbers are: taken for neighbours, moving one pushed the other the opposite way.
void Grow(Settings& s, LONG thousandths) {
  float rects[kMaxSlots][4];
  int on[kMaxSlots];
  auto apart = [](const SlotDraw& a, const SlotDraw& b) {
    return a.known && b.known && (a.start != b.start || a.base != b.base);
  };
  for (int k = 0; k < kMaxSlots; ++k) {
    SlotSet& t = s.slot[k];
    t.at[0] = t.rect[0] + t.rect[2] * 0.5f;
    t.at[1] = t.rect[1];
    memcpy(rects[k], t.rect, sizeof(t.rect));
    on[k] = -1;
    if (!t.present || t.screen || (k > 0 && !s.slotMode)) continue;
    on[k] = k;
    for (int j = 0; j < k && on[k] == k; ++j)
      if (on[j] == j && s.slot[j].shapeW == t.shapeW && s.slot[j].shapeH == t.shapeH && !apart(r_slotDraw[j], r_slotDraw[k])) on[k] = j;
  }
  if (thousandths == 1000 || !(s.panel || s.slotMode)) return;
  GrowRects(rects, on, kMaxSlots, static_cast<float>(thousandths) / 1000.0f);
  for (int k = 0; k < kMaxSlots; ++k) memcpy(s.slot[k].rect, rects[k], sizeof(rects[k]));
}

// Whether a slot that shows something goes behind the game's HUD: only then is the HUD drawn into its layer.
bool r_layerWanted = false;
// Not in the target's place: the outline of the slot being edited stays in front, and a developer may ask for it.
bool r_layerTwice = false;

void WantLayer(ID3D11DeviceContext* ctx, const Settings& s) {
  bool want = false, outline = false;
  if (s.on && (s.panel || s.slotMode))
    for (int k = 0; k < (s.slotMode ? kMaxSlots : 1); ++k)
      if (s.slot[k].present && s.slot[k].behind && !s.slot[k].screen && r_tex[k].w) {
        want = true;
        outline = outline || s.edit == k + 1;
      }
  if (r_layerWanted && !want) HudLayerDrop(ctx);
  r_layerWanted = want;
  r_layerTwice = s.layerTwice || outline;
}

// Every slot is where it was: the same slots, on the same panels, in the same position.
bool SamePlaces(const Settings& a, const Settings& b) {
  if (a.panel != b.panel || a.slotMode != b.slotMode) return false;
  for (int k = 0; k < kMaxSlots; ++k) {
    const SlotSet &x = a.slot[k], &y = b.slot[k];
    if (x.present != y.present || x.screen != y.screen || x.shapeW != y.shapeW || x.shapeH != y.shapeH || x.turn != y.turn || x.pitch != y.pitch ||
        x.roll != y.roll || x.depth != y.depth || !std::equal(x.rect, x.rect + 4, y.rect))
      return false;
  }
  return true;
}

// The render thread's settings: today's, copied when they changed.
const Settings& SettingsNow() {
  static Settings r_set;
  static LONG r_setVersion = -1;
  if (r_setVersion != g_setVersion || r_regrow) {
    r_regrow = false;
    const Settings before = r_set;
    AcquireSRWLockShared(&g_lock);
    r_set = g_set;
    r_setVersion = g_setVersion;
    ReleaseSRWLockShared(&g_lock);
    Grow(r_set, g_grow);
    // On its way out while its places change (into a scanner): gone at once, or the old picture shows at the new place.
    if (g_away && !SamePlaces(before, r_set)) r_shown = 0.0f;
  }
  return r_set;
}

ULONGLONG r_panelAt = 0;  // the last cockpit panel

}  // namespace

void OverlayStart() {
  static volatile LONG started = 0;
  if (InterlockedExchange(&started, 1)) return;
  if (!*LogDir()) {
    Log("overlay: no folder for its settings; off");
    return;
  }
  HANDLE t = CreateThread(nullptr, 0, &Worker, nullptr, 0, nullptr);
  if (t) CloseHandle(t);
  HANDLE p = CreateThread(nullptr, 0, &PipeReader, nullptr, 0, nullptr);
  if (p) CloseHandle(p);
}

bool OverlayBeforePanelDraw(ID3D11Device* dev, ID3D11DeviceContext* ctx, ID3D11Texture2D* surface, UINT slot,
                            const DrawArgs& a) {
  if (!surface) return false;
  D3D11_TEXTURE2D_DESC d;
  surface->GetDesc(&d);
  g_overlayBusy = true;
  if (g_dumpWanted) Dump(dev, ctx, surface, d);
  r_panelAt = GetTickCount64();
  const Settings& s = SettingsNow();
  auto shapeOf = [&](const SlotSet& t) { return !t.screen && HasShape(d.Width, d.Height, t); };
  bool swapped = false;
  r_pendCount = 0;
  SeeCockpit(d.Width, d.Height, s.scanner, r_panelAt);
  StepShown();
  const SlotSet& one = s.slot[0];
  if (s.on && (s.panel || s.slotMode)) {
    // every slot placed through a panel of this surface's shape; the draw is learned once, for all of them
    PanelMesh* m = nullptr;
    SurfaceMeshes* sm = nullptr;
    for (int k = 0; k < kMaxSlots; ++k) {
      const SlotSet& t = s.slot[k];
      if (!t.present || (k > 0 && !s.slotMode) || !shapeOf(t)) continue;
      if (!Ensure(dev) || !EnsurePanel(dev)) break;
      // Gone (a game panel is open): the last picture stands in for the placing, the new one waits until it shows.
      if (r_shown > 0.0f ? !EnsureImage(dev, ctx, k) : !r_tex[k].srv) continue;
      if (!sm) {
        sm = &MeshesFor(d.Width, d.Height);
        SurfaceDrawn(*sm, GetTickCount64());
        // full: the longest-unseen draw (over 5 s) makes room; pointers into the list are taken only after this
        if (sm->meshes.size() >= 16) {
          auto old = std::min_element(sm->meshes.begin(), sm->meshes.end(),
                                      [](const PanelMesh& x, const PanelMesh& y) { return x.seen < y.seen; });
          const bool known = std::any_of(sm->meshes.begin(), sm->meshes.end(),
                                         [&](const PanelMesh& q) { return q.start == a.start && q.base == a.base; });
          if (!known && sm->last - old->seen > 5000) {
            sm->meshes.erase(old);
            for (int& al : sm->anchorLogged) al = -1;
          }
        }
        m = sm->meshes.size() < 16 ? LearnMesh(dev, ctx, a, sm->meshes) : nullptr;
        if (!m)
          for (PanelMesh& q : sm->meshes)
            if (q.start == a.start && q.base == a.base) m = &q;
        if (m) Weigh(*sm, *m);
      }
      Pending& p = r_pend[r_pendCount];
      if (r_shown > 0.0f && m && !OnAnother(k, *sm, t) && PlanAnchor(*m, *sm, t, k, &p)) {
        r_slotOn[k] = sm;
        p.slot = k;
        p.instance = a.startInstance;
        p.brightness = t.brightness;
        p.opacity = t.opacity * r_shown;
        p.shadow = t.shadow;
        p.colour = s.colour;
        p.outline = s.edit == k + 1;
        p.behind = t.behind;
        p.gameLight = s.gameLight;
        ++r_pendCount;  // drawn after the game's draw of this panel (OverlayAfterPanelDraw)
        swapped = true;
      }
    }
  } else if (s.on && !s.panel && r_shown > 0.0f && slot < D3D11_COMMONSHADER_INPUT_RESOURCE_SLOT_COUNT && shapeOf(one) && Ensure(dev) &&
             EnsureImage(dev, ctx, 0)) {
    ID3D11ShaderResourceView* game = nullptr;
    ctx->PSGetShaderResources(slot, 1, &game);
    D3D11_SHADER_RESOURCE_VIEW_DESC gd{};
    if (game) game->GetDesc(&gd);
    if (game && gd.ViewDimension == D3D11_SRV_DIMENSION_TEXTURE2D && EnsureComposite(dev, d, gd.Format)) {
      ctx->CopySubresourceRegion(r_comp, 0, 0, 0, 0, surface, 0, nullptr);
      // In the panel's own picture: the game's shader makes it as bright as the rest of the panel.
      Draw(ctx, r_compRtv, d, one.rect, s.gameLight ? 1.0f : one.brightness, one.opacity * r_shown, one.shadow);
      ctx->PSSetShaderResources(slot, 1, &r_compSrv);
      r_gameSrv = game;  // put back after the game's draw (OverlayAfterPanelDraw)
      r_gameSlot = slot;
      game = nullptr;
      swapped = true;
      ++r_draws;
    }
    if (game) game->Release();
  }
  WantLayer(ctx, s);
  if (r_layerWanted && r_shown > 0.0f) HudLayerOpen(ctx, r_layerTwice);
  g_overlayBusy = false;
  return swapped;
}

void OverlayOnScreen(ID3D11Device* dev, ID3D11DeviceContext* ctx) {
  UINT w = 0, h = 0;
  if (!ScreenNow(ctx, &w, &h) || GetTickCount64() - r_panelAt < kCockpitMs) return;
  g_overlayBusy = true;
  const Settings& s = SettingsNow();
  if (!s.scanner) r_inScanner = r_leftScanner = false;  // no panel comes here to say so
  StepShown();
  for (int k = 0; k < (s.slotMode ? kMaxSlots : 1); ++k) {
    if (!s.on || !s.slot[k].present || !s.slot[k].screen) continue;
    if (!Ensure(dev)) break;
    if (r_shown > 0.0f && EnsureImage(dev, ctx, k)) DrawOnScreen(ctx, k, s, w, h);
  }
  g_overlayBusy = false;
}

void OverlayForgetDevice() {
  for (int k = 0; k < kMaxSlots; ++k) {
    DropTexture(k);
    r_tex[k] = SlotTex{};
    SlotMeasure& m = r_meas[k];
    Rel(m.q);
    Rel(m.corners);
    Rel(m.cornersRead);
    m = SlotMeasure{};
  }
  DropComposite();
  Rel(r_cornersGs);
  Rel(r_vs);
  Rel(r_ps);
  Rel(r_samp);
  Rel(r_blend);
  Rel(r_blendPremul);
  Rel(r_blendShows);
  Rel(r_blendPremulShows);
  Rel(r_blendNone);
  Rel(r_look);
  Rel(r_rs);
  Rel(r_ds);
  Rel(r_panelVs);
  Rel(r_panelIl);
  Rel(r_panelVb);
  Rel(r_rsPanel);
  r_failed = r_panelFailed = r_cornersFailed = false;
  if (r_surfaces) {
    for (SurfaceMeshes* m : *r_surfaces) delete m;
    r_surfaces->clear();
  }
  for (SurfaceMeshes*& on : r_slotOn) on = nullptr;
  for (SlotDraw& on : r_slotDraw) on = SlotDraw{};
  ScreenTargets(0, nullptr, nullptr);
  ReadyForget();
  HudLayerForget();
  GameLightForgetDevice();
}

void OverlayBeforeHudPicture(ID3D11DeviceContext* ctx) {
  if (!r_layerWanted || r_shown <= 0.0f) return;
  g_overlayBusy = true;
  HudLayerOpen(ctx, r_layerTwice);
  g_overlayBusy = false;
}

void OverlayAfterPanelDraw(ID3D11DeviceContext* ctx) {
  if (r_pendCount) {
    g_overlayBusy = true;
    for (int i = 0; i < r_pendCount; ++i) DrawAnchored(ctx, r_pend[i]);
    if (r_layerWanted) HudLayerSlotsDrawn(ctx);
    g_overlayBusy = false;
    r_draws += static_cast<uint64_t>(r_pendCount);
    r_pendCount = 0;
  }
  if (!r_gameSrv) return;
  g_overlayBusy = true;
  ctx->PSSetShaderResources(r_gameSlot, 1, &r_gameSrv);
  g_overlayBusy = false;
  r_gameSrv->Release();
  r_gameSrv = nullptr;
}

LONG OverlayDumpRound() { return g_dumpRound; }
bool OverlayDumpWanted() { return g_dumpWanted != 0; }

void OverlayLogStats(bool log) {
  const LONG frames = InterlockedExchange(&g_liveFrames, 0), ready = InterlockedExchange(&g_madeReady, 0);
  if (log && (r_draws || frames))
    Log("  overlay: %llu panel draws with the picture, %ld live frames from EDEXO, %ld of them made ahead", r_draws, frames, ready);
  if (log && r_screenDraws) Log("  overlay: %llu pictures drawn on the screen", r_screenDraws);
  HudLayerLogStats(log);
  r_draws = r_screenDraws = 0;
}

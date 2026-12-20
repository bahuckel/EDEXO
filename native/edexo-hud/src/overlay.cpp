// edexo_hud.dll P2: EDEXO's picture drawn into an area of a cockpit panel's surface texture, so it rides the cockpit
// exactly as the game's own panel does (HUD float, owner test only; docs/spec-hud-float-14122026.md §13). See overlay.h.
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

#include "framelog.h"
#include "texfix.h"
#include "geometry.h"
#include "log.h"
#include "overlay.h"
#include "panel_vs.h"    // kPanelVs (fxc, build.mjs)
#include "overlay_ps.h"  // kOverlayPs (fxc, build.mjs)
#include "shadow_ps.h"   // kShadowPs
#include "plate_ps.h"    // kPlatePs
#include "cards_ps.h"    // kCardsPs
#include "overlay_vs.h"  // kOverlayVs

volatile bool g_overlayBusy = false;

namespace {

// HUD slots (owner 2026-12-15, spec §13.11): up to 8 pictures, each placed on its own. Slot 1 ([0]) is the file's
// top-level keys and the only one in the one-panel mode; slot K the `slotK.` keys, drawn while `slotmode = 1`.
constexpr int kMaxSlots = 8;
struct SlotSet {
  bool present = false;
  UINT shapeW = 2200, shapeH = 1800;             // which surface, by its shape (EDWorld's sizes, at 4K)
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
};
struct Settings {
  bool on = true;
  std::wstring image = L"test.png";
  bool panel = false;     // place = panel: a quad of ours placed through the nearest panel (rect may leave 0..1)
  int colour = 0;         // place = panel: 0 auto (from the target's format), 1 linear, 2 screen
  bool slotMode = false;  // every slot drawn (always as panels of their own), not slot 1 alone
  int edit = 0;           // the slot with the green dotted outline, 1-based; 0 none
  SlotSet slot[kMaxSlots];
};

/*
  A skin (owner 2026-12-20, test arts: "shadows behind and text from those fields included, just a different visual"),
  in skin.ini beside edexo_hud.ini (its own file: EDEXO's launcher writes edexo_hud.ini whole; the launcher's Skin
  row writes skin.ini):
  - plates (owner 2026-12-20 after the first look: fixed plates were "all over the place"): made each frame from the
    game's own cover, so they sit exactly behind what the panel shows and come and go with it. plate / edge / glow /
    grid = r g b a (0..255) colours of the plate, its rim, a soft glow outside it and grid lines on it; size 1..4: how
    far the plate reaches past the text (2^(size+1) px blocks); gain: how little cover makes a plate.
  - shadow 0..1: a soft dark halo right under the game's own text and lines; shadowsize: its reach in pixels (1..8).
  - art: skins\<name>\<W>x<H>.png beside it, one picture per game panel surface by its size (the nearest of the same
    shape when the size differs), over the whole surface, under the game's pixels (mode = under) or over (over).
    none: no pictures. (`skin =` is read as art: the first test files.)
*/
struct SkinSettings {
  std::wstring name;  // art
  bool under = true;
  float brightness = 1.0f, opacity = 1.0f;
  float shadow = 0.0f, shadowSize = 3.0f;
  float plate[4] = {}, edge[4] = {}, glow[4] = {}, grid[4] = {};  // 0..1, alpha last
  float size = 2.0f, gain = 6.0f, gridPx = 16.0f;
  /*
    Interior (owner 2026-12-20: "removed the in-game cards that are not the bottom radar and ship + shield ones",
    and for what EDEXO cannot rebuild "color change for them but everything could be kept original"): `hide` areas
    blank the game's own cards (EDEXO's cards take their place), `tint` recolours every game pixel left.
  */
  struct Hide {
    double shape = 1.0;          // the surface's width / height
    float r[4] = {0, 0, 1, 1};  // x0 y0 x1 y1, shares of the surface
  };
  std::vector<Hide> hides;  // at most kMaxHides
  float tint[9] = {1, 0, 0, 0, 1, 0, 0, 0, 1};
  bool tinted = false;
  // `recolour = r g b`: only the game's orange-ish pixels drawn in this colour at their own brightness (red warnings,
  // the shields' cyan and white stay); wins over `tint`.
  float recolour[3] = {1, 1, 1};
  bool recoloured = false;
  bool plates() const { return plate[3] > 0.0f || edge[3] > 0.0f || glow[3] > 0.0f; }
  bool cards() const { return tinted || recoloured || !hides.empty(); }
  bool any() const { return !name.empty() || shadow > 0.0f || plates() || cards(); }
};
constexpr size_t kMaxHides = 16;
constexpr int kHidesPerSurface = 8;  // PsCards' cbuffer

SkinSettings ReadSkinIni(const std::wstring& path);

struct DumpJob {
  UINT w = 0, h = 0;
  std::vector<uint8_t> rgba;
};

// ---- shared between the DLL's thread and the game's render thread (g_lock) ------------------------------------------
SRWLOCK g_lock = SRWLOCK_INIT;
Settings g_set;
/** Bumped with every new g_set: the render thread copies it only then (review 2026-12-18: a heap copy per draw). */
volatile LONG g_setVersion = 0;
struct Picture {
  std::vector<uint8_t> px;
  UINT w = 0, h = 0;
  uint64_t version = 0;
  bool bgra = false;    // the pixels are B,G,R,A (the live feed) rather than R,G,B,A (a file)
  bool premul = false;  // colour already multiplied by alpha (the live feed: Chromium's frames)
};
Picture g_pic[kMaxSlots];  // a file's picture is slot 1's
// The skin's pictures (Settings::skin), colour multiplied by alpha; bumped g_skinVersion with every new set.
struct SkinPic {
  UINT w = 0, h = 0;
  std::vector<uint8_t> px;
};
std::vector<SkinPic> g_skins;
volatile LONG g_skinVersion = 0;
SkinSettings g_skinSet;  // skin.ini (g_lock); bumped g_skinSetVersion
volatile LONG g_skinSetVersion = 0;
volatile LONG g_liveWanted = 0;  // the settings say `image = live`: the pipe reader runs
/*
  Each slot's picture width that puts one texel on one screen pixel, as last measured on the render thread (0 = not
  yet). The worker writes them to edexo_hud.seen, and EDEXO draws that slot's page at that size (owner 2026-12-15: the
  picture was 970 px shown ~530 px wide, through mips: far softer than the Electron HUD).
*/
volatile LONG g_seenW[kMaxSlots] = {};
volatile LONG g_liveFrames = 0;  // frames read since the last summary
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

std::wstring Trim(const std::wstring& s) {
  size_t a = s.find_first_not_of(L" \t\r\n");
  size_t b = s.find_last_not_of(L" \t\r\n");
  return a == std::wstring::npos ? L"" : s.substr(a, b - a + 1);
}

const char kDefaultIni[] =
    "; EDEXO cockpit HUD (owner test only). Read again within a second when it changes; nothing to restart.\r\n"
    "; overlay: 1 draws the picture, 0 stops.\r\n"
    "; surface: which cockpit panel surface, by its shape at 4K: 2200x1800, 3072x660, 2048x1280 or 1024x1534.\r\n"
    "; rect: x y width height, as shares of that surface (0..1, from its top left).\r\n"
    "; image: a PNG beside this file, or live (EDEXO's own HUD, while EDEXO runs). The picture keeps its shape:\r\n"
    ";   rect height: the picture keeps its shape (from the width) and is cut at the height.\r\n"
    ";   A file named `dump` here saves every panel surface as a PNG (and the panels' geometry to the log).\r\n"
    "; brightness: the picture's colour times this (0..2); opacity: 0..1; shadow: a dark backing behind it, 0 (none)..1.\r\n"
    "; place: texture (into the panel's own picture) or panel (a panel of ours, placed through the nearest game panel:\r\n"
    ";   the rect may go past 0..1, e.g. x = -0.3 is left of the panel, in its plane).\r\n"
    "; colour (place = panel): auto (from the game's target), linear or screen.\r\n"
    "overlay = 1\r\n"
    "surface = 2200x1800\r\n"
    "rect = 0.03 0.38 0.24 0.24\r\n"
    "image = test.png\r\n";

// One slot's key (surface, rect, turn, pitch, roll, depth, brightness, opacity, shadow); false when it is not one.
bool SlotKey(SlotSet* t, const std::wstring& k, const std::wstring& v) {
  if (k == L"surface") {
    UINT w = 0, h = 0;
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
  } else {
    return false;
  }
  return true;
}

Settings ReadIni(const std::wstring& path) {
  Settings s;
  s.slot[0].present = true;
  FILE* f = nullptr;
  if (_wfopen_s(&f, path.c_str(), L"rt, ccs=UTF-8") != 0 || !f) return s;
  wchar_t line[512];
  while (fgetws(line, 512, f)) {
    std::wstring l = line;
    size_t c = l.find_first_of(L";#");
    if (c != std::wstring::npos) l = l.substr(0, c);
    size_t eq = l.find(L'=');
    if (eq == std::wstring::npos) continue;
    std::wstring k = Trim(l.substr(0, eq)), v = Trim(l.substr(eq + 1));
    int n = 0;
    wchar_t rest[32] = {};
    if (k.compare(0, 4, L"slot") == 0 && swscanf_s(k.c_str(), L"slot%d.%31s", &n, rest, 32) == 2 && n >= 2 &&
        n <= kMaxSlots) {
      SlotKey(&s.slot[n - 1], rest, v);
      continue;
    }
    if (SlotKey(&s.slot[0], k, v)) continue;
    if (k == L"overlay") s.on = v != L"0";
    else if (k == L"image" && !v.empty()) s.image = v;
    else if (k == L"place") s.panel = v == L"panel";
    else if (k == L"colour") s.colour = v == L"linear" ? 1 : v == L"screen" ? 2 : 0;
    else if (k == L"slotmode") s.slotMode = v == L"1";

    else if (k == L"edit") {
      int e = 0;
      if (swscanf_s(v.c_str(), L"%d", &e) == 1) s.edit = e < 0 ? 0 : e > kMaxSlots ? 0 : e;
    }
  }
  fclose(f);
  s.slot[0].present = true;
  // slot K is there while slot K-1 is (EDEXO writes them in a row)
  for (int k = 1; k < kMaxSlots; ++k)
    if (!s.slot[k - 1].present) s.slot[k].present = false;
  return s;
}

SkinSettings ReadSkinIni(const std::wstring& path) {
  SkinSettings s;
  FILE* f = nullptr;
  if (_wfopen_s(&f, path.c_str(), L"rt, ccs=UTF-8") != 0 || !f) return s;
  wchar_t line[512];
  auto num = [](const std::wstring& v, float lo, float hi, float def) {
    float x = def;
    if (swscanf_s(v.c_str(), L"%f", &x) != 1) return def;
    return x < lo ? lo : x > hi ? hi : x;
  };
  while (fgetws(line, 512, f)) {
    std::wstring l = line;
    size_t c = l.find_first_of(L";#");
    if (c != std::wstring::npos) l = l.substr(0, c);
    size_t eq = l.find(L'=');
    if (eq == std::wstring::npos) continue;
    std::wstring k = Trim(l.substr(0, eq)), v = Trim(l.substr(eq + 1));
    auto colour = [&](float out[4]) {
      float c[4] = {0, 0, 0, 0};
      const int n = swscanf_s(v.c_str(), L"%f %f %f %f", &c[0], &c[1], &c[2], &c[3]);
      if (n < 3) return;
      if (n == 3) c[3] = 255.0f;
      for (int i = 0; i < 4; ++i) out[i] = (c[i] < 0 ? 0 : c[i] > 255 ? 255 : c[i]) / 255.0f;
    };
    if (k == L"skin" || k == L"art")
      s.name = (v == L"none" || v == L"off" || v.find(L"..") != std::wstring::npos) ? L"" : v;
    else if (k == L"plate") colour(s.plate);
    else if (k == L"edge") colour(s.edge);
    else if (k == L"glow") colour(s.glow);
    else if (k == L"grid") colour(s.grid);
    else if (k == L"size") s.size = num(v, 1, 4, 2);
    else if (k == L"gain") s.gain = num(v, 1, 40, 6);
    else if (k == L"gridpx") s.gridPx = num(v, 4, 64, 16);
    else if (k.compare(0, 4, L"hide") == 0 && s.hides.size() < kMaxHides) {
      UINT w = 0, h = 0;
      wchar_t rest[64] = {};
      if (swscanf_s(v.c_str(), L"%ux%u %63[^\n]", &w, &h, rest, 64) >= 2 && w && h) {
        SkinSettings::Hide hd;
        hd.shape = static_cast<double>(w) / h;
        float r[4];
        if (swscanf_s(rest, L"%f %f %f %f", &r[0], &r[1], &r[2], &r[3]) == 4) {
          for (int i = 0; i < 4; ++i) hd.r[i] = r[i] < 0 ? 0 : r[i] > 1 ? 1 : r[i];
          s.hides.push_back(hd);
        } else if (Trim(rest) == L"all") {
          s.hides.push_back(hd);
        }
      }
    } else if (k == L"recolour") {
      float rc[3];
      if (swscanf_s(v.c_str(), L"%f %f %f", &rc[0], &rc[1], &rc[2]) == 3) {
        const float mx = rc[0] > rc[1] ? (rc[0] > rc[2] ? rc[0] : rc[2]) : (rc[1] > rc[2] ? rc[1] : rc[2]);
        s.recoloured = mx > 0;
        for (int i = 0; i < 3; ++i) s.recolour[i] = mx > 0 ? (rc[i] < 0 ? 0 : rc[i]) / mx : 1;  // brightest channel 1
      }
    } else if (k == L"tint") {
      float m[9];
      if (swscanf_s(v.c_str(), L"%f %f %f %f %f %f %f %f %f", &m[0], &m[1], &m[2], &m[3], &m[4], &m[5], &m[6], &m[7], &m[8]) == 9) {
        bool identity = true;
        for (int i = 0; i < 9; ++i) {
          s.tint[i] = m[i] < -4 ? -4 : m[i] > 4 ? 4 : m[i];
          if (std::fabs(s.tint[i] - (i % 4 == 0 ? 1.0f : 0.0f)) > 1e-4f) identity = false;
        }
        s.tinted = !identity;
      }
    }
    else if (k == L"mode") s.under = v != L"over";
    else if (k == L"brightness") s.brightness = num(v, 0, 2, 1);
    else if (k == L"opacity") s.opacity = num(v, 0, 1, 1);
    else if (k == L"shadow") s.shadow = num(v, 0, 1, 0);
    else if (k == L"shadowsize") s.shadowSize = num(v, 1, 8, 3);
  }
  fclose(f);
  return s;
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

bool WritePng(IWICImagingFactory* wic, const std::wstring& path, UINT w, UINT h, std::vector<uint8_t> rgba) {
  IWICStream* stream = nullptr;
  IWICBitmapEncoder* enc = nullptr;
  IWICBitmapFrameEncode* frame = nullptr;
  IPropertyBag2* props = nullptr;
  bool ok = false;
  WICPixelFormatGUID pf = GUID_WICPixelFormat32bppRGBA;
  if (SUCCEEDED(wic->CreateStream(&stream)) && SUCCEEDED(stream->InitializeFromFilename(path.c_str(), GENERIC_WRITE)) &&
      SUCCEEDED(wic->CreateEncoder(GUID_ContainerFormatPng, nullptr, &enc)) &&
      SUCCEEDED(enc->Initialize(stream, WICBitmapEncoderNoCache)) && SUCCEEDED(enc->CreateNewFrame(&frame, &props)) &&
      SUCCEEDED(frame->Initialize(props)) && SUCCEEDED(frame->SetSize(w, h)) && SUCCEEDED(frame->SetPixelFormat(&pf))) {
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

// The live feed (electron/hudCockpit.cjs): a 24-byte header ("EDXH", version 1, width, height, flags, byte count),
// then BGRA pixels. EDEXO is the pipe's server; this end connects while the settings say `live`, and drops the pictures
// when EDEXO goes away, so a stale HUD never stays in the cockpit. HUD slots: this end says "EDXC" + 2 first, and EDEXO
// then sends the other slots' frames too, as version 2 (the slot, 0-based, after the byte count). A pipe it cannot
// write to (an EDEXO that only sends) is read as before: slot 1 only.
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

void DropPicture() {
  AcquireSRWLockExclusive(&g_lock);
  for (Picture& pic : g_pic) {
    pic.px.clear();
    pic.w = pic.h = 0;
    ++pic.version;
  }
  ReleaseSRWLockExclusive(&g_lock);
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
      const UINT hello[2] = {kHelloMagic, 2};
      DWORD wrote = 0;
      slots = WriteFile(h, hello, sizeof(hello), &wrote, nullptr) && wrote == sizeof(hello);
    }
    Log("overlay: live HUD: connected to EDEXO%s", slots ? " (HUD slots)" : " (slot 1 only)");
    uint64_t frames = 0;
    bool firstOf[kMaxSlots] = {};
    std::vector<uint8_t> px;
    for (;;) {
      UINT hdr[6];
      if (!ReadAll(h, hdr, sizeof(hdr))) break;
      const UINT w = hdr[2], hh = hdr[3], flags = hdr[4], bytes = hdr[5];
      UINT slot = 0;
      if (hdr[0] == kFrameMagic && hdr[1] == 2 && !ReadAll(h, &slot, 4)) break;
      if (hdr[0] != kFrameMagic || (hdr[1] != 1 && hdr[1] != 2) || slot >= static_cast<UINT>(kMaxSlots) || !w || !hh ||
          w > 4096 || hh > 4096 || bytes != w * hh * 4) {
        Log("overlay: live HUD: a frame not understood (magic %08X version %u slot %u %ux%u %u bytes); disconnecting",
            hdr[0], hdr[1], slot, w, hh, bytes);
        break;
      }
      px.resize(bytes);
      if (!ReadAll(h, px.data(), bytes)) break;
      // Only while the settings still say `live`: a frame read after a switch to a file must not cover the file's
      // picture (the worker swaps under the same lock).
      AcquireSRWLockExclusive(&g_lock);
      const bool take = g_liveWanted != 0;
      if (take) {
        Picture& pic = g_pic[slot];
        pic.px.swap(px);
        pic.w = w;
        pic.h = hh;
        pic.bgra = (flags & kFlagBgra) != 0;
        pic.premul = (flags & kFlagPremul) != 0;
        ++pic.version;
      }
      ReleaseSRWLockExclusive(&g_lock);
      if (!take) break;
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
    Log("overlay: live HUD: disconnected after %llu frames", frames);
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
  if (GetFileAttributesW(ini.c_str()) == INVALID_FILE_ATTRIBUTES) {
    HANDLE h = CreateFileW(ini.c_str(), GENERIC_WRITE, 0, nullptr, CREATE_NEW, FILE_ATTRIBUTE_NORMAL, nullptr);
    if (h != INVALID_HANDLE_VALUE) {
      DWORD wrote = 0;
      WriteFile(h, kDefaultIni, sizeof(kDefaultIni) - 1, &wrote, nullptr);
      CloseHandle(h);
      Log("overlay: wrote the default settings %ls", ini.c_str());
    }
  }
  FILETIME iniTime{}, imgTime{};
  std::wstring imgPath;
  std::wstring skinName, skinSig;  // the skin loaded, and its files' names and times
  const std::wstring skinIni = dir + L"\\skin.ini";
  FILETIME skinIniTime{};
  LONG seenWritten[kMaxSlots] = {};
  ULONGLONG seenAt = 0;
  for (;;) {
    FILETIME t;
    // The measured widths (Measure) for EDEXO, when one moved by 4 % or more, once a second at most.
    {
      bool moved = false;
      LONG now[kMaxSlots];
      for (int k = 0; k < kMaxSlots; ++k) {
        now[k] = g_seenW[k];
        const LONG was = seenWritten[k];
        if (now[k] && (!was || labs(now[k] - was) * 25 >= was)) moved = true;
      }
      if (moved && GetTickCount64() - seenAt >= 1000) {
        std::string text = "; edexo_hud.dll: each HUD slot's picture width for a texel per screen pixel (EDEXO reads it)\r\n";
        for (int k = 0; k < kMaxSlots; ++k)
          if (now[k]) text += "slot" + std::to_string(k + 1) + " = " + std::to_string(now[k]) + "\r\n";
        const std::wstring tmp = dir + L"\\edexo_hud.seen.tmp", seen = dir + L"\\edexo_hud.seen";
        HANDLE h = CreateFileW(tmp.c_str(), GENERIC_WRITE, 0, nullptr, CREATE_ALWAYS, FILE_ATTRIBUTE_NORMAL, nullptr);
        if (h != INVALID_HANDLE_VALUE) {
          DWORD wrote = 0;
          const BOOL ok = WriteFile(h, text.data(), static_cast<DWORD>(text.size()), &wrote, nullptr);
          CloseHandle(h);
          if (ok && MoveFileExW(tmp.c_str(), seen.c_str(), MOVEFILE_REPLACE_EXISTING)) {
            for (int k = 0; k < kMaxSlots; ++k) seenWritten[k] = now[k];
          }
        }
        seenAt = GetTickCount64();
      }
    }
    if (FileTime(ini, &t) && CompareFileTime(&t, &iniTime) != 0) {
      iniTime = t;
      Settings s = ReadIni(ini);
      AcquireSRWLockExclusive(&g_lock);
      g_set = s;
      InterlockedIncrement(&g_setVersion);
      ReleaseSRWLockExclusive(&g_lock);
      imgTime = {};  // read the picture again too (its name may have changed)
      const bool live = _wcsicmp(s.image.c_str(), L"live") == 0;
      if (live != (g_liveWanted != 0)) {
        InterlockedExchange(&g_liveWanted, live ? 1 : 0);
        if (!live) DropPicture();  // the file's picture comes next round
      }
      imgPath = live ? L"" : dir + L"\\" + s.image;
      const SlotSet& one = s.slot[0];
      int count = 0;
      while (count < kMaxSlots && s.slot[count].present) ++count;
      Log("overlay: settings %s, surface %ux%u, rect %.3f %.3f %.3f %.3f, image %ls, brightness %.2f, opacity %.2f, "
          "shadow %.2f, place %s, colour %s, turn %.1f, slots %d (%s), edit %d",
          s.on ? "on" : "off", one.shapeW, one.shapeH, one.rect[0], one.rect[1], one.rect[2], one.rect[3],
          s.image.c_str(), one.brightness, one.opacity, one.shadow, s.panel ? "panel" : "texture",
          s.colour == 1 ? "linear" : s.colour == 2 ? "screen" : "auto", one.turn, count, s.slotMode ? "on" : "off",
          s.edit);
      for (int k = 1; k < count; ++k) {
        const SlotSet& o = s.slot[k];
        Log("overlay:   slot %d: surface %ux%u, rect %.3f %.3f %.3f %.3f, turn %.1f, pitch %.1f, roll %.1f, depth %.3f, "
            "brightness %.2f, opacity %.2f, shadow %.2f",
            k + 1, o.shapeW, o.shapeH, o.rect[0], o.rect[1], o.rect[2], o.rect[3], o.turn, o.pitch, o.roll, o.depth,
            o.brightness, o.opacity, o.shadow);
      }
    }
    if (!imgPath.empty() && FileTime(imgPath, &t) && CompareFileTime(&t, &imgTime) != 0) {
      std::vector<uint8_t> px;
      UINT w = 0, h = 0;
      if (Decode(wic, imgPath, &px, &w, &h)) {  // a picture half written is tried again on the next round
        imgTime = t;
        AcquireSRWLockExclusive(&g_lock);
        Picture& pic = g_pic[0];
        pic.px.swap(px);
        pic.w = w;
        pic.h = h;
        pic.bgra = false;
        pic.premul = false;
        ++pic.version;
        ReleaseSRWLockExclusive(&g_lock);
        Log("overlay: picture %ls, %ux%u", imgPath.c_str(), w, h);
      }
    }
    // The skin: its folder's PNGs named <W>x<H>..., read again when a file comes, goes or changes.
    {
      FILETIME st{};
      const bool there = FileTime(skinIni, &st);
      if (!there) st = {};
      if (CompareFileTime(&st, &skinIniTime) != 0) {
        skinIniTime = st;
        SkinSettings ss = there ? ReadSkinIni(skinIni) : SkinSettings{};
        AcquireSRWLockExclusive(&g_lock);
        g_skinSet = ss;
        InterlockedIncrement(&g_skinSetVersion);
        ReleaseSRWLockExclusive(&g_lock);
        Log("overlay: skin.ini: interior: %u hide areas, %s", static_cast<UINT>(ss.hides.size()),
            ss.recoloured ? "orange recoloured" : ss.tinted ? "tint matrix" : "colours as they are");
        Log("overlay: skin.ini: plates %s (plate a %.2f, edge a %.2f, glow a %.2f, grid a %.2f, size %.1f, gain %.1f), "
            "shadow %.2f (size %.1f), art %ls, mode %s",
            ss.plates() ? "on" : "off", ss.plate[3], ss.edge[3], ss.glow[3], ss.grid[3], ss.size, ss.gain, ss.shadow,
            ss.shadowSize, ss.name.empty() ? L"none" : ss.name.c_str(), ss.under ? "under" : "over");
      }
      AcquireSRWLockShared(&g_lock);
      const std::wstring want = g_skinSet.name;
      ReleaseSRWLockShared(&g_lock);
      std::wstring sig;
      std::vector<std::pair<std::wstring, std::pair<UINT, UINT>>> files;
      if (!want.empty() && want.find(L"..") == std::wstring::npos) {
        const std::wstring folder = dir + L"\\skins\\" + want;
        WIN32_FIND_DATAW fd;
        HANDLE fh = FindFirstFileW((folder + L"\\*.png").c_str(), &fd);
        if (fh != INVALID_HANDLE_VALUE) {
          do {
            UINT w = 0, h = 0;
            if (swscanf_s(fd.cFileName, L"%ux%u", &w, &h) != 2 || !w || !h) continue;
            files.push_back({folder + L"\\" + fd.cFileName, {w, h}});
            wchar_t stamp[48];
            swprintf_s(stamp, L"|%lu.%lu", fd.ftLastWriteTime.dwHighDateTime, fd.ftLastWriteTime.dwLowDateTime);
            sig += fd.cFileName;
            sig += stamp;
          } while (FindNextFileW(fh, &fd));
          FindClose(fh);
        }
      }
      if (want != skinName || sig != skinSig) {
        std::vector<SkinPic> pics;
        for (const auto& f : files) {
          SkinPic p;
          if (!Decode(wic, f.first, &p.px, &p.w, &p.h)) continue;
          for (size_t i = 0; i + 3 < p.px.size(); i += 4) {  // colour times alpha: drawn premultiplied
            const unsigned a = p.px[i + 3];
            p.px[i] = static_cast<uint8_t>((p.px[i] * a + 127) / 255);
            p.px[i + 1] = static_cast<uint8_t>((p.px[i + 1] * a + 127) / 255);
            p.px[i + 2] = static_cast<uint8_t>((p.px[i + 2] * a + 127) / 255);
          }
          Log("overlay: skin %ls: %ls (%ux%u)", want.c_str(), f.first.c_str(), p.w, p.h);
          pics.push_back(std::move(p));
        }
        AcquireSRWLockExclusive(&g_lock);
        g_skins.swap(pics);
        InterlockedIncrement(&g_skinVersion);
        ReleaseSRWLockExclusive(&g_lock);
        if (want.empty() && !skinName.empty()) Log("overlay: skin off");
        skinName = want;
        skinSig = sig;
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
    FrameLogCheckFile(dir);  // a `framelog` file asks for a frame log (framelog.h)
    TexFixCheckFile(dir);    // texture_fix.ini (texfix.h)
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
    Sleep(300);
  }
}

// ---- the game's render thread ---------------------------------------------------------------------------------------
ID3D11VertexShader* r_vs = nullptr;
ID3D11PixelShader* r_ps = nullptr;
ID3D11PixelShader* r_psShadow = nullptr;  // the skin's shadow under the game's own pixels
ID3D11PixelShader* r_psPlate = nullptr;   // the skin's live plates
ID3D11Buffer* r_plateCb = nullptr;        // their colours (PsPlate's cbuffer Plate, 80 bytes)
ID3D11PixelShader* r_psCards = nullptr;   // the interior: the game's cards blanked where hidden, the rest recoloured
ID3D11Buffer* r_cardsCb = nullptr;        // PsCards' cbuffer Cards (8 areas + the matrix + a count, 192 bytes)
ID3D11BlendState* r_blendReplace = nullptr;  // writes as it is (the interior pass replaces the copy's pixels)
ID3D11SamplerState* r_samp = nullptr;
ID3D11BlendState* r_blend = nullptr;        // straight alpha (a file's picture)
ID3D11BlendState* r_blendPremul = nullptr;  // premultiplied (the live feed)
ID3D11BlendState* r_blendNone = nullptr;    // writes no colour: the size measurement
ID3D11BlendState* r_blendUnder = nullptr;   // premultiplied, under what is there (the skin under the game's text)
struct SlotMeasure {
  ID3D11Query* q = nullptr;
  bool pending = false;
  ULONGLONG issued = 0;
  UINT samples = 1;  // the target's MSAA count: the query counts samples
  float aspect = 1.0f, turn = 0.0f, pitch = 0.0f;
};
SlotMeasure r_meas[kMaxSlots];
constexpr ULONGLONG kMeasureMs = 500;
ID3D11Buffer* r_look = nullptr;  // the pixel shader's Look and edge constants (32 bytes)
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
uint64_t r_draws = 0;
// The skin on the GPU (one texture per picture) and a copy of each surface it is drawn into.
struct SkinTex {
  UINT w = 0, h = 0;
  ID3D11Texture2D* tex = nullptr;
  ID3D11ShaderResourceView* srv = nullptr;
};
std::vector<SkinTex> r_skinTex;
LONG r_skinVersion = -1;
struct SkinComp {
  UINT w = 0, h = 0;
  DXGI_FORMAT fmt = DXGI_FORMAT_UNKNOWN, srvFmt = DXGI_FORMAT_UNKNOWN;
  ID3D11Texture2D* tex = nullptr;
  ID3D11RenderTargetView* rtv = nullptr;
  ID3D11ShaderResourceView* srv = nullptr;
  // The copy's smaller levels (the plates read the game's cover from them, made by GenerateMips before anything of
  // ours is drawn): `all` every level (to make them), `mask` level 1 down (read while level 0 is drawn into).
  ID3D11ShaderResourceView* all = nullptr;
  ID3D11ShaderResourceView* mask = nullptr;
  UINT levels = 1;
  // the surface it was last made from and when: the game draws a surface as several panels one after another in a
  // frame, and the copy made for the first serves the rest
  ID3D11Texture2D* from = nullptr;
  LARGE_INTEGER at{};
};
std::vector<SkinComp> r_skinComp;
uint64_t r_skinDraws = 0;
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
                  SUCCEEDED(dev->CreatePixelShader(kShadowPs, sizeof(kShadowPs), nullptr, &r_psShadow)) &&
                  SUCCEEDED(dev->CreatePixelShader(kPlatePs, sizeof(kPlatePs), nullptr, &r_psPlate)) &&
                  SUCCEEDED(dev->CreatePixelShader(kCardsPs, sizeof(kCardsPs), nullptr, &r_psCards)) &&
                  [&] {
                    D3D11_BUFFER_DESC cb{};
                    cb.ByteWidth = 192;
                    cb.Usage = D3D11_USAGE_DYNAMIC;
                    cb.BindFlags = D3D11_BIND_CONSTANT_BUFFER;
                    cb.CPUAccessFlags = D3D11_CPU_ACCESS_WRITE;
                    return SUCCEEDED(dev->CreateBuffer(&cb, nullptr, &r_cardsCb));
                  }() &&
                  [&] {
                    D3D11_BUFFER_DESC cb{};
                    cb.ByteWidth = 80;
                    cb.Usage = D3D11_USAGE_DYNAMIC;
                    cb.BindFlags = D3D11_BIND_CONSTANT_BUFFER;
                    cb.CPUAccessFlags = D3D11_CPU_ACCESS_WRITE;
                    return SUCCEEDED(dev->CreateBuffer(&cb, nullptr, &r_plateCb));
                  }() &&
                  SUCCEEDED(dev->CreateSamplerState(&sd, &r_samp)) && SUCCEEDED(dev->CreateBlendState(&bd, &r_blend)) &&
                  [&] {
                    rt.SrcBlend = D3D11_BLEND_ONE;
                    if (FAILED(dev->CreateBlendState(&bd, &r_blendPremul))) return false;
                    rt.RenderTargetWriteMask = 0;
                    const bool none = SUCCEEDED(dev->CreateBlendState(&bd, &r_blendNone));
                    rt.RenderTargetWriteMask = D3D11_COLOR_WRITE_ENABLE_ALL;
                    // under: ours * (1 - what is there's cover) + what is there
                    D3D11_BLEND_DESC ud = bd;
                    auto& u = ud.RenderTarget[0];
                    u.SrcBlend = u.SrcBlendAlpha = D3D11_BLEND_INV_DEST_ALPHA;
                    u.DestBlend = u.DestBlendAlpha = D3D11_BLEND_ONE;
                    D3D11_BLEND_DESC rd2{};
                    rd2.RenderTarget[0].BlendEnable = FALSE;
                    rd2.RenderTarget[0].RenderTargetWriteMask = D3D11_COLOR_WRITE_ENABLE_ALL;
                    return none && SUCCEEDED(dev->CreateBlendState(&ud, &r_blendUnder)) &&
                           SUCCEEDED(dev->CreateBlendState(&rd2, &r_blendReplace));
                  }() &&
                  SUCCEEDED(dev->CreateRasterizerState(&rd, &r_rs)) &&
                  [&] {
                    D3D11_BUFFER_DESC cb{};
                    cb.ByteWidth = 32;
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

// Slot k's picture on the GPU, brought up to date: written into the texture there is when its size and channel order
// are the same (a live frame), made again when not.
bool EnsureImage(ID3D11Device* dev, ID3D11DeviceContext* ctx, int k) {
  SlotTex& t = r_tex[k];
  AcquireSRWLockShared(&g_lock);
  const Picture& pic = g_pic[k];
  const uint64_t v = pic.version;
  if (v == t.version) {
    ReleaseSRWLockShared(&g_lock);
    return t.srv != nullptr;
  }
  t.version = v;
  if (!pic.w) {
    ReleaseSRWLockShared(&g_lock);
    DropTexture(k);
    return false;
  }
  const DXGI_FORMAT fmt = pic.bgra ? DXGI_FORMAT_B8G8R8A8_UNORM : DXGI_FORMAT_R8G8B8A8_UNORM;
  t.premul = pic.premul;
  bool ok = false;
  if (t.tex && t.mips && t.desc.Width == pic.w && t.desc.Height == pic.h && t.desc.Format == fmt) {
    ctx->UpdateSubresource(t.tex, 0, nullptr, pic.px.data(), pic.w * 4, 0);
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
    D3D11_TEXTURE2D_DESC td{};
    td.Width = pic.w;
    td.Height = pic.h;
    td.ArraySize = 1;
    td.Format = fmt;
    td.SampleDesc.Count = 1;
    // The mip chain: a default texture the GPU shrinks itself (GenerateMips), filled from each frame.
    UINT support = 0;
    if (SUCCEEDED(dev->CheckFormatSupport(fmt, &support)) && (support & D3D11_FORMAT_SUPPORT_MIP_AUTOGEN) &&
        (support & D3D11_FORMAT_SUPPORT_RENDER_TARGET)) {
      td.MipLevels = 0;  // every level down to 1x1
      td.Usage = D3D11_USAGE_DEFAULT;
      td.BindFlags = D3D11_BIND_SHADER_RESOURCE | D3D11_BIND_RENDER_TARGET;
      td.MiscFlags = D3D11_RESOURCE_MISC_GENERATE_MIPS;
      if (SUCCEEDED(dev->CreateTexture2D(&td, nullptr, &t.tex)) && SUCCEEDED(dev->CreateShaderResourceView(t.tex, nullptr, &t.srv))) {
        t.tex->GetDesc(&t.desc);
        t.mips = true;
        ctx->UpdateSubresource(t.tex, 0, nullptr, pic.px.data(), pic.w * 4, 0);
        ctx->GenerateMips(t.srv);
        ok = true;
        Log("overlay: slot %d's picture %ux%u, %u mip levels", k + 1, pic.w, pic.h, t.desc.MipLevels);
      } else {
        DropTexture(k);
      }
    }
    if (!ok) {
      td.MipLevels = 1;
      td.Usage = D3D11_USAGE_DYNAMIC;
      td.BindFlags = D3D11_BIND_SHADER_RESOURCE;
      td.CPUAccessFlags = D3D11_CPU_ACCESS_WRITE;
      td.MiscFlags = 0;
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
  }
  ReleaseSRWLockShared(&g_lock);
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

// The skin's pictures on the GPU, made again when the worker read a new set.
void EnsureSkins(ID3D11Device* dev) {
  if (r_skinVersion == g_skinVersion) return;
  for (SkinTex& t : r_skinTex) {
    if (t.srv) t.srv->Release();
    if (t.tex) t.tex->Release();
  }
  r_skinTex.clear();
  AcquireSRWLockShared(&g_lock);
  r_skinVersion = g_skinVersion;
  for (const SkinPic& p : g_skins) {
    D3D11_TEXTURE2D_DESC td{};
    td.Width = p.w;
    td.Height = p.h;
    td.MipLevels = td.ArraySize = 1;
    td.Format = DXGI_FORMAT_R8G8B8A8_UNORM;
    td.SampleDesc.Count = 1;
    td.Usage = D3D11_USAGE_IMMUTABLE;
    td.BindFlags = D3D11_BIND_SHADER_RESOURCE;
    D3D11_SUBRESOURCE_DATA init{p.px.data(), p.w * 4, 0};
    SkinTex t;
    t.w = p.w;
    t.h = p.h;
    if (SUCCEEDED(dev->CreateTexture2D(&td, &init, &t.tex)) && SUCCEEDED(dev->CreateShaderResourceView(t.tex, nullptr, &t.srv)))
      r_skinTex.push_back(t);
    else if (t.tex)
      t.tex->Release();
  }
  ReleaseSRWLockShared(&g_lock);
}

// The skin picture for a surface: its own size, else the nearest in size of the same shape; null when none fits.
const SkinTex* SkinFor(UINT w, UINT h) {
  const SkinTex* best = nullptr;
  double bestGap = 1e9;
  const double have = static_cast<double>(w) / h;
  for (const SkinTex& t : r_skinTex) {
    if (t.w == w && t.h == h) return &t;
    const double shape = static_cast<double>(t.w) / t.h;
    if (shape < have * 0.98 || shape > have * 1.02) continue;
    const double gap = std::fabs(static_cast<double>(t.w) - w);
    if (gap < bestGap) bestGap = gap, best = &t;
  }
  return best;
}

// A copy of this surface for the skin (one per size and format, kept).
SkinComp* EnsureSkinComp(ID3D11Device* dev, const D3D11_TEXTURE2D_DESC& d, DXGI_FORMAT srvFormat) {
  for (SkinComp& c : r_skinComp)
    if (c.w == d.Width && c.h == d.Height && c.fmt == d.Format && c.srvFmt == srvFormat) return &c;
  if (r_skinComp.size() >= 8) return nullptr;
  SkinComp c;
  c.w = d.Width;
  c.h = d.Height;
  c.fmt = d.Format;
  c.srvFmt = srvFormat;
  D3D11_TEXTURE2D_DESC cd{};
  cd.Width = d.Width;
  cd.Height = d.Height;
  cd.ArraySize = 1;
  cd.Format = d.Format;
  cd.SampleDesc.Count = 1;
  cd.Usage = D3D11_USAGE_DEFAULT;
  cd.BindFlags = D3D11_BIND_SHADER_RESOURCE | D3D11_BIND_RENDER_TARGET;
  const DXGI_FORMAT plain = RenderFormat(d.Format);
  UINT support = 0;
  const bool mips = SUCCEEDED(dev->CheckFormatSupport(plain, &support)) && (support & D3D11_FORMAT_SUPPORT_MIP_AUTOGEN);
  cd.MipLevels = mips ? 6 : 1;  // down to 1/32: the plates' widest reach
  cd.MiscFlags = mips ? D3D11_RESOURCE_MISC_GENERATE_MIPS : 0;
  D3D11_RENDER_TARGET_VIEW_DESC rv{};
  rv.Format = plain;
  rv.ViewDimension = D3D11_RTV_DIMENSION_TEXTURE2D;
  D3D11_SHADER_RESOURCE_VIEW_DESC sv{};
  sv.Format = srvFormat;
  sv.ViewDimension = D3D11_SRV_DIMENSION_TEXTURE2D;
  sv.Texture2D.MipLevels = 1;  // the panel sees level 0 only, as the game's own surface has
  auto drop = [&] {
    for (IUnknown* u : std::initializer_list<IUnknown*>{c.mask, c.all, c.srv, c.rtv, c.tex})
      if (u) u->Release();
    c.mask = c.all = c.srv = nullptr;
    c.rtv = nullptr;
    c.tex = nullptr;
  };
  bool ok = SUCCEEDED(dev->CreateTexture2D(&cd, nullptr, &c.tex)) && SUCCEEDED(dev->CreateRenderTargetView(c.tex, &rv, &c.rtv)) &&
            SUCCEEDED(dev->CreateShaderResourceView(c.tex, &sv, &c.srv));
  if (ok && mips) {
    D3D11_SHADER_RESOURCE_VIEW_DESC av{};
    av.Format = plain;
    av.ViewDimension = D3D11_SRV_DIMENSION_TEXTURE2D;
    av.Texture2D.MipLevels = cd.MipLevels;
    D3D11_SHADER_RESOURCE_VIEW_DESC mv = av;
    mv.Texture2D.MostDetailedMip = 1;
    mv.Texture2D.MipLevels = cd.MipLevels - 1;
    if (FAILED(dev->CreateShaderResourceView(c.tex, &av, &c.all)) || FAILED(dev->CreateShaderResourceView(c.tex, &mv, &c.mask))) {
      if (c.all) c.all->Release();
      if (c.mask) c.mask->Release();
      c.all = c.mask = nullptr;
    }
  }
  if (!ok) {
    drop();
    Log("overlay: no skin copy of surface %ux%u (format %u, view %u)", d.Width, d.Height, static_cast<UINT>(d.Format),
        static_cast<UINT>(srvFormat));
    return nullptr;
  }
  c.levels = c.mask ? cd.MipLevels : 1;
  Log("overlay: skin drawn into a copy of surface %ux%u (format %u, view %u, %s)", d.Width, d.Height,
      static_cast<UINT>(d.Format), static_cast<UINT>(srvFormat), c.mask ? "live plates possible" : "no levels: no plates");
  r_skinComp.push_back(c);
  return &r_skinComp.back();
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
  ID3D11Buffer* pscb[2] = {};  // slot 1: the skin plates' colours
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
  c->PSGetConstantBuffers(0, 2, s.pscb);
  c->RSGetViewports(&s.nVp, s.vp);
  c->RSGetScissorRects(&s.nSc, s.sc);
  c->RSGetState(&s.rs);
  c->OMGetRenderTargets(D3D11_SIMULTANEOUS_RENDER_TARGET_COUNT, s.rtv, &s.dsv);
  c->OMGetBlendState(&s.bs, s.factor, &s.mask);
  c->OMGetDepthStencilState(&s.dss, &s.ref);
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
  c->PSSetConstantBuffers(0, 2, s.pscb);
  c->DSSetShader(s.ds, nullptr, 0);
  c->HSSetShader(s.hs, nullptr, 0);
  c->GSSetShader(s.gs, nullptr, 0);
  c->PSSetShader(s.ps, nullptr, 0);
  c->VSSetShader(s.vs, nullptr, 0);
  c->IASetPrimitiveTopology(s.topo);
  c->IASetInputLayout(s.il);
  Rel(s.il);
  Rel(s.vs);
  Rel(s.ps);
  Rel(s.gs);
  Rel(s.hs);
  Rel(s.ds);
  for (auto*& v : s.srv) Rel(v);
  Rel(s.samp);
  for (auto*& v : s.pscb) Rel(v);
  Rel(s.rs);
  for (auto*& v : s.rtv) Rel(v);
  Rel(s.dsv);
  Rel(s.bs);
  Rel(s.dss);
}

// ---- B2: the picture as a panel of its own (`place = panel`) -------------------------------------------------------------
// Each panel draw of the configured surface is learned once (its quads: texture coordinate -> the panel's local space),
// the rect is mapped through the nearest quad's map (extended past its edges), and right after that panel's draw a quad
// of ours is drawn with the game's own placement data (panel.hlsl). docs/spec-hud-float-14122026.md §13.6-13.7.
struct PanelQuad {
  float u0 = 0, v0 = 0, u1 = 0, v1 = 0;  // its part of the surface
  float uo = 0, vo = 0;                  // the map: local = p0 + (u - uo) * du + (v - vo) * dv
  float p0[3] = {}, du[3] = {}, dv[3] = {};
};
struct PanelMesh {
  UINT start = 0;  // the draw's start index and base vertex: the mesh's place in the game's static buffers
  INT base = 0;
  bool rigid = true;
  // When the game last made this draw (GetTickCount64), and how often: `rate` = its draws in the last whole second
  // (`count` in the one running since `winStart`). A slot is placed only through a draw made in the last kMeshFreshMs
  // and made at least half as often as the surface's busiest draw (owner 2026-12-20: a slot stayed on a draw the game
  // makes only every few seconds and showed for one frame then; with freshness alone it jumped onto that draw for
  // 0.4 s each time it came, "the upper left custom pane still jumps around").
  ULONGLONG seen = 0, winStart = 0;
  UINT count = 0, rate = 0;
  std::vector<PanelQuad> quads;
};
// The panel draws learned, by their surface's size (slots may be placed through different game panels).
struct SurfaceMeshes {
  UINT w = 0, h = 0;
  std::vector<PanelMesh> meshes;
  int anchorLogged[kMaxSlots];
};
std::vector<SurfaceMeshes*>* r_surfaces = nullptr;
constexpr ULONGLONG kMeshFreshMs = 400;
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
  float brightness = 1.0f, opacity = 1.0f, shadow = 0.0f;
  float turn = 0.0f, pitch = 0.0f;  // degrees, for the size measurement
  int colour = 0;
  bool outline = false;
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

bool ReadBack(ID3D11Device* dev, ID3D11DeviceContext* ctx, ID3D11Buffer* b, UINT offset, UINT bytes,
              std::vector<uint8_t>* out) {
  out->clear();
  if (!b || !bytes) return false;
  D3D11_BUFFER_DESC d;
  b->GetDesc(&d);
  if (offset >= d.ByteWidth || offset + bytes > d.ByteWidth) return false;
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
  if (SUCCEEDED(ctx->Map(st, 0, D3D11_MAP_READ, 0, &m))) {  // waits: once per panel mesh
    out->assign(static_cast<const uint8_t*>(m.pData), static_cast<const uint8_t*>(m.pData) + bytes);
    ctx->Unmap(st, 0);
    ok = true;
  }
  st->Release();
  return ok;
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
  if (ok) ok = ReadBack(dev, ctx, ib, ioff + a.start * isz, a.count * isz, &idx);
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
               ReadBack(dev, ctx, vbs[1], offs[1] + (static_cast<UINT>(a.base) + lo) * 40, (hi - lo + 1) * 40, &vtx);
  // the panel's record: its instance word 0 (slot 0, at the draw's start instance), then t33 at that index
  if (ok && ReadBack(dev, ctx, vbs[0], offs[0] + a.startInstance * 8, 8, &inst)) {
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
        if (ReadBack(dev, ctx, rb, recIndex * 336, 336, &rec)) {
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

// Slot k's rect, through the nearest learned quad of this surface: its four corners, if this draw is that quad's.
// 3D rotate (owner 2026-12-15): about the picture's middle, roll in its own plane, then pitch about its level middle
// line, then the turn (yaw) about its upright one, out of the panel's plane; then depth along the plane's normal. The
// normal du x dv points away from the viewer (owner 2026-12-15: "further/closer are actually switched up"), so toward
// the viewer is its opposite. All zero: the corners as before (the turn alone gives what it always gave: + sends the
// right edge away).
bool PlanAnchor(const PanelMesh& here, SurfaceMeshes& sm, const SlotSet& s, int k, Pending* out) {
  const PanelQuad* best = nullptr;
  const PanelMesh* bestMesh = nullptr;
  int bestIndex = 0, i = 0;
  float bestDist = 1e9f;
  const float cu = s.rect[0] + s.rect[2] * 0.5f, cv = s.rect[1];
  const ULONGLONG now = GetTickCount64();
  UINT busiest = 0;
  for (const PanelMesh& m : sm.meshes)
    if (now - m.seen <= kMeshFreshMs && m.rate > busiest) busiest = m.rate;
  for (const PanelMesh& m : sm.meshes)
    for (const PanelQuad& q : m.quads) {
      if (now - m.seen > kMeshFreshMs || m.rate * 2 < busiest) {
        ++i;
        continue;
      }
      const float du = cu < q.u0 ? q.u0 - cu : cu > q.u1 ? cu - q.u1 : 0.0f;
      const float dv = cv < q.v0 ? q.v0 - cv : cv > q.v1 ? cv - q.v1 : 0.0f;
      const float d = du * du + dv * dv;
      if (d < bestDist) {
        bestDist = d;
        best = &q;
        bestMesh = &m;
        bestIndex = i;
      }
      ++i;
    }
  const SlotTex& tex = r_tex[k];
  if (!best || bestMesh != &here || !tex.w) return false;
  if (bestIndex != sm.anchorLogged[k]) {
    Log("overlay: slot %d placed on the panel quad u %.3f..%.3f v %.3f..%.3f (draw start %u)", k + 1, best->u0, best->u1,
        best->v0, best->v1, here.start);
    sm.anchorLogged[k] = bestIndex;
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
      if (InterlockedExchange(&g_seenW[p.slot], w) == 0) Log("overlay: slot %d measured %ld px wide on screen", p.slot + 1, w);
    }
  }
  const ULONGLONG now = GetTickCount64();
  if (now - m.issued < kMeasureMs || !tex.w || !tex.h || !rtv) return;
  if (!m.q) {
    ID3D11Device* dev = nullptr;
    c->GetDevice(&dev);
    D3D11_QUERY_DESC qd{D3D11_QUERY_OCCLUSION, 0};
    const bool ok = dev && SUCCEEDED(dev->CreateQuery(&qd, &m.q));
    if (dev) dev->Release();
    if (!ok) {
      m.issued = now + 3600000;  // no queries here: not tried again this hour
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
}

void DrawAnchored(ID3D11DeviceContext* c, const Pending& p) {
  const SlotTex& tex = r_tex[p.slot];
  if (!tex.srv) return;
  Saved s;
  Save(c, s);
  DXGI_FORMAT target = DXGI_FORMAT_UNKNOWN;
  if (s.rtv[0]) {
    D3D11_RENDER_TARGET_VIEW_DESC rd{};
    s.rtv[0]->GetDesc(&rd);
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
  if (SUCCEEDED(c->Map(r_look, 0, D3D11_MAP_WRITE_DISCARD, 0, &m))) {
    const float look[8] = {p.brightness, p.opacity, tex.premul ? 1.0f : 0.0f, linear ? 1.0f : 0.0f,
                           p.outline ? 1.0f : 0.0f, p.vcut, p.shadow, 0.0f};
    memcpy(m.pData, look, sizeof(look));
    c->Unmap(r_look, 0);
  }
  const UINT stride = 20, off = 0;
  c->IASetInputLayout(r_panelIl);
  c->IASetPrimitiveTopology(D3D11_PRIMITIVE_TOPOLOGY_TRIANGLESTRIP);
  c->IASetVertexBuffers(1, 1, &r_panelVb, &stride, &off);  // slot 0 stays the game's: this panel's instance
  c->VSSetShader(r_panelVs, nullptr, 0);                   // b0, b1, t33 stay the game's: its placement data
  c->GSSetShader(nullptr, nullptr, 0);
  c->HSSetShader(nullptr, nullptr, 0);
  c->DSSetShader(nullptr, nullptr, 0);
  c->PSSetShader(r_ps, nullptr, 0);
  c->PSSetShaderResources(0, 1, &tex.srv);
  c->PSSetSamplers(0, 1, &r_samp);
  c->PSSetConstantBuffers(0, 1, &r_look);
  c->RSSetState(r_rsPanel);
  c->OMSetBlendState(tex.premul ? r_blendPremul : r_blend, nullptr, 0xFFFFFFFF);
  c->OMSetRenderTargets(1, &s.rtv[0], s.dsv);  // the game's colour target and depth, the panel's own depth test
  c->DrawInstanced(4, 1, 0, p.instance);
  Measure(c, p, s.rtv[0]);
  c->IASetVertexBuffers(1, 1, &vb1, &stride1, &off1);
  if (vb1) vb1->Release();
  Restore(c, s);
}

void Draw(ID3D11DeviceContext* c, ID3D11RenderTargetView* rtv, const D3D11_TEXTURE2D_DESC& d, const float rect[4],
          float brightness, float opacity, float shadow) {
  Saved s;
  Save(c, s);
  const SlotTex& tex = r_tex[0];
  D3D11_MAPPED_SUBRESOURCE m{};
  if (SUCCEEDED(c->Map(r_look, 0, D3D11_MAP_WRITE_DISCARD, 0, &m))) {
    const float look[8] = {brightness, opacity, tex.premul ? 1.0f : 0.0f, 0.0f, 0.0f, 1.0f, shadow, 0.0f};
    memcpy(m.pData, look, sizeof(look));
    c->Unmap(r_look, 0);
  }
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
  c->IASetInputLayout(nullptr);
  c->IASetPrimitiveTopology(D3D11_PRIMITIVE_TOPOLOGY_TRIANGLESTRIP);
  c->VSSetShader(r_vs, nullptr, 0);
  c->PSSetShader(r_ps, nullptr, 0);
  c->GSSetShader(nullptr, nullptr, 0);
  c->HSSetShader(nullptr, nullptr, 0);
  c->DSSetShader(nullptr, nullptr, 0);
  c->OMSetRenderTargets(1, &rtv, nullptr);  // the surface leaves its PS slot here; Restore binds it again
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

// Into the surface's copy (it holds the game's pixels): first the shadow, under the game's own pixels, made from the
// game's surface (`game`); then the skin's picture, under all of that (mode under) or over it. Either may be absent.
// The interior pass: every pixel of the surface's copy written again from the game's surface (`game`): 0 inside this
// surface's hide areas, the game's pixel through the tint elsewhere. Returns false when nothing applies to this surface.
bool DrawCards(ID3D11DeviceContext* c, ID3D11RenderTargetView* rtv, const D3D11_TEXTURE2D_DESC& d, ID3D11ShaderResourceView* game,
               const SkinSettings& ss) {
  if (!game || !ss.cards()) return false;
  const double have = static_cast<double>(d.Width) / d.Height;
  float v[48] = {};
  int n = 0;
  for (const SkinSettings::Hide& h : ss.hides) {
    if (have < h.shape * 0.98 || have > h.shape * 1.02 || n >= kHidesPerSurface) continue;
    memcpy(v + n * 4, h.r, 16);
    ++n;
  }
  if (!n && !ss.tinted && !ss.recoloured) return false;
  if (ss.recoloured) {
    memcpy(v + 32, ss.recolour, 12);
  } else {
    for (int row = 0; row < 3; ++row)
      for (int col = 0; col < 3; ++col) v[32 + row * 4 + col] = ss.tint[row * 3 + col];
  }
  v[44] = static_cast<float>(n);
  v[45] = ss.recoloured ? 2.0f : ss.tinted ? 1.0f : 0.0f;
  D3D11_MAPPED_SUBRESOURCE m{};
  if (FAILED(c->Map(r_cardsCb, 0, D3D11_MAP_WRITE_DISCARD, 0, &m))) return false;
  memcpy(m.pData, v, sizeof(v));
  c->Unmap(r_cardsCb, 0);
  Saved s;
  Save(c, s);
  D3D11_VIEWPORT vp{0.0f, 0.0f, static_cast<float>(d.Width), static_cast<float>(d.Height), 0.0f, 1.0f};
  const D3D11_RECT all{0, 0, static_cast<LONG>(d.Width), static_cast<LONG>(d.Height)};
  c->IASetInputLayout(nullptr);
  c->IASetPrimitiveTopology(D3D11_PRIMITIVE_TOPOLOGY_TRIANGLESTRIP);
  c->VSSetShader(r_vs, nullptr, 0);
  c->GSSetShader(nullptr, nullptr, 0);
  c->HSSetShader(nullptr, nullptr, 0);
  c->DSSetShader(nullptr, nullptr, 0);
  c->OMSetRenderTargets(1, &rtv, nullptr);
  c->PSSetShader(r_psCards, nullptr, 0);
  c->PSSetShaderResources(1, 1, &game);
  c->PSSetConstantBuffers(1, 1, &r_cardsCb);
  c->RSSetViewports(1, &vp);
  c->RSSetScissorRects(1, &all);
  c->RSSetState(r_rs);
  c->OMSetBlendState(r_blendReplace, nullptr, 0xFFFFFFFF);
  c->OMSetDepthStencilState(r_ds, 0);
  c->Draw(4, 0);
  Restore(c, s);
  return true;
}

void DrawSkin(ID3D11DeviceContext* c, ID3D11RenderTargetView* rtv, const D3D11_TEXTURE2D_DESC& d, ID3D11ShaderResourceView* srv,
              ID3D11ShaderResourceView* game, ID3D11ShaderResourceView* mask, const SkinSettings& ss) {
  Saved s;
  Save(c, s);
  D3D11_VIEWPORT vp{0.0f, 0.0f, static_cast<float>(d.Width), static_cast<float>(d.Height), 0.0f, 1.0f};
  const D3D11_RECT all{0, 0, static_cast<LONG>(d.Width), static_cast<LONG>(d.Height)};
  c->IASetInputLayout(nullptr);
  c->IASetPrimitiveTopology(D3D11_PRIMITIVE_TOPOLOGY_TRIANGLESTRIP);
  c->VSSetShader(r_vs, nullptr, 0);
  c->GSSetShader(nullptr, nullptr, 0);
  c->HSSetShader(nullptr, nullptr, 0);
  c->DSSetShader(nullptr, nullptr, 0);
  c->OMSetRenderTargets(1, &rtv, nullptr);
  c->PSSetSamplers(0, 1, &r_samp);
  c->PSSetConstantBuffers(0, 1, &r_look);
  c->RSSetViewports(1, &vp);
  c->RSSetScissorRects(1, &all);
  c->RSSetState(r_rs);
  c->OMSetDepthStencilState(r_ds, 0);
  auto look = [&](const float v[8]) {
    D3D11_MAPPED_SUBRESOURCE m{};
    if (SUCCEEDED(c->Map(r_look, 0, D3D11_MAP_WRITE_DISCARD, 0, &m))) {
      memcpy(m.pData, v, sizeof(float) * 8);
      c->Unmap(r_look, 0);
    }
  };
  if (ss.shadow > 0.0f && game) {
    const float v[8] = {ss.shadow, ss.shadowSize, 0.0f, 0.0f, 1.0f / d.Width, 1.0f / d.Height, 0.0f, 0.0f};
    look(v);
    c->PSSetShader(r_psShadow, nullptr, 0);
    c->PSSetShaderResources(1, 1, &game);
    c->OMSetBlendState(r_blendUnder, nullptr, 0xFFFFFFFF);
    c->Draw(4, 0);
  }
  if (mask && ss.plates()) {
    // the plates, under the game's pixels and the shadow: colours premultiplied in the shader
    D3D11_MAPPED_SUBRESOURCE pm{};
    if (SUCCEEDED(c->Map(r_plateCb, 0, D3D11_MAP_WRITE_DISCARD, 0, &pm))) {
      float v[20];
      memcpy(v, ss.plate, 16);
      memcpy(v + 4, ss.edge, 16);
      memcpy(v + 8, ss.glow, 16);
      memcpy(v + 12, ss.grid, 16);
      // mask level 0 is the copy's level 1, so `size` 2 reads the copy's level 3 (8 px blocks)
      v[16] = ss.size;
      v[17] = ss.gain;
      v[18] = ss.gridPx;
      v[19] = static_cast<float>(d.Width);
      memcpy(pm.pData, v, sizeof(v));
      c->Unmap(r_plateCb, 0);
    }
    c->PSSetShader(r_psPlate, nullptr, 0);
    c->PSSetShaderResources(3, 1, &mask);
    c->PSSetConstantBuffers(1, 1, &r_plateCb);
    c->OMSetBlendState(r_blendUnder, nullptr, 0xFFFFFFFF);
    c->Draw(4, 0);
  }
  if (srv) {
    // premultiplied, not linear; no outline, cut at the bottom edge, no shadow of its own
    const float v[8] = {ss.brightness, ss.opacity, 1.0f, 0.0f, 0.0f, 1.0f, 0.0f, 0.0f};
    look(v);
    c->PSSetShader(r_ps, nullptr, 0);
    c->PSSetShaderResources(0, 1, &srv);
    c->OMSetBlendState(ss.under ? r_blendUnder : r_blendPremul, nullptr, 0xFFFFFFFF);
    c->Draw(4, 0);
  }
  Restore(c, s);
}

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
  static Settings r_set;
  static LONG r_setVersion = -1;
  if (r_setVersion != g_setVersion) {
    AcquireSRWLockShared(&g_lock);
    r_set = g_set;
    r_setVersion = g_setVersion;
    ReleaseSRWLockShared(&g_lock);
  }
  const Settings& s = r_set;
  const double have = static_cast<double>(d.Width) / d.Height;
  auto shapeOf = [&](const SlotSet& t) {
    const double want = static_cast<double>(t.shapeW) / t.shapeH;
    return have > want * 0.98 && have < want * 1.02;
  };
  bool swapped = false;
  r_pendCount = 0;
  // The skin first: this surface's copy with the skin drawn in, bound in its place for the game's draw.
  static SkinSettings r_skin;
  static LONG r_skinSetVersion = -1;
  if (r_skinSetVersion != g_skinSetVersion) {
    AcquireSRWLockShared(&g_lock);
    r_skin = g_skinSet;
    r_skinSetVersion = g_skinSetVersion;
    ReleaseSRWLockShared(&g_lock);
  }
  if (r_skin.any() && slot < D3D11_COMMONSHADER_INPUT_RESOURCE_SLOT_COUNT && Ensure(dev)) {
    EnsureSkins(dev);
    const SkinTex* sk = r_skin.name.empty() ? nullptr : SkinFor(d.Width, d.Height);
    if (sk || r_skin.shadow > 0.0f || r_skin.plates() || r_skin.cards()) {
      ID3D11ShaderResourceView* game = nullptr;
      ctx->PSGetShaderResources(slot, 1, &game);
      D3D11_SHADER_RESOURCE_VIEW_DESC gd{};
      if (game) game->GetDesc(&gd);
      SkinComp* cc = game && gd.ViewDimension == D3D11_SRV_DIMENSION_TEXTURE2D ? EnsureSkinComp(dev, d, gd.Format) : nullptr;
      if (cc) {
        static LARGE_INTEGER freq{};
        if (!freq.QuadPart) QueryPerformanceFrequency(&freq);
        LARGE_INTEGER now;
        QueryPerformanceCounter(&now);
        // made again unless made from this surface within the last 3 ms (the same frame's earlier panel draw)
        if (cc->from != surface || (now.QuadPart - cc->at.QuadPart) * 1000 > freq.QuadPart * 3) {
          ctx->CopySubresourceRegion(cc->tex, 0, 0, 0, 0, surface, 0, nullptr);
          DrawCards(ctx, cc->rtv, d, game, r_skin);  // the interior first: what is left is what the rest works from
          const bool plates = r_skin.plates() && cc->mask;
          if (plates) ctx->GenerateMips(cc->all);  // the game's cover, smaller, before anything of ours is in level 0
          DrawSkin(ctx, cc->rtv, d, sk ? sk->srv : nullptr, game, plates ? cc->mask : nullptr, r_skin);
          cc->from = surface;
          cc->at = now;
          ++r_skinDraws;
        }
        ctx->PSSetShaderResources(slot, 1, &cc->srv);
        r_gameSrv = game;  // put back after the game's draw (OverlayAfterPanelDraw)
        r_gameSlot = slot;
        game = nullptr;
        swapped = true;
      }
      if (game) game->Release();
    }
  }
  const SlotSet& one = s.slot[0];
  if (s.on && (s.panel || s.slotMode)) {
    // every slot placed through a panel of this surface's shape; the draw is learned once, for all of them
    PanelMesh* m = nullptr;
    SurfaceMeshes* sm = nullptr;
    for (int k = 0; k < kMaxSlots; ++k) {
      const SlotSet& t = s.slot[k];
      if (!t.present || (k > 0 && !s.slotMode) || !shapeOf(t)) continue;
      if (!Ensure(dev) || !EnsurePanel(dev)) break;
      if (!EnsureImage(dev, ctx, k)) continue;
      if (!sm) {
        sm = &MeshesFor(d.Width, d.Height);
        // full: the longest-unseen draw (over 5 s) makes room; pointers into the list are taken only after this
        if (sm->meshes.size() >= 16) {
          auto old = std::min_element(sm->meshes.begin(), sm->meshes.end(),
                                      [](const PanelMesh& x, const PanelMesh& y) { return x.seen < y.seen; });
          const bool known = std::any_of(sm->meshes.begin(), sm->meshes.end(),
                                         [&](const PanelMesh& q) { return q.start == a.start && q.base == a.base; });
          if (!known && GetTickCount64() - old->seen > 5000) {
            sm->meshes.erase(old);
            for (int& al : sm->anchorLogged) al = -1;
          }
        }
        m = sm->meshes.size() < 16 ? LearnMesh(dev, ctx, a, sm->meshes) : nullptr;
        if (!m)
          for (PanelMesh& q : sm->meshes)
            if (q.start == a.start && q.base == a.base) m = &q;
        if (m) {
          const ULONGLONG tick = GetTickCount64();
          m->seen = tick;
          if (tick - m->winStart >= 1000) {
            // a whole second since the window began (or a draw back after a gap: its rate is what it got then)
            m->rate = m->winStart ? m->count : 0;
            m->count = 0;
            m->winStart = tick;
          }
          ++m->count;
        }
      }
      Pending& p = r_pend[r_pendCount];
      if (m && PlanAnchor(*m, *sm, t, k, &p)) {
        p.slot = k;
        p.instance = a.startInstance;
        p.brightness = t.brightness;
        p.opacity = t.opacity;
        p.shadow = t.shadow;
        p.colour = s.colour;
        p.outline = s.edit == k + 1;
        ++r_pendCount;  // drawn after the game's draw of this panel (OverlayAfterPanelDraw)
        swapped = true;
      }
    }
  } else if (s.on && !s.panel && !r_gameSrv && slot < D3D11_COMMONSHADER_INPUT_RESOURCE_SLOT_COUNT && shapeOf(one) &&
             Ensure(dev) && EnsureImage(dev, ctx, 0)) {
    ID3D11ShaderResourceView* game = nullptr;
    ctx->PSGetShaderResources(slot, 1, &game);
    D3D11_SHADER_RESOURCE_VIEW_DESC gd{};
    if (game) game->GetDesc(&gd);
    if (game && gd.ViewDimension == D3D11_SRV_DIMENSION_TEXTURE2D && EnsureComposite(dev, d, gd.Format)) {
      ctx->CopySubresourceRegion(r_comp, 0, 0, 0, 0, surface, 0, nullptr);
      Draw(ctx, r_compRtv, d, one.rect, one.brightness, one.opacity, one.shadow);
      ctx->PSSetShaderResources(slot, 1, &r_compSrv);
      r_gameSrv = game;  // put back after the game's draw (OverlayAfterPanelDraw)
      r_gameSlot = slot;
      game = nullptr;
      swapped = true;
      ++r_draws;
    }
    if (game) game->Release();
  }
  g_overlayBusy = false;
  return swapped;
}

void OverlayAfterPanelDraw(ID3D11DeviceContext* ctx) {
  if (r_pendCount) {
    g_overlayBusy = true;
    for (int i = 0; i < r_pendCount; ++i) DrawAnchored(ctx, r_pend[i]);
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

void OverlayLogStats() {
  const LONG frames = InterlockedExchange(&g_liveFrames, 0);
  if (r_draws || frames) Log("  overlay: %llu panel draws with the picture, %ld live frames from EDEXO", r_draws, frames);
  if (r_skinDraws) Log("  overlay: %llu skin copies made", r_skinDraws);
  r_draws = 0;
  r_skinDraws = 0;
}

// edexo_hud.dll: the game's HUD in another colour while it runs (guicolour.h).
#ifndef NOMINMAX
#define NOMINMAX
#endif
#include <windows.h>
#include <d3d11.h>

#include <cmath>
#include <cstdint>
#include <cstdio>
#include <cstring>
#include <string>

#include "fileout.h"
#include "guicolour.h"
#include "log.h"
#include "readback.h"

volatile bool g_colourLive = false;

namespace {

constexpr UINT kFirst = 82, kRows = 8;  // the rows it is known by: 82 to 89, the matrix in 85 to 87
constexpr UINT kMatrixAt = 3;           // of those
constexpr UINT kMinBytes = (kFirst + kRows) * 16, kMaxBytes = 16384;
constexpr float kMost = 64;  // a colour's numbers are small; anything else there is no colour
// None found by then, with the game drawing all the while: this game keeps its matrix elsewhere.
constexpr ULONGLONG kLookMs = 60000;
constexpr LONG kLookWrites = 300000;
constexpr LONG kMaxFaults = 3;
constexpr ULONGLONG kStillMs = 10000;  // game_colour.seen is written anew that often: a sign of life

struct Matrix {
  float v[3][3] = {{1, 0, 0}, {0, 1, 0}, {0, 0, 1}};
  bool operator==(const Matrix& o) const { return memcmp(v, o.v, sizeof(v)) == 0; }
};

// ---- between the worker and the render thread --------------------------------------------------------------------------
SRWLOCK g_lock = SRWLOCK_INIT;
Matrix g_want;             // the worker's: the colour set
volatile LONG g_wanted = 0;  // counts its changes
Matrix g_game;             // the render thread's: the game's own, as last seen
volatile LONG g_seen = 0;  // counts those; 0: none found yet
volatile LONG g_writes = 0;  // buffers of the game's looked at since it is on
volatile LONG g_faults = 0;

// ---- the render thread --------------------------------------------------------------------------------------------------
struct Open {
  ID3D11Resource* res;
  void* data;
};
constexpr int kOpen = 8;
Open r_open[kOpen];  // such buffers the game is writing right now
int r_opened = 0;
Matrix r_want;
LONG r_wanted = -1;
Matrix r_game;
alignas(16) unsigned char r_copy[kMaxBytes];
/*
  What a resource is, is asked of the device; the game maps some thousand a frame, nearly all of them something else. Such
  a one is remembered for a while only: its address may be another's later.
*/
struct Other {
  ID3D11Resource* res;
  LONG at;
};
constexpr LONG kOtherFor = 20000;
Other r_others[1024];

// Its size when it can be the one; 0 otherwise.
UINT Shared(ID3D11Resource* res) {
  const LONG now = ++g_writes;
  const auto key = reinterpret_cast<uintptr_t>(res);
  Other& o = r_others[((key >> 4) ^ (key >> 14)) & 1023];
  if (o.res == res && now - o.at < kOtherFor && now >= o.at) return 0;
  D3D11_RESOURCE_DIMENSION kind = D3D11_RESOURCE_DIMENSION_UNKNOWN;
  res->GetType(&kind);
  if (kind == D3D11_RESOURCE_DIMENSION_BUFFER) {
    D3D11_BUFFER_DESC d;
    static_cast<ID3D11Buffer*>(res)->GetDesc(&d);
    if ((d.BindFlags & D3D11_BIND_CONSTANT_BUFFER) && d.ByteWidth >= kMinBytes && d.ByteWidth <= kMaxBytes) return d.ByteWidth;
  }
  o = {res, now};
  return 0;
}

// Whether these rows (from kFirst on) are the ones around the HUD's matrix, with a matrix in the middle.
bool Known(const float r[kRows][4]) {
  auto is = [&r](UINT row, float x, float y, float z, float w) {
    return r[row][0] == x && r[row][1] == y && r[row][2] == z && r[row][3] == w;
  };
  if (!is(0, 0, 0, 0, -1) || !is(6, 0, 0, 0, 1) || !is(7, 0, 0, 0, 0)) return false;
  for (UINT i = 0; i < 3; ++i) {
    const float* m = r[kMatrixAt + i];
    if (m[3] != 0) return false;
    for (UINT k = 0; k < 3; ++k)
      if (!(std::fabs(m[k]) <= kMost)) return false;  // not a number: false too
  }
  return true;
}

// The buffer's rows with EDEXO's matrix in them, when it is the one. `from` is read, `to` written: the game's memory for
// the graphics card is slow to read, so only these few rows of it are.
bool Colour(const void* from, void* to) {
  float r[kRows][4];
  memcpy(r, static_cast<const unsigned char*>(from) + kFirst * 16, sizeof(r));
  if (!Known(r)) return false;
  Matrix game;
  for (UINT i = 0; i < 3; ++i) memcpy(game.v[i], r[kMatrixAt + i], sizeof(game.v[i]));
  if (!g_seen || !(game == r_game)) {
    r_game = game;
    AcquireSRWLockExclusive(&g_lock);
    g_game = game;
    ReleaseSRWLockExclusive(&g_lock);
    InterlockedIncrement(&g_seen);
  }
  if (r_wanted != g_wanted) {
    AcquireSRWLockShared(&g_lock);
    r_wanted = g_wanted;
    r_want = g_want;
    ReleaseSRWLockShared(&g_lock);
  }
  if (game == r_want) return true;  // from the game's own file by now
  float rows[3][4] = {};
  for (UINT i = 0; i < 3; ++i) memcpy(rows[i], r_want.v[i], sizeof(r_want.v[i]));
  memcpy(static_cast<unsigned char*>(to) + (kFirst + kMatrixAt) * 16, rows, sizeof(rows));
  return true;
}

void Fault(const char* where) {
  const LONG n = InterlockedIncrement(&g_faults);
  Log("game HUD colour FAULT %s (%ld of %ld)", where, n, kMaxFaults);
  r_opened = 0;
  if (n >= kMaxFaults) g_colourLive = false;
}

// ---- the worker ---------------------------------------------------------------------------------------------------------
FILETIME w_file{};  // the settings file's time when it was read
bool w_on = false;
Matrix w_want;
ULONGLONG w_since = 0;  // on since

std::wstring IniPath(const std::wstring& dir) { return dir + L"\\game_colour.ini"; }

bool ReadMatrix(const std::wstring& text, Matrix* out) {
  Matrix m;
  const wchar_t* at = text.c_str();
  for (int i = 0; i < 9; ++i) {
    wchar_t* end = nullptr;
    const double v = wcstod(at, &end);
    if (end == at || !(std::fabs(v) <= kMost)) return false;
    m.v[i / 3][i % 3] = static_cast<float>(v);
    at = end;
  }
  *out = m;
  return true;
}

std::string Text(const Matrix& m) {
  std::string s;
  char one[32];
  for (const auto& row : m.v)
    for (float v : row) {
      snprintf(one, sizeof(one), "%s%.6g", s.empty() ? "" : " ", static_cast<double>(v));
      s += one;
    }
  return s;
}

// Whether the game was running already at that time.
bool RunningAt(const FILETIME& t) {
  FILETIME started{}, a, b, c;
  return GetProcessTimes(GetCurrentProcess(), &started, &a, &b, &c) && CompareFileTime(&started, &t) < 0;
}

// What EDEXO wants to know: whether the matrix was found, the game's own, and the one on the screen. From the first time
// it is on until the game ends.
void Tell(const std::wstring& dir) {
  static std::string told;
  static LONG logged = 0, lines = 0;
  static ULONGLONG at = 0;
  const LONG seen = g_seen;
  if (!seen && !w_on) return;
  std::string text = "; edexo_hud.dll: the game's own HUD colour in this session of the game (EDEXO reads it)\r\n";
  if (seen) {
    AcquireSRWLockShared(&g_lock);
    const Matrix game = g_game;
    ReleaseSRWLockShared(&g_lock);
    text += "found = 1\r\ngame = " + Text(game) + "\r\nshown = " + Text(g_colourLive ? w_want : game) + "\r\n";
    if (seen != logged && lines < 20) {
      ++lines;
      Log("game HUD colour: found in the game's constants; its own: %s", Text(game).c_str());
    }
    logged = seen;
  } else {
    if (GetTickCount64() - w_since < kLookMs || g_writes < kLookWrites) return;
    text += "found = 0\r\n";
  }
  const ULONGLONG time = GetTickCount64();
  if (text == told && time - at < kStillMs) return;
  const std::wstring tmp = dir + L"\\game_colour.seen.tmp", to = dir + L"\\game_colour.seen";
  if (!WriteBytes(tmp, text.data(), text.size()) || !MoveFileExW(tmp.c_str(), to.c_str(), MOVEFILE_REPLACE_EXISTING)) return;
  at = time;
  if (text == told) return;
  if (!seen) Log("game HUD colour: not found in this game's constants: EDEXO sets it in the game's settings file instead");
  told = text;
}

}  // namespace

bool ColourFileMoved(const std::wstring& dir) {
  WIN32_FILE_ATTRIBUTE_DATA a;
  const bool there = GetFileAttributesExW(IniPath(dir).c_str(), GetFileExInfoStandard, &a) != FALSE;
  const FILETIME now = there ? a.ftLastWriteTime : FILETIME{};
  return CompareFileTime(&now, &w_file) != 0;
}

bool ColourCheckFile(const std::wstring& dir) {
  bool changed = false;
  WIN32_FILE_ATTRIBUTE_DATA a;
  const std::wstring path = IniPath(dir);
  const bool there = GetFileAttributesExW(path.c_str(), GetFileExInfoStandard, &a) != FALSE;
  const FILETIME now = there ? a.ftLastWriteTime : FILETIME{};
  if (CompareFileTime(&now, &w_file) != 0) {
    bool on = false, good = false;
    Matrix m;
    const bool read = !there || ReadIniFile(path, [&](const std::wstring& k, const std::wstring& v) {
      if (k == L"colour") on = v == L"1" || (v == L"back" && RunningAt(now));
      if (k == L"matrix") good = ReadMatrix(v, &m);
    });
    if (read) {  // else held by whoever writes it: next time
      w_file = now;
      changed = true;
      if (on && !good) Log("game HUD colour: game_colour.ini has no matrix of nine numbers: left off");
      on = on && good;
      if (on && !(m == w_want && w_on)) {
        w_want = m;
        AcquireSRWLockExclusive(&g_lock);
        g_want = m;
        ReleaseSRWLockExclusive(&g_lock);
        InterlockedIncrement(&g_wanted);
      }
      if (on != w_on) {
        Log("game HUD colour: %s", on ? ("on, " + Text(m)).c_str() : "off, the game's own");
        w_since = GetTickCount64();
        InterlockedExchange(&g_writes, 0);
        w_on = on;
      }
      if (g_faults < kMaxFaults) g_colourLive = on;
    }
  }
  Tell(dir);
  return changed;
}

void ColourMapped(ID3D11Resource* res, void* data) {
  __try {
    if (!data || !Shared(res)) return;
    int at = 0;
    while (at < r_opened && r_open[at].res != res) ++at;  // there already: one whose end never came, its memory is gone
    if (at == kOpen) return;
    r_open[at] = {res, data};
    if (at == r_opened) ++r_opened;
  } __except (EXCEPTION_EXECUTE_HANDLER) {
    Fault("at a map");
  }
}

void ColourUnmapping(ID3D11Resource* res) {
  for (int i = 0; i < r_opened; ++i) {
    if (r_open[i].res != res) continue;
    void* data = r_open[i].data;
    r_open[i] = r_open[--r_opened];
    __try {
      Colour(data, data);
    } __except (EXCEPTION_EXECUTE_HANDLER) {
      Fault("at an unmap");
    }
    return;
  }
}

const void* ColourUpdate(ID3D11Resource* res, const void* data) {
  __try {
    const UINT bytes = Shared(res);
    if (!bytes) return data;
    float r[kRows][4];
    memcpy(r, static_cast<const unsigned char*>(data) + kFirst * 16, sizeof(r));
    if (!Known(r)) return data;
    memcpy(r_copy, data, bytes);
    return Colour(r_copy, r_copy) ? r_copy : data;
  } __except (EXCEPTION_EXECUTE_HANDLER) {
    Fault("at an update");
    return data;
  }
}

void ColourForgetDevice() {
  r_opened = 0;
  memset(r_others, 0, sizeof(r_others));
}

void ColourLogStats(bool log) {
  if (log && w_on) Log("  game HUD colour: on%s", g_seen ? "" : ", not found in the game's constants yet");
}

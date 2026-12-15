// edexo_hud.dll's log (see log.h).
#include <windows.h>
#include <cstdarg>
#include <cstdio>

#include "log.h"

namespace {
CRITICAL_SECTION g_lock;
HANDLE g_file = INVALID_HANDLE_VALUE;
ULONGLONG g_start = 0;
bool g_ready = false;
wchar_t g_dir[MAX_PATH] = L"";

bool Dir(const wchar_t* path) {
  return CreateDirectoryW(path, nullptr) || GetLastError() == ERROR_ALREADY_EXISTS;
}
}  // namespace

void LogOpen() {
  if (g_ready) return;
  InitializeCriticalSection(&g_lock);
  g_start = GetTickCount64();
  g_ready = true;
  wchar_t dir[MAX_PATH];
  // The build's test harness logs elsewhere (EDEXO_HUD_LOG_DIR), never into the commander's EDEXO folder.
  DWORD n = GetEnvironmentVariableW(L"EDEXO_HUD_LOG_DIR", dir, MAX_PATH);
  if (n == 0 || n >= MAX_PATH - 32) {
    wchar_t base[MAX_PATH];
    n = GetEnvironmentVariableW(L"LOCALAPPDATA", base, MAX_PATH);
    if (n == 0 || n >= MAX_PATH - 64) return;
    swprintf_s(dir, L"%s\\ED Exo Compare", base);
    if (!Dir(dir)) return;
    swprintf_s(dir, L"%s\\ED Exo Compare\\hud-dll", base);
  }
  if (!Dir(dir)) return;
  lstrcpynW(g_dir, dir, MAX_PATH);
  wchar_t path[MAX_PATH], prev[MAX_PATH];
  swprintf_s(path, L"%s\\edexo_hud.log", dir);
  swprintf_s(prev, L"%s\\edexo_hud.prev.log", dir);
  MoveFileExW(path, prev, MOVEFILE_REPLACE_EXISTING);
  g_file = CreateFileW(path, GENERIC_WRITE, FILE_SHARE_READ | FILE_SHARE_DELETE, nullptr, CREATE_ALWAYS,
                       FILE_ATTRIBUTE_NORMAL, nullptr);
}

const wchar_t* LogDir() { return g_dir; }

void LogClose() {
  if (!g_ready) return;
  EnterCriticalSection(&g_lock);
  if (g_file != INVALID_HANDLE_VALUE) {
    CloseHandle(g_file);
    g_file = INVALID_HANDLE_VALUE;
  }
  LeaveCriticalSection(&g_lock);
}

void Log(const char* fmt, ...) {
  if (!g_ready) return;
  char line[2048];
  const ULONGLONG ms = GetTickCount64() - g_start;
  int head = _snprintf_s(line, _TRUNCATE, "%7llu.%03llu ", ms / 1000, ms % 1000);
  if (head < 0) head = 0;
  va_list ap;
  va_start(ap, fmt);
  int body = _vsnprintf_s(line + head, sizeof(line) - head - 2, _TRUNCATE, fmt, ap);
  va_end(ap);
  int len = head + (body < 0 ? static_cast<int>(strlen(line + head)) : body);
  line[len++] = '\r';
  line[len++] = '\n';
  EnterCriticalSection(&g_lock);
  if (g_file != INVALID_HANDLE_VALUE) {
    DWORD wrote = 0;
    WriteFile(g_file, line, static_cast<DWORD>(len), &wrote, nullptr);
  }
  LeaveCriticalSection(&g_lock);
}

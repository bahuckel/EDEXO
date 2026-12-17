// edexo_hud.dll's log (HUD float, owner test only; docs/spec-hud-float-14122026.md §13).
// One file per game session: %LOCALAPPDATA%\ED Exo Compare\hud-dll\edexo_hud.log, the last session's kept as .prev.log
// (EDEXO_HUD_LOG_DIR overrides the folder, for the build's test harness).
#pragma once

void LogOpen();
// The folder the log is in (also the settings file's and the dumps'); empty if it could not be made.
const wchar_t* LogDir();
void LogClose();
// printf-style, one line, prefixed with the time since the DLL loaded. Safe from any thread.
void Log(const char* fmt, ...);

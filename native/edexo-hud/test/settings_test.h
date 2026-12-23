// The settings file while EDEXO moves something: followed as fast as a held slider or joystick writes it, and never
// taken for empty while somebody else has it open. Included by selftest.cpp inside its namespace.
#pragma once

std::string MovedIni(int x) {
  char ini[160];
  snprintf(ini, sizeof(ini), "overlay = 1\r\nsurface = 2200x1800\r\nrect = 0.%02d 0.25 0.5 0.5\r\nimage = test.bmp\r\n", x);
  return ini;
}

void SettingsTest(const std::wstring& dir) {
  const std::wstring ini = dir + L"\\edexo_hud.ini", tmp = ini + L".tmp";
  // as EDEXO writes it: a file beside it, renamed over it, 20 times a second
  for (int x = 11; x <= 30; ++x) {
    const std::string text = MovedIni(x);
    WriteFileBytes(tmp, text.data(), static_cast<DWORD>(text.size()));
    for (int i = 0; i < 20 && !MoveFileExW(tmp.c_str(), ini.c_str(), MOVEFILE_REPLACE_EXISTING); ++i) Sleep(2);
    Sleep(50);
  }
  Sleep(1500);
  // changed, and held alone for a while: what was read before stays, and it is read once it is free
  HANDLE h = INVALID_HANDLE_VALUE;
  for (int i = 0; i < 20 && h == INVALID_HANDLE_VALUE; ++i, Sleep(5))
    h = CreateFileW(ini.c_str(), GENERIC_WRITE, 0, nullptr, CREATE_ALWAYS, FILE_ATTRIBUTE_NORMAL, nullptr);
  Check(h != INVALID_HANDLE_VALUE, "settings: the file held alone by the test");
  if (h == INVALID_HANDLE_VALUE) return;
  const std::string text = MovedIni(77);
  DWORD wrote = 0;
  WriteFile(h, text.data(), static_cast<DWORD>(text.size()), &wrote, nullptr);
  FlushFileBuffers(h);
  Sleep(700);
  CloseHandle(h);
  Sleep(900);
}

void SettingsLogTest(const std::string& log) {
  int taken = 0;
  const std::string said = " changes in a row";
  for (size_t i = log.find(said); i != std::string::npos; i = log.find(said, i + 1))
    taken += std::stoi(log.substr(log.rfind(' ', i - 1) + 1));
  Check(taken >= 12, "log: settings moved 20 times in a second are followed (three a second before 1.4.9)");
  const size_t ended = log.find("rect 0.300 0.250 0.500 0.500");
  Check(ended != std::string::npos, "log: and how they ended is told");
  // from there on: the defaults' own rect would be an empty file's (another test's settings before it have it too)
  Check(ended != std::string::npos && log.find("rect 0.770 0.250 0.500 0.500", ended) != std::string::npos &&
            log.find("rect 0.030 0.380", ended) == std::string::npos,
        "log: a settings file somebody holds is read once it is free, never taken for an empty one");
}

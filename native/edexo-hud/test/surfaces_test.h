// Two surfaces of the same shape (overlay.cpp OnAnother), included by selftest.cpp inside its namespace, before
// PanelModeTest, which calls it with its packed panel. A panel the game opens over the cockpit can have a surface as wide
// for its height as the cockpit panel's a slot is placed through: the slot was drawn on both until EDEXO had it hidden.
#pragma once

void TwoSurfacesTest(PackedPanel& rig, const std::wstring& dir) {
  ID3D11Device* const dev = rig.dev;
  ID3D11DeviceContext* const ctx = rig.ctx;
  ID3D11ShaderResourceView* const opened = Texture(dev, 1100, 900, true);  // the shape of 2200x1800
  ID3D11ShaderResourceView* const comms = Texture(dev, 1024, 1534, true);
  Check(opened && comms, "surfaces: the test's own");
  if (!opened || !comms) return;

  // The cockpit's panel at y 96..160, the other one half a panel higher, y 64..128. The slot beside the right edge, u 1.2..1.6
  // (x 211..237), v 0.25..0.65: y 112..138 on the cockpit's, 80..106 on the other.
  enum Drawn { kCockpit, kOther, kBoth, kOtherFirst };
  ID3D11ShaderResourceView* other = opened;
  bool onCockpit = false, onOther = false;
  auto frame = [&](Drawn d) {
    rig.Bind();
    auto cockpits = [&] {
      ctx->PSSetShaderResources(2, 1, &rig.panel);
      ctx->DrawIndexedInstanced(6, 1, 0, 3, 2);
    };
    auto others = [&] {
      ctx->PSSetShaderResources(2, 1, &other);
      ctx->DrawIndexedInstanced(6, 1, 0, 3, 3);
    };
    if (d == kOtherFirst) others();
    if (d != kOther) cockpits();
    if (d == kOther || d == kBoth) others();
    ctx->Flush();
    onCockpit = Near(Pixel(dev, ctx, rig.rt, 224, 124), 0xFF0000FF);
    onOther = Near(Pixel(dev, ctx, rig.rt, 224, 92), 0xFF0000FF);
  };
  auto until = [&](Drawn d, const bool& there) {  // how long it took, or -1
    const ULONGLONG from = GetTickCount64();
    do {
      frame(d);
      if (there) return static_cast<int>(GetTickCount64() - from);
      Sleep(4);
    } while (GetTickCount64() - from < kWaitMs);
    return -1;
  };
  int frames = 0, twice = 0, moved = 0;
  auto watch = [&](Drawn d, ULONGLONG ms) {
    for (const ULONGLONG from = GetTickCount64(); GetTickCount64() - from < ms; Sleep(4)) {
      frame(d);
      ++frames;
      if (onCockpit && onOther) ++twice;
      if (!onCockpit) ++moved;
    }
  };
  auto write = [&](const char* surface) {
    const std::string text = std::string("overlay = 1\r\nplace = panel\r\nrect = 1.2 0.25 0.4 0.4\r\nimage = test.bmp\r\nsurface = ") + surface + "\r\n";
    WriteFileBytes(dir + L"\\edexo_hud.ini", text.data(), static_cast<DWORD>(text.size()));
  };

  write("2200x1800");
  Check(until(kCockpit, onCockpit) >= 0, "surfaces: the slot is on the cockpit's panel");
  watch(kBoth, 1200);
  watch(kOtherFirst, 1200);
  std::printf("surfaces: a panel opened: %d frames, %d with the slot on both, %d without it on its own\n", frames, twice, moved);
  Check(frames > 100 && !twice, "surfaces: not drawn on a panel the game opens as well");
  Check(!moved, "surfaces: on its own in every frame meanwhile");

  frames = twice = moved = 0;
  for (const DWORD away : {600u, 1500u}) {  // a map, and back to the cockpit with the panel still open
    Sleep(away);
    watch(kOtherFirst, 500);
  }
  std::printf("surfaces: after a map: %d frames, %d on both, %d without it on its own\n", frames, twice, moved);
  Check(frames > 40 && !twice && !moved, "surfaces: nor after a pause, the opened panel drawn first");

  const int there = until(kOther, onOther);
  const int back = until(kCockpit, onCockpit);
  std::printf("surfaces: its own no longer drawn: on the other after %d ms, back after %d ms\n", there, back);
  Check(there >= 0 && there < 1000 && back >= 0 && back < 1000, "surfaces: goes to the other when its own is gone, and back");

  other = comms;
  write("1024x1534");
  Check(until(kBoth, onOther) >= 0 && !onCockpit, "surfaces: a new setting moves it, though its old panel is still drawn");

  // A scanner's slots, on Comms: in the scanner that is there without the cockpit's upright panels (SeeCockpit).
  auto shown = [&](Drawn d, ULONGLONG ms) {  // in how many of a hundred frames of this time something of it is seen
    int seen = 0, all = 0;
    for (const ULONGLONG from = GetTickCount64(); GetTickCount64() - from < ms; Sleep(4)) {
      frame(d);
      ++all;
      if (!Near(Pixel(dev, ctx, rig.rt, 224, 92), 0xFF000000)) ++seen;
    }
    return seen * 100 / all;
  };
  write("1024x1534\r\nscanner = 1");
  shown(kBoth, 1200);
  Check(shown(kBoth, 300) == 100, "scanner: with the cockpit's panels there all along its HUD stays: it may be like that in one");
  Sleep(700);
  Check(shown(kOtherFirst, 600) == 100, "scanner: and after a pause, whichever is drawn first");
  const int inIt = until(kOther, onOther);
  Check(shown(kOther, 700) == 100 && onOther, "scanner: its HUD shows in it");
  const int going = shown(kBoth, 500), after = shown(kBoth, 1000);
  std::printf("scanner: there after %d ms; left: seen in %d %% of half a second, then in %d %%\n", inIt, going, after);
  Check(going > 5 && going < 80 && !after, "scanner: its HUD goes when the cockpit is back, and stays away");
  const int again = until(kOther, onOther);
  std::printf("scanner: back in it after %d ms\n", again);
  Check(again >= 400 && again < 1500, "scanner: and is there again in the next one");
  shown(kBoth, 500);
  write("1024x1534");  // EDEXO has the ship's in place
  Check(until(kBoth, onOther) >= 0, "scanner: the ship's HUD is back in the cockpit");
  for (ID3D11ShaderResourceView* s : {opened, comms}) s->Release();
}

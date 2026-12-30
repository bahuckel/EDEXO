/**
 * Which keys Elite's own key binds use (shared/gameKeys.ts, server/gameKeys.ts): the presets in use from the newest file
 * each, or from the game folder, and every combination spelled as EDEXO's key binds spell theirs.
 */
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { decidedBy, gameActionName, gameKeysOf, keyCombination } from "@shared/gameKeys";
import { readGameKeys } from "../src/server/gameKeys";

const none = '<Secondary Device="{NoDevice}" Key="" />';
const bind = (action: string, key: string, held: string[] = [], slot = "Primary") =>
  held.length
    ? `\t<${action}>\r\n\t\t<${slot} Device="Keyboard" Key="${key}">\r\n${held.map((h) => `\t\t\t<Modifier Device="Keyboard" Key="${h}" />\r\n`).join("")}\t\t</${slot}>\r\n\t\t${none}\r\n\t</${action}>\r\n`
    : `\t<${action}>\r\n\t\t<${slot} Device="Keyboard" Key="${key}" />\r\n\t\t${none}\r\n\t</${action}>\r\n`;
const file = (...binds: string[]) => `<?xml version="1.0" encoding="UTF-8" ?>\r\n<Root PresetName="Custom" MajorVersion="4" MinorVersion="2">\r\n\t<MouseGUI Value="1" />\r\n${binds.join("")}</Root>\r\n`;

describe("a combination has one spelling", () => {
  it.each([
    ["Shift+Control+F1", "Control+Shift+F1"],
    ["CommandOrControl+Alt+H", "Control+Alt+H"],
    ["k", "K"],
    ["Enter", "Return"],
    ["", ""],
  ])("%s", (from, to) => expect(keyCombination(from)).toBe(to));
});

describe("the game's file", () => {
  it("gives every key with what is on it, held keys too, and nothing of a joystick or of the mouse", () => {
    const keys = gameKeysOf(
      file(
        bind("ShowPGScoreSummaryInput", "Key_F1"),
        bind("PhotoCameraToggle", "Key_Space", ["Key_LeftAlt", "Key_RightControl"]),
        bind("LandingGearToggle", "Key_Numpad_0", [], "Secondary"),
        bind("CycleFireGroupNext", "Key_F1"),
        bind("Held", "Key_F5", ["Key_CapsLock"]), // no modifier of EDEXO's
        bind("Own", "Key_LeftShift"),
        `<PitchAxisRaw><Binding Device="GamePad" Key="Joy_1" /></PitchAxisRaw>`,
        `<Mixed><Primary Device="Keyboard" Key="Key_F6"><Modifier Device="GamePad" Key="Joy_2" /></Primary></Mixed>`,
      ),
    );
    expect(Object.fromEntries(keys)).toEqual({
      F1: ["ShowPGScoreSummaryInput", "CycleFireGroupNext"],
      "Control+Alt+Space": ["PhotoCameraToggle"],
      num0: ["LandingGearToggle"],
    });
  });

  it("reads each of the game's names for the keys EDEXO can bind", () => {
    const names = ["Key_UpArrow", "Key_BackSlash", "Key_backslash", "Key_LeftBracket", "Key_Apostrophe", "Key_Grave", "Key_Enter", "Key_Equals", "Key_Numpad_Add", "Key_9", "Key_F12", "Key_Z"];
    const read = names.map((n) => [...gameKeysOf(file(bind("A", n))).keys()][0]);
    expect(read).toEqual(["Up", "\\", "\\", "[", "'", "`", "Return", "=", "numadd", "9", "F12", "Z"]);
  });

  it("calls an action by words", () => {
    expect(gameActionName("ShowPGScoreSummaryInput")).toBe("CQC score");
    expect(gameActionName("LandingGearToggle")).toBe("Landing gear toggle");
    expect(gameActionName("HumanoidThrowGrenadeButton")).toBe("Throw grenade (on foot)");
    expect(gameActionName("ToggleBuggyTurretButton")).toBe("Toggle turret (SRV)");
    expect(gameActionName("UI_Up")).toBe("UI up");
  });

  it("asks the ship's, the SRV's and the suit's preset each for its own actions", () => {
    const lines = (action: string) => [0, 1, 2, 3].filter((i) => decidedBy(i, action));
    expect(lines("LandingGearToggle")).toEqual([0, 1]);
    expect(lines("HeadlightsBuggyButton")).toEqual([2]);
    expect(lines("HumanoidJumpButton")).toEqual([3]);
  });
});

describe("the presets in use", () => {
  const dirs: string[] = [];
  afterEach(() => dirs.splice(0).forEach((d) => rmSync(d, { recursive: true, force: true })));
  /** The game's Options folder with these files in Bindings, and a game folder with these schemes. */
  const pc = (bindings: Record<string, string>, schemes: Record<string, string> = {}) => {
    const root = mkdtempSync(path.join(tmpdir(), "edexo-gamekeys-"));
    dirs.push(root);
    const put = (dir: string, files: Record<string, string>) => {
      mkdirSync(dir, { recursive: true });
      for (const [name, text] of Object.entries(files)) writeFileSync(path.join(dir, name), text);
    };
    put(path.join(root, "Options", "Bindings"), bindings);
    put(path.join(root, "game", "ControlSchemes"), schemes);
    return () => readGameKeys(path.join(root, "Options"), () => [path.join(root, "game")]);
  };

  it("are read from the newest file each, else from the game's own", () => {
    const read = pc(
      {
        "StartPreset.start": "Old",
        "StartPreset.4.start": "KeyboardMouseOnly\r\nCustom\r\nCustom\r\nKeyboardMouseOnly\r\n",
        "Custom.4.1.binds": file(bind("LandingGearToggle", "Key_F5")),
        "Custom.4.10.binds": file(bind("LandingGearToggle", "Key_F6"), bind("HeadlightsBuggyButton", "Key_F7"), bind("HumanoidJumpButton", "Key_F8")),
        "Custom.4.2.binds.2075884745.backup": file(bind("LandingGearToggle", "Key_F9")),
        "Custom.5.9.binds.bak": file(bind("LandingGearToggle", "Key_F9")),
      },
      { "KeyboardMouseOnly.binds": file(bind("HumanoidJumpButton", "Key_Space"), bind("HeadlightsBuggyButton", "Key_L"), bind("CycleFireGroupNext", "Key_N")) },
    );
    expect(read()).toEqual({ F6: ["Landing gear toggle"], F7: ["Headlights (SRV)"], Space: ["Jump (on foot)"], N: ["Cycle fire group next"] });
  });

  it("from before Odyssey: one for everything", () => {
    const read = pc({ "StartPreset.start": "Mine", "Mine.3.0.binds": file(bind("HumanoidJumpButton", "Key_J"), bind("LandingGearToggle", "Key_F5")) });
    expect(read()).toEqual({ F5: ["Landing gear toggle"], J: ["Jump (on foot)"] });
  });

  it("without a game here, without a preset and with one that leads elsewhere: nothing", () => {
    expect(readGameKeys(path.join(tmpdir(), "edexo-not-there"), () => [])).toEqual({});
    expect(pc({})()).toEqual({});
    expect(pc({ "StartPreset.4.start": "../../game/ControlSchemes/X" }, { "X.binds": file(bind("LandingGearToggle", "Key_F5")) })()).toEqual({});
  });
});

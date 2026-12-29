/**
 * Options › Look: the colour scheme, the animated background and Tab view.
 */
import { tabStore, useTabState } from "../tabs/tabStore";
import { readBackdropOn, setBackdropOn } from "../HexSignals";
import { APP_THEME_PRESETS, DEFAULT_APP_THEME, GAME_THEME, GAME_THEME_LABEL, rgbToHex, type AppThemeChoice, type SavedAppTheme } from "@shared/appThemes";
import {
  APP_THEME_EVENT,
  followsGame,
  readAppContrast,
  readAppTheme,
  readSavedThemes,
  setAppContrast,
  setAppTheme,
  themeColours,
  writeSavedThemes,
  type AppContrast,
} from "../appTheme";
import { askGameColour, gameColour } from "../gameColour";
import { useEffect, useReducer, useState } from "react";
import { OptionMore, OptionRow, OptionSwitch } from "./OptionParts";

/**
 * The app's colour scheme: presets to pick from, the game's own HUD colour (followed as it changes, EDHM's themes
 * included), a colour of your own, and your own saved under a name. Everything drawn
 * in the accent follows; colours that mean something (live green, done blue, warnings, rarity, the ×5 badge) stay as
 * they are. Per device.
 */
export function ColourSchemePanel() {
  const [choice, setChoice] = useState<AppThemeChoice>(() => readAppTheme());
  const [saved, setSaved] = useState<SavedAppTheme[]>(() => readSavedThemes());
  const [name, setName] = useState("");
  // The game's colour, for its swatch: asked for as the panel opens, and drawn again whenever the page's colours change.
  const [, redraw] = useReducer((n: number) => n + 1, 0);
  useEffect(() => {
    void askGameColour().then(redraw);
    window.addEventListener(APP_THEME_EVENT, redraw);
    return () => window.removeEventListener(APP_THEME_EVENT, redraw);
  }, []);
  const game: AppThemeChoice = { preset: GAME_THEME };
  const current = themeColours(choice);
  const [contrast, setContrast] = useState<AppContrast>(() => readAppContrast());
  const changeContrast = (c: AppContrast) => {
    setContrast(c);
    setAppContrast(c);
  };
  const lifted = contrast.readable && current.lifted === true;
  const currentHex = "custom" in choice ? choice.custom : rgbToHex(current.rgb);
  const pick = (c: AppThemeChoice) => {
    setChoice(c);
    setAppTheme(c);
  };
  const isOn = (c: AppThemeChoice) => JSON.stringify(c) === JSON.stringify(choice);
  const save = () => {
    const n = name.trim().slice(0, 24);
    if (!n) return;
    const next = [...saved.filter((s) => s.name.toLowerCase() !== n.toLowerCase()), { name: n, hex: currentHex }];
    setSaved(next);
    writeSavedThemes(next);
    pick({ custom: currentHex, name: n });
    setName("");
  };
  const remove = (n: string) => {
    const next = saved.filter((s) => s.name !== n);
    setSaved(next);
    writeSavedThemes(next);
  };
  const presetLabel = followsGame(choice) ? "the colour of the game's HUD" : APP_THEME_PRESETS.find((p) => p.key === current.key)?.label;
  return (
    <>
      <OptionRow
        label="Colour scheme"
        note={presetLabel ?? ("name" in choice && choice.name ? choice.name : "your own colour")}
        below={
          <div className="theme-swatches" role="radiogroup" aria-label="Colour scheme">
            {APP_THEME_PRESETS.map((p) => (
              <button
                key={p.key}
                type="button"
                role="radio"
                aria-checked={isOn({ preset: p.key })}
                className={`theme-swatch${isOn({ preset: p.key }) ? " theme-swatch--on" : ""}`}
                style={{ ["--swatch" as string]: `rgb(${p.rgb})` }}
                title={p.label}
                onClick={() => pick({ preset: p.key })}
              >
                <span className="theme-swatch__dot" />
                {p.label}
              </button>
            ))}
            <button
              type="button"
              role="radio"
              aria-checked={isOn(game)}
              className={`theme-swatch${isOn(game) ? " theme-swatch--on" : ""}`}
              style={{ ["--swatch" as string]: gameColour() ?? `rgb(${DEFAULT_APP_THEME.rgb})` }}
              title="The colour of the game's own HUD, EDHM's themes included. Changes with it."
              onClick={() => pick(game)}
            >
              <span className="theme-swatch__dot" />
              {GAME_THEME_LABEL}
            </button>
            {saved.map((s) => (
              <span key={s.name} className="theme-saved">
                <button
                  type="button"
                  role="radio"
                  aria-checked={isOn({ custom: s.hex, name: s.name })}
                  className={`theme-swatch${isOn({ custom: s.hex, name: s.name }) ? " theme-swatch--on" : ""}`}
                  style={{ ["--swatch" as string]: s.hex }}
                  onClick={() => pick({ custom: s.hex, name: s.name })}
                >
                  <span className="theme-swatch__dot" />
                  {s.name}
                </button>
                <button type="button" className="theme-saved__x" title={`Forget "${s.name}"`} onClick={() => remove(s.name)}>
                  ×
                </button>
              </span>
            ))}
          </div>
        }
      />
      <OptionMore title="Your own colour" summary={contrast.text != null ? "with a text colour of your own" : undefined} defaultOpen={"custom" in choice}>
        <div className="theme-custom">
          <label>
            <span className="dim">Your own colour</span>{" "}
            <input type="color" value={currentHex} onChange={(ev) => pick({ custom: ev.target.value })} />
          </label>
          <input
            className="theme-name"
            value={name}
            maxLength={24}
            placeholder="Name it to keep it"
            onChange={(ev) => setName(ev.target.value)}
            onKeyDown={(ev) => {
              if (ev.key === "Enter") save();
            }}
          />
          <button type="button" className="btn-top-toggle" disabled={!name.trim()} onClick={save}>
            Save scheme
          </button>
        </div>
        {/* A colour too dark to read on the black page (under 4.5 : 1 contrast) is drawn lighter, the same hue. */}
        <OptionSwitch
          label="Keep it readable"
          note={lifted ? "this colour is too dark to read on the page: it is drawn lighter, in the same hue" : "a colour too dark for the page is drawn lighter, in the same hue"}
          checked={contrast.readable}
          onChange={(readable) => changeContrast({ ...contrast, readable })}
        />
        <OptionSwitch
          label="Text in a colour of my own"
          note={contrast.text != null ? "secondary text takes its dimmer shades" : "off: the text takes the scheme's own tint"}
          checked={contrast.text != null}
          onChange={(on) => changeContrast({ ...contrast, text: on ? (contrast.text ?? "#ffffff") : null })}
        />
        {contrast.text != null ? (
          <OptionRow label="Text colour" labelFor="opt-text-colour">
            <input id="opt-text-colour" type="color" value={contrast.text} onChange={(ev) => changeContrast({ ...contrast, text: ev.target.value })} />
          </OptionRow>
        ) : null}
      </OptionMore>
    </>
  );
}

/** The slow glimmer and signals over the hexagon grid behind the app; off leaves the grid still. Kept on this device. */
export function BackdropSetting() {
  const [backdrop, setBackdrop] = useState(readBackdropOn);
  return (
    <OptionSwitch
      label="Animated background"
      note="the slow glimmer over the hexagon grid behind the app"
      checked={backdrop}
      onChange={(on) => {
        setBackdrop(on);
        setBackdropOn(on);
      }}
    />
  );
}

/** Tab view (tabs/tabStore.ts): the big screens open as tabs beside Main instead of pop-ups. Kept on this device. */
export function TabViewSetting() {
  const st = useTabState();
  return (
    <OptionSwitch
      label="Open screens as tabs"
      note="galaxy map, boxels, statistics and the rest stand beside Main; off, they open as pop-ups over it"
      checked={st.on}
      onChange={(on) => tabStore.setOn(on)}
    />
  );
}

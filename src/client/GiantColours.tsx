/**
 * "Cloud colours" in a gas giant's details: the seven colours the game paints it in, read by edexo_hud.dll's gas giant
 * scanner (shared/giantColours.ts), numbered as the layers of the GGG ladder below it. Nothing where the scanner has
 * never read a giant.
 */
import type { SystemMapBodyDetailDTO } from "@shared/types";
import { colourHex, hasOwnColours, isDefaultGreen } from "@shared/giantColours";

const place = (layer: number, of: number) => (layer === 1 ? ", the lowest" : layer === of ? ", the highest" : "");

export function GiantColours({ detail }: { detail: SystemMapBodyDetailDTO }) {
  const colours = detail.giantColours;
  if (colours === undefined) return null;
  return (
    <section className="giant-colours" aria-label="Cloud colours">
      <div className="giant-colours__head">
        Cloud colours
        {colours ? <span className="giant-colours__sub">lowest layer to highest</span> : null}
      </div>
      {colours ? (
        <ol className="giant-colours__row">
          {colours.map((c, i) => {
            const green = isDefaultGreen(c);
            const label = `Layer ${i + 1}${place(i + 1, colours.length)}: ${colourHex(c)}${green ? ", the game's green" : ""}`;
            return (
              <li key={i} className={green ? "giant-colours__layer--green" : undefined} title={label}>
                <span className="giant-colours__swatch" role="img" aria-label={label} style={{ background: colourHex(c) }} />
                <span aria-hidden>{i + 1}</span>
              </li>
            );
          })}
        </ol>
      ) : (
        <p className="giant-colours__note">
          {hasOwnColours(detail.planetClass, detail.surfaceTemperature)
            ? "Not read yet: the scanner reads a giant when the game draws it, so one scanned before it was on has none. Open this system's map in the game, from anywhere, and its giants are read."
            : "None of its own: the game paints every class I from 140 K up with one and the same picture."}
        </p>
      )}
    </section>
  );
}

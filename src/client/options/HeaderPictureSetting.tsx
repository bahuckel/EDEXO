/**
 * Options › Look › Header picture: the artwork behind the header, from the whole turning picture down to none, and
 * whose colours it wears. Kept per PC (every window of the app follows).
 */
import { HEADER_ART_COLOURS, HEADER_ART_MODES, setHeaderArtColours, setHeaderArtMode, useHeaderArtColours, useHeaderArtMode } from "../headerArt/mode";
import { useMotionLevel } from "../motion";
import { FoldPanel } from "../ui/Fold";

export function HeaderPictureSetting() {
  const mode = useHeaderArtMode();
  const colours = useHeaderArtColours();
  const motion = useMotionLevel();
  const current = HEADER_ART_MODES.find((m) => m.mode === mode) ?? HEADER_ART_MODES[0]!;
  const worn = HEADER_ART_COLOURS.find((c) => c.colours === colours) ?? HEADER_ART_COLOURS[0]!;
  return (
    <FoldPanel
      foldKey="options-header-picture"
      defaultOpen={false}
      className="options-meta-block"
      title="Header picture"
      summary={mode === "off" ? current.label : `${current.label}, ${worn.label.toLowerCase()}`}
      help={
        <p>
          The picture behind the top of the app: the view over the ground of the body on show. Its skyline is the
          system&apos;s own, its land follows the kind of body (icy, rocky, metal-rich), and the plants standing on it
          are the ones the app expects or has found there: a body without biology is bare ground.{" "}
          <strong>Turning</strong> lets the sky turn once in 30 minutes, and the light on the land with it;{" "}
          <strong>Still</strong> keeps the picture and stops the sky; <strong>Calm</strong> leaves stars and a low
          line of ground; <strong>Off</strong> shows no picture. <strong>Real colours</strong> takes them from the
          star, the air and the plants of the place; <strong>Colour scheme</strong> paints it all in your scheme.
        </p>
      }
    >
      <div className="options-oneline" role="radiogroup" aria-label="Header picture">
        {HEADER_ART_MODES.map((m) => (
          <button
            key={m.mode}
            type="button"
            role="radio"
            aria-checked={mode === m.mode}
            className={`btn-top-toggle${mode === m.mode ? " btn-top-toggle--on" : ""}`}
            title={m.note}
            onClick={() => setHeaderArtMode(m.mode)}
          >
            {m.label}
          </button>
        ))}
      </div>
      <p className="dim tiny" style={mode === "off" ? { marginBottom: 0 } : undefined}>
        {current.label}: {current.note}.
      </p>
      {mode === "turning" && motion !== "full" ? (
        <p className="dim tiny">
          The sky turns under Motion: Full only; it stands still now.
        </p>
      ) : null}
      {mode === "off" ? null : (
        <>
          <div className="options-oneline" role="radiogroup" aria-label="Header picture colours" style={{ marginTop: 10 }}>
            {HEADER_ART_COLOURS.map((c) => (
              <button
                key={c.colours}
                type="button"
                role="radio"
                aria-checked={colours === c.colours}
                className={`btn-top-toggle${colours === c.colours ? " btn-top-toggle--on" : ""}`}
                title={c.note}
                onClick={() => setHeaderArtColours(c.colours)}
              >
                {c.label}
              </button>
            ))}
          </div>
          <p className="dim tiny" style={{ marginBottom: 0 }}>
            {worn.label}: {worn.note}.
          </p>
        </>
      )}
    </FoldPanel>
  );
}

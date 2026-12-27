/**
 * Options › Phone and screens: the links that open EDEXO on a phone, a tablet or a second PC, as a QR code to scan and
 * to copy. The link carries this PC's access key, so the code is drawn here (qrCode.ts), never by an outside service.
 */
import { useEffect, useMemo, useState } from "react";
import { lanReachNote } from "@shared/lanLinks";
import type { AppSnapshot } from "@shared/types";
import { copyText } from "../copyText";
import { colonizeScreenUrl, secondScreenUrl } from "../lsPrefs";
import { qrMatrix, qrPath } from "../qrCode";
import { OptionChoice, OptionGroup, OptionRow, type Choice } from "./OptionParts";

type Screen = "app" | "second" | "colonize";
const SCREENS: readonly (Choice<Screen> & { url: (lan: string) => string })[] = [
  { key: "app", label: "The app", note: "EDEXO as you see it here, laid out for the phone", url: (u) => u },
  {
    key: "second",
    label: "Second screen",
    note: "this system's triage to read beside the game, for a tablet or a spare monitor",
    url: secondScreenUrl,
  },
  {
    key: "colonize",
    label: "Colonize",
    note: "your construction sites, the hold and the haul plan made on this PC, to read",
    url: colonizeScreenUrl,
  },
];

/** The `host:port` of a link, or the whole of it when it will not parse. */
function lanHost(url: string): string {
  try {
    return new URL(url).host;
  } catch {
    return url;
  }
}

/** The light edge a reader needs around a code, in modules. */
const EDGE = 4;

function QrCode({ text, label }: { text: string; label: string }) {
  const matrix = useMemo(() => qrMatrix(text), [text]);
  if (!matrix) return null;
  const size = matrix.length + 2 * EDGE;
  return (
    <svg className="opt-qr" viewBox={`0 0 ${size} ${size}`} role="img" aria-label={label} shapeRendering="crispEdges" data-testid="phone-qr">
      <rect width={size} height={size} fill="#fff" />
      <path d={qrPath(matrix, EDGE)} fill="#000" />
    </svg>
  );
}

export function PhonePanel({ snap }: { snap: Pick<AppSnapshot, "mode" | "lanLinks"> }) {
  const links = snap.mode === "server" ? snap.lanLinks : [];
  const [screen, setScreen] = useState<Screen>("app");
  /** By name; the LAN's is the first in the list (server/lanNetworks.ts). */
  const [network, setNetwork] = useState<string | null>(null);
  const [copied, setCopied] = useState(false);
  useEffect(() => {
    if (!copied) return;
    const t = setTimeout(() => setCopied(false), 1500);
    return () => clearTimeout(t);
  }, [copied]);
  const shown = SCREENS.find((s) => s.key === screen) ?? SCREENS[0]!;
  const lan = links.find((n) => n.name === network) ?? links[0];
  if (!lan)
    return (
      <OptionGroup title="On a phone, a tablet or a second PC">
        <OptionRow
          label="LAN access is off"
          note="No other device can open EDEXO. Switch it on in the launcher (Settings → Network settings) and the QR code for your phone appears here."
        />
      </OptionGroup>
    );
  const url = shown.url(lan.url);
  return (
    <OptionGroup
      title="On a phone, a tablet or a second PC"
      help={
        <p>
          The same EDEXO, read from this PC over your own network: the device needs to be on the same Wi-Fi, and EDEXO
          running here. The link holds this PC&apos;s access key and keeps working across restarts, so save it on the
          device once. A PC can be on several networks, each with a link of its own. LAN is the one at home; ZeroTier,
          Tailscale or a VPN works for devices signed in to it, away from home too. The address itself is on hover.
        </p>
      }
    >
      <OptionRow label="Open there" note={shown.note}>
        <OptionChoice label="What to open" choices={SCREENS} value={screen} onPick={setScreen} />
      </OptionRow>
      {links.length > 1 ? (
        <OptionRow label="Over which network" note={lanReachNote(lan)}>
          <OptionChoice
            label="Over which network"
            choices={links.map((n) => ({ key: n.name, label: n.name, note: lanHost(n.url) }))}
            value={lan.name}
            onPick={setNetwork}
          />
        </OptionRow>
      ) : null}
      <div className="opt-phone">
        <QrCode text={url} label={`QR code: ${shown.label} over ${lan.name}`} />
        <div className="opt-phone__text">
          <p>
            Point the phone&apos;s camera at the code and open the link it shows.
          </p>
          <p className="dim">
            The code holds this PC&apos;s access key: show it to your own devices only, and not on a stream.
          </p>
          <button
            type="button"
            className="btn secondary ui-btn ui-btn--secondary ui-btn--md"
            onClick={() =>
              // A refused clipboard leaves the label alone: a false "copied" is found out by pasting nothing.
              void copyText(url).then(
                () => setCopied(true),
                () => setCopied(false),
              )
            }
          >
            {copied ? "Copied" : "Copy the link"}
          </button>
        </div>
      </div>
    </OptionGroup>
  );
}

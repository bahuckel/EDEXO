/**
 * The HUD's own section names, in the HUD's order (src/client/hud/main.tsx `ORDER`). One list (audit 2026-10-22):
 * the client, the server's HUD prefs check (server/hudPrefsSanitize.ts) and the CLI each had a copy, and a section
 * missing from the server's was silently dropped from the saved prefs. The launcher imports it too since 1.3.1
 * (src/client/launcher, built by Vite); it kept its own `HUD_SECTION_ORDER` before.
 */
export const HUD_SECTION_KEYS = [
  "jump",
  "fss",
  "bodies",
  "candidates",
  "distance",
  "datavalue",
  "achievement",
  "notable",
  "colonize",
  "ship",
  "carrier",
  "notices",
] as const;

export type HudSectionKey = (typeof HUD_SECTION_KEYS)[number];

export const isHudSectionKey = (v: unknown): v is HudSectionKey =>
  (HUD_SECTION_KEYS as readonly unknown[]).includes(v);

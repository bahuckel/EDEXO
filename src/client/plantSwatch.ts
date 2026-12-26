/** The colours the game's plant variants are named after: the Field guide's swatches and the header picture's plants. */
const SWATCH: Record<string, string> = {
  amethyst: "#9966cc",
  aquamarine: "#6fe3c4",
  blue: "#3b6cf6",
  brown: "#8b5a2b",
  cobalt: "#1f5fd1",
  cyan: "#00c8f0",
  emerald: "#2fbf71",
  gold: "#f5c542",
  green: "#43b047",
  grey: "#9aa0a6",
  indigo: "#5a4fcf",
  lime: "#a4e04a",
  magenta: "#e0309a",
  maroon: "#8b1e3f",
  mauve: "#c89bd6",
  mulberry: "#c54b8c",
  ocher: "#cc7722",
  orange: "#ff8c1a",
  peach: "#ffb38a",
  purple: "#8e44d6",
  red: "#e53935",
  rose: "#f06b9a",
  sage: "#9caf88",
  teal: "#1fb5ad",
  turquoise: "#40e0d0",
  white: "#f2f4fa",
  yellow: "#ffe14d",
};

/** The colour of a variant's name ("Cobalt", "Green / Teal"), or undefined when it names none. */
export function plantSwatch(name: string): string | undefined {
  return SWATCH[name.trim().toLowerCase().split(/[\s/]/)[0]!];
}

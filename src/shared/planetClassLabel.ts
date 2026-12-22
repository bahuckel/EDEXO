const LABELS: Record<string, string> = {
  "High metal content body": "HMC",
  "Earthlike body": "ELW",
  "Water world": "WW",
  "Ammonia world": "AW",
  "Metal rich body": "MR",
  "Rocky body": "R",
  "Rocky ice body": "RI",
  "Icy body": "I",
};
const GIANTS: Record<string, string> = { I: "GG1", II: "GG2", III: "GG3", IV: "GG4", V: "GG5" };

/** A planet class as the System map writes it (HMC, ELW, GG3 …); null for one without a set label. */
export function planetClassLabel(planetClass: string): string | null {
  const giant = /Sudarsky class (I{1,3}|IV|V) gas giant/i.exec(planetClass);
  if (giant) return GIANTS[giant[1]!.toUpperCase()]!;
  return LABELS[planetClass] ?? (/gas giant/i.test(planetClass) ? "GG" : null);
}

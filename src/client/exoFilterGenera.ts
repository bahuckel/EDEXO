/** "Bacterium Aurasus" under the heading Bacterium is "Aurasus"; a name without its genus stays whole. */
export function splitGenusName(genus: string, displayName: string): string {
  const g = genus.trim().toLowerCase() + " ";
  const d = displayName.trim();
  return d.toLowerCase().startsWith(g) ? d.slice(g.length) : d;
}

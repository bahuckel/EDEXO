/**
 * Whether a system's known bodies leave a hole in their numbering: planets are numbered 1, 2, 3 … round their star and
 * moons a, b, c … round their planet with none left out, so "2" and "4" without "3" says a body is still to be found, also
 * where nobody reported how many there are. Of 20,791 systems Spansh holds whole none
 * has a hole, of 5,543 it does not 669 have.
 *
 * `names`: the bodies' names without the system's ("4 a", "AB 2"; the system's own star has none).
 */
export function hasNumberGap(names: Iterable<string | null | undefined>): boolean {
  const groups = new Map<string, { have: Set<number>; top: number }>();
  for (const name of names) {
    const parts = (name ?? "").trim().split(/\s+/).filter(Boolean);
    let parent = "";
    for (const [i, p] of parts.entries()) {
      const n = /^\d{1,3}$/.test(p) ? Number(p) : /^[a-z]$/.test(p) ? p.charCodeAt(0) - 96 : null;
      // Stars ("A", "AB") name what the numbers after them go round; anything else (a belt, a barycentre) has no number here.
      if (n == null && !/^[A-Z]+$/.test(p)) break;
      if (n != null) {
        const key = `${parent}|${/\d/.test(p) ? "1" : "a"}`;
        const g = groups.get(key) ?? { have: new Set<number>(), top: 0 };
        groups.set(key, g);
        g.top = Math.max(g.top, n);
        // A moon says its planet is there, and only a body listed itself says it is known.
        if (i === parts.length - 1) g.have.add(n);
      }
      parent += ` ${p}`;
    }
  }
  for (const g of groups.values()) if (g.have.size < g.top) return true;
  return false;
}

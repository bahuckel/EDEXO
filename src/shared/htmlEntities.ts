/** Text from the web that comes HTML-escaped ("Limpet&#39;s Call"), as it is meant to be read. */
const NAMED: Readonly<Record<string, string>> = {
  quot: '"', apos: "'", lt: "<", gt: ">", nbsp: " ", deg: "°", hellip: "…", ndash: "–", mdash: "—", acute: "´", szlig: "ß",
  lsquo: "‘", rsquo: "’", ldquo: "“", rdquo: "”", ccedil: "ç", Ccedil: "Ç", aelig: "æ", AElig: "Æ", oslash: "ø", Oslash: "Ø",
};
/** "&eacute;" is e with a combining acute, and so on for every letter that can carry one. */
const MARKS: Readonly<Record<string, string>> = {
  grave: "\u0300", acute: "\u0301", circ: "\u0302", tilde: "\u0303", uml: "\u0308", ring: "\u030a",
};

export function decodeEntities(text: string): string {
  if (!text.includes("&")) return text;
  return text.replace(/&(?:#(\d{1,7})|#x([0-9a-f]{1,6})|([a-z]+));/gi, (whole, dec?: string, hex?: string, name?: string) => {
    if (name === undefined) {
      const code = dec !== undefined ? Number(dec) : parseInt(hex!, 16);
      return code > 0 && code <= 0x10ffff ? String.fromCodePoint(code) : whole;
    }
    if (name === "amp") return "&";
    const known = Object.hasOwn(NAMED, name) ? NAMED[name] : undefined;
    if (known !== undefined) return known;
    const mark = MARKS[name.slice(1)];
    return mark ? (name[0]! + mark).normalize("NFC") : whole;
  });
}

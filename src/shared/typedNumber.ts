/**
 * A number as people type it, here or in Europe: "74.5" and "74,5" are the same, and so are "1500", "1 500", "1,500" and
 * "1.500,0". One comma is the decimal point unless three digits follow it ("1,500"); one point always is, as this app
 * writes its own numbers. Null for an empty field, NaN for what is no number.
 */
export function typedNumber(text: string): number | null {
  const t = text.replace(/[\s'’]/g, "");
  if (!t) return null;
  // Thousands between commas, then between points.
  if (/^[1-9]\d{0,2}(,\d{3})+(\.\d*)?$/.test(t)) return Number(t.replace(/,/g, ""));
  if (/^[1-9]\d{0,2}((\.\d{3}){2,}|(\.\d{3})+,\d*)$/.test(t)) return Number(t.replace(/\./g, "").replace(",", "."));
  return Number(t.replace(",", "."));
}

/** The same for a field that takes whole numbers only (tons in a hold): there "1.232" is 1232, as "1,232" is. */
export function typedWhole(text: string): number | null {
  const t = text.replace(/[\s'’]/g, "");
  return /^[1-9]\d{0,2}\.\d{3}$/.test(t) ? Number(t.replace(".", "")) : typedNumber(t);
}

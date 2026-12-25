/** Names and texts of EDAstro's points of interest arrive HTML-escaped, and showed as "Limpet&#39;s Call". */
import { expect, it } from "vitest";
import { parsePoiJson } from "../src/server/edastroPoi";
import { decodeEntities } from "../src/shared/htmlEntities";

it("reads the escapes the lists carry", () => {
  expect(decodeEntities("Limpet&#39;s Call")).toBe("Limpet's Call");
  expect(decodeEntities("&quot;A&quot; &amp; B&#x27;s, 40&deg;")).toBe("\"A\" & B's, 40°");
  expect(decodeEntities("Caf&eacute; M&uuml;ller &Agrave; la Stra&szlig;e")).toBe("Café Müller À la Straße");
});

it("decodes once, and leaves what is no escape alone", () => {
  expect(decodeEntities("&amp;#39;")).toBe("&#39;");
  expect(decodeEntities("R&D; &constructor; &#0; &#9999999; a & b")).toBe("R&D; &constructor; &#0; &#9999999; a & b");
});

it("is done to the name and the text of a point of interest", () => {
  const rows = parsePoiJson(JSON.stringify([{ id: 1, source: "GEC", name: "Roche&#39;s Planet", summary: "Hot &amp; close", galMapSearch: "Test System", coordinates: [1, 2, 3], type: "planetFeatures" }]));
  expect(rows[0]).toMatchObject({ name: "Roche's Planet", summary: "Hot & close" });
});

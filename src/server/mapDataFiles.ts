/**
 * The downloaded lists the galaxy map draws layers from, each with the time of its file: another time means a download
 * finished, whoever started it. The open map follows this ("map-data", changeTopics.ts) and asks for the layers of the
 * kind that changed again.
 */
import { statSync } from "node:fs";
import type { MapDataDTO } from "../shared/galaxyLayers.js";
import { resolveCarrierCachePath } from "./edastroCarriers.js";
import { resolveNspCachePath } from "./edastroNsp.js";
import { resolvePoiCachePath } from "./edastroPoi.js";
import { stationsFilePath } from "./stationsFile.js";

const fileTime = (file: string): number | null => statSync(file, { throwIfNoEntry: false })?.mtimeMs ?? null;

export const mapDataFiles = (): MapDataDTO => ({
  stations: fileTime(stationsFilePath()),
  carriers: fileTime(resolveCarrierCachePath()),
  poi: fileTime(resolvePoiCachePath()),
  nsp: fileTime(resolveNspCachePath()),
});

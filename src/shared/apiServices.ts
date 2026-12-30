/**
 * The online services EDEXO talks to, for the header's APIs light and its panel (owner 2026-12-12: "make another of
 * these windows for the APIs, clicking it shows the current APIs EDEXO uses to send/receive data").
 *
 * The server classifies every outbound call by host (apiActivity.ts) and keeps, per service and direction, how many
 * calls answered or failed this session and when the last of each was. What each service is used for is written here
 * once, for the panel. Sending is always the commander's choice (Options → Online data); receiving happens when a
 * screen needs it.
 */

export type ApiServiceId =
  | "edexo-api"
  | "spansh"
  | "edsm"
  | "eddn"
  | "canonn"
  | "inara"
  | "frontier"
  | "edastro"
  | "github"
  | "ravencolonial";

export interface ApiService {
  id: ApiServiceId;
  name: string;
  /** Host names (lower case, no port) whose calls count for this service. */
  hosts: readonly string[];
  /** What EDEXO asks it for; absent when EDEXO only sends to it. */
  receives?: string;
  /** What EDEXO sends it, and when; absent when EDEXO only asks it. */
  sends?: string;
}

export const API_SERVICES: readonly ApiService[] = [
  {
    id: "edexo-api",
    name: "EDEXO-API",
    hosts: ["api.bahuckel.com"],
    receives: "Look-ups asked first: systems, bodies, boxels, your route's values and the jumps between its stops, names, markets and Find Tritium",
    sends: "Your live events, when Send to EDEXO-API is on (never your commander name)",
  },
  {
    id: "spansh",
    name: "Spansh",
    hosts: ["spansh.co.uk", "www.spansh.co.uk"],
    receives: "Look-ups when EDEXO-API can't answer or is still thin, routes you read or have planned there, Colonize searches and station markets",
  },
  {
    id: "edsm",
    name: "EDSM",
    hosts: ["www.edsm.net", "edsm.net"],
    receives: "Look-ups beside Spansh, first footfall, Frontier's status when its own page is down, Colonize cargo",
    sends: "Your journal, when Send to EDSM is on",
  },
  {
    id: "eddn",
    name: "EDDN",
    hosts: ["eddn.edcd.io"],
    sends: "Your live events and markets, when Send to EDDN is on (EDDN scrambles your commander name)",
  },
  {
    id: "canonn",
    name: "Canonn",
    hosts: ["us-central1-canonn-api-236217.cloudfunctions.net"],
    sends: "Codex and biology finds, when Send to Canonn is on",
  },
  {
    id: "inara",
    name: "Inara",
    hosts: ["inara.cz"],
    sends: "Your flight log, ranks, ships, stores and missions, when Send to Inara is on (your Inara profile)",
  },
  {
    id: "frontier",
    name: "Frontier status",
    hosts: ["ed-server-status.orerve.net", "api.orerve.net"],
    receives: "The game servers' status (the FDev light) and community goals",
  },
  {
    id: "edastro",
    name: "EDAstro",
    hosts: ["edastro.com", "www.edastro.com"],
    receives: "Carriers, points of interest, galactic records and nebulae",
  },
  {
    id: "github",
    name: "GitHub",
    hosts: ["api.github.com", "github.com", "objects.githubusercontent.com", "release-assets.githubusercontent.com"],
    receives: "The update check and its download, galaxy index files",
  },
  {
    id: "ravencolonial",
    name: "Raven Colonial",
    hosts: ["ravencolonial.com", "ravencolonial100-awcbdvabgze4c5cq.canadacentral-01.azurewebsites.net"],
    receives: "Colonize construction sites",
  },
];

/** One direction of one service this session. Times are epoch ms; null = not yet. */
export interface ApiDirectionStats {
  ok: number;
  failed: number;
  lastOkAt: number | null;
  lastErrAt: number | null;
  /** The last failure, short ("HTTP 503", "timed out", "unreachable"). */
  lastError: string | null;
}

/** One of a service's last calls (owner 2026-12-12: see what Spansh was asked, and why). */
export interface ApiRecentCall {
  at: number;
  method: string;
  /** Path and query, cut to 120 characters. */
  path: string;
  sends: boolean;
  /** null: answered; else the failure ("HTTP 503", "timed out"). */
  error: string | null;
  /** HTTP status when there was an answer. */
  status: number | null;
}

export interface ApiActivityRow {
  id: ApiServiceId;
  received: ApiDirectionStats;
  sent: ApiDirectionStats;
  /** The last calls, newest first (at most 8). */
  recent?: ApiRecentCall[];
  /** EDEXO-API only: the owner's own service on this PC answers the calls instead (owner tools). */
  local?: boolean;
}

/** GET /api/apis */
export interface ApiActivityDTO {
  at: number;
  services: ApiActivityRow[];
}

/** The service a URL's host belongs to, or null (this PC, or a host EDEXO does not list). */
export function apiServiceOfHost(host: string): ApiServiceId | null {
  const h = host.toLowerCase().replace(/:\d+$/, "");
  for (const s of API_SERVICES) if (s.hosts.includes(h)) return s.id;
  return null;
}

/** Whether a call sends the commander's data (else it asks for data). Read-only POSTs (EDEXO-API batches) ask. */
export function apiCallSends(id: ApiServiceId, method: string, path: string): boolean {
  const m = method.toUpperCase();
  if (m === "GET" || m === "HEAD") return false;
  if (id === "eddn" || id === "canonn" || id === "inara") return true;
  if (id === "edexo-api") return path.startsWith("/v1/upload") || path.startsWith("/v1/install");
  if (id === "edsm") return path.startsWith("/api-journal-v1") && !path.startsWith("/api-journal-v1/discard");
  return false;
}

/** A direction is failing when its last call failed. */
export function apiDirectionFailing(d: ApiDirectionStats): boolean {
  return d.lastErrAt != null && (d.lastOkAt == null || d.lastErrAt > d.lastOkAt);
}

/*
  Who may call each route (plan 1.1; enforced by routeAccess.ts). `pc`: only the PC running the app (the route gets
  `localOnly`). `lan`: any paired device as well, which the phone rule allows (owner 2026-11-07: the phone drives the
  app, but deletes nothing, restores nothing, opens no browser, URL or folder on the PC, installs no update and changes
  no LAN access; narrowed 2026-11-13: the phone is a window or a HUD, nothing it does reaches the PC itself — the HUD's
  windows, the launcher's open mode and the test notification are the PC's; starting a route it flies stays, though
  that puts the next system on the PC's clipboard). A route missing here is closed to other devices and fails tests/routeReach.test.ts.

  Keys are `METHOD path` as registered. Grouped by the file that registers them.
*/
export type RouteReach = "pc" | "lan";

export const ROUTE_REACH: Readonly<Record<string, RouteReach>> = {
  // routes/speciesFilesRoutes.ts
  "GET /photos/__builtin_placeholder.svg": "lan",
  "GET /species-photos/:genusDir/:file": "lan",
  "GET /api/genus-notes/:genusDir": "lan",
  "GET /api/exomastery-feeder-json/:genusDir/:basename": "lan",
  // routes/galaxyRoutes.ts
  "GET /api/galaxy/layers": "lan",
  // routes/galaxyDataRoutes.ts
  "GET /api/galaxy/points": "lan",
  "GET /api/galaxy/traits": "lan",
  "GET /api/galaxy/filter": "lan",
  // routes/galaxyIndexRoutes.ts
  "GET /api/galaxy/index": "lan",
  "POST /api/galaxy/index/download": "pc",
  "GET /api/boxel/metal-file": "lan", // the full metallicity file's status, for the chip's panel
  "POST /api/boxel/metal-file/download": "pc",
  // routes/navRouteRoutes.ts
  "GET /api/navroutes": "lan",
  "GET /api/navroutes/plotted": "lan",
  "GET /api/navroutes/system": "lan",
  "POST /api/navroutes/edsm-check": "lan",
  "DELETE /api/navroutes": "pc",
  // routes/galaxyMapRoutes.ts
  "GET /api/galaxy/cells": "lan",
  "GET /api/galaxy/sector-names": "lan",
  "GET /api/galaxy/names": "lan",
  "GET /api/galaxy/system": "lan",
  "GET /api/galaxy/next": "lan",
  "GET /api/galaxy/find": "lan",
  "GET /api/galaxy/wolf-rayets": "lan",
  "GET /api/galaxy/sector": "lan",
  "GET /api/galaxy/tile": "lan",
  // routes/galaxyMineRoutes.ts
  "GET /api/galaxy/own": "lan",
  "GET /api/galaxy/mine": "lan",
  "GET /api/galaxy/mine/system": "lan",
  "GET /api/galaxy/visited": "lan",
  "GET /api/galaxy/route": "lan",
  "GET /api/galaxy/my-sectors": "lan",
  // routes/galaxySearchRoutes.ts
  "GET /api/galaxy/species": "lan",
  "GET /api/galaxy/regions": "lan",
  "GET /api/galaxy/possible": "lan",
  "GET /api/galaxy/worth": "lan",
  // routes/dataDownloadRoutes.ts: Options → Download / update data (the downloads run on this PC)
  "GET /api/data-downloads": "lan",
  "POST /api/data-downloads/all": "pc",
  "POST /api/data-downloads/:key": "pc",
  // routes/ownerRoutes.ts: the owner's research trackers, his exe only (404 elsewhere), this PC only
  "GET /api/owner/status": "pc",
  "GET /api/owner/bodies": "pc",
  "GET /api/owner/materials": "pc",
  "POST /api/owner/export": "pc",
  "GET /api/owner/photo-targets": "pc",
  "POST /api/owner/nudge-test": "pc",
  // routes/boxelRoutes.ts
  "GET /api/boxel": "lan",
  "GET /api/boxel/metal": "lan", // the System card's metallicity chip: read-only, like the boxel itself
  "GET /api/boxels": "lan",
  "POST /api/boxels": "lan",
  "GET /api/boxels/table": "lan",
  "POST /api/boxels/:id/lookup": "lan",
  "GET /api/boxels/lookup": "lan",
  "DELETE /api/boxels/lookup": "pc",
  "GET /api/boxels/previous": "lan",
  "POST /api/boxels/options": "lan",
  "PATCH /api/boxels/:id": "lan",
  "DELETE /api/boxels/:id": "pc",
  // routes/discoveriesRoutes.ts
  "GET /api/discoveries": "lan",
  "GET /api/backlog-map": "lan",
  "GET /api/achievements": "lan",
  "GET /api/achievements/detail": "lan",
  "POST /api/achievements/track": "lan",
  "GET /api/codex/regions": "lan",
  "GET /api/codex/region": "lan",
  "GET /api/codex/gaps": "lan",
  "GET /api/codex/nearest": "lan",
  "GET /api/region-map": "lan",
  "GET /api/galaxy-image": "lan",
  "GET /api/first-discovery-backlog": "lan",
  "GET /api/sector-map": "lan",
  "GET /api/sector-systems": "lan",
  // routes/expeditionRoutes.ts
  "GET /api/expedition/field": "lan",
  "GET /api/expedition/targets": "lan",
  "GET /api/expedition/hunt": "lan",
  "GET /api/expedition/ends": "lan",
  "GET /api/expedition/plan": "lan",
  "GET /api/expedition/boxel": "lan",
  "POST /api/expedition/lookup": "lan",
  "POST /api/expedition/hunt/stop": "lan",
  "GET /api/expedition/known-bodies/status": "lan",
  "GET /api/expedition/known-bodies": "lan",
  // routes/neutronRoutes.ts
  "GET /api/neutron/status": "lan",
  "POST /api/neutron/download": "pc",
  "POST /api/neutron/download-facts": "pc",
  "GET /api/neutron/live": "lan",
  "POST /api/neutron/live": "lan",
  "POST /api/neutron/plan": "lan",
  "POST /api/neutron/check": "lan",
  // routes/discoveriesRoutes.ts: unsold data by system, and marking it sold (manualSold.ts)
  "GET /api/exploration/unsold": "lan",
  "POST /api/exploration/mark-sold": "pc",
  // routes/routeSystemRoutes.ts
  "GET /api/scan-route/ship": "lan",
  "POST /api/scan-route/netlog": "pc",  // the game's AppConfigLocal.xml (review 2026-11-10 C3)
  "GET /api/route/system-values": "lan",
  "POST /api/route/system-values": "lan",
  "GET /api/scan-route": "lan",
  // routes/spanshRouteRoutes.ts
  "GET /api/spansh-route": "lan",
  "POST /api/spansh-route/import": "lan",
  "GET /api/spansh-route/saved": "lan",
  "DELETE /api/spansh-route/saved": "pc",
  "POST /api/spansh-route/fly": "lan",
  // routes/finderRoutes.ts
  "GET /api/galaxy/finder/status": "lan",
  "POST /api/galaxy/finder/download": "pc",
  "POST /api/galaxy/finder": "lan",
  // routes/colonizeRoutes.ts
  "GET /api/colonize/status": "lan",
  "GET /api/colonize/ui-state": "lan",
  "PUT /api/colonize/ui-state": "pc",
  "POST /api/colonize/rpc/:method": "lan",
  // routes/systemInfoRoutes.ts
  "GET /api/commander-position": "lan",
  "GET /api/status": "lan",
  "GET /api/system/linux-check": "lan",
  "GET /api/elite-view": "lan",
  "GET /api/hud-colours/edhm": "lan",
  "GET /api/elite-display-mode": "lan",
  // routes/carriersPoiRoutes.ts
  "GET /api/carriers/status": "lan",
  "GET /api/stations/status": "lan",
  "POST /api/stations/download": "pc",
  "GET /api/stations/search": "lan",
  "GET /api/stations/at": "lan",
  "GET /api/stations/nearest": "lan",
  "GET /api/stations/along": "lan",
  "POST /api/carriers/fetch": "pc",
  "GET /api/statistics/progress": "lan",
  "GET /api/statistics": "lan",
  "GET /api/predictions/quality": "lan",
  "GET /api/poi/status": "lan",
  "GET /api/nsp/status": "lan",
  "POST /api/nsp/fetch": "pc",
  "POST /api/poi/fetch": "pc",
  "GET /api/poi/query": "lan",
  "GET /api/carriers/live": "lan",
  "GET /api/old-copies": "lan",
  "POST /api/old-copies/remove": "pc",
  "GET /api/data-refresh": "lan",
  "POST /api/data-refresh": "pc",
  "GET /api/tritium": "lan",
  "GET /api/carriers/query": "lan",
  // routes/jumponiumRoutes.ts
  "GET /api/jumponium/near": "lan",
  "GET /api/guardian/near": "lan",
  // routes/stateRoutes.ts
  "GET /api/state/rev": "lan",
  "GET /api/match-detail": "lan",
  "GET /api/state": "lan",
  "GET /api/foot-scanned": "lan",
  "GET /api/journal-systems": "lan",
  // routes/serverStatusRoutes.ts
  "GET /api/apis": "lan",
  // routes/journalLogRoutes.ts
  "GET /api/journal-log": "lan",
  "GET /api/journal-log/newer": "lan",
  "GET /api/journal-log/line": "lan",
  "GET /api/journal-log/stats": "lan",
  "GET /api/engineering": "lan",
  "GET /api/engineering/data": "lan",
  "GET /api/engineering/nearest": "lan",
  "GET /api/engineering/material-bodies": "lan",
  "GET /api/engineering/material-sites": "lan",
  "GET /api/engineering/list": "lan",
  "PUT /api/engineering/list": "pc",
  "GET /api/elite-server-status/orerve": "lan",
  "GET /api/elite-server-status/edsm": "lan",
  // routes/encyclopediaRoutes.ts
  "GET /api/species-encyclopedia": "lan",
  "GET /api/encyclopedia-region": "lan",
  "POST /api/encyclopedia/card-verdicts": "lan",
  "GET /api/field-guide": "lan",
  "GET /api/encyclopedia-exomastery/:genusDir/:speciesEntryId": "lan",
  // routes/launcherRoutes.ts
  "GET /api/launcher/open-mode": "lan",
  "POST /api/launcher/open-mode": "pc",  // where the PC's launcher opens the app (owner 2026-11-13: phone is a window)
  "POST /api/launcher/lan-access": "pc",
  "GET /api/commanders": "lan",
  "POST /api/commanders/switch": "pc",
  // routes/appInfoRoutes.ts
  "GET /api/app/update": "lan",
  "POST /api/app/update/download": "pc",
  "GET /api/app/whats-new": "lan",
  "GET /api/app/diagnostics": "lan",
  "POST /api/app/whats-new/seen": "pc",
  "POST /api/app/open-update": "pc",
  // routes/feederRoutes.ts
  "GET /api/feeder/status": "lan",
  "POST /api/feeder/import-dump": "pc",
  "GET /api/feeder/import-dump/status": "pc",
  // routes/settingsRoutes.ts
  // Only the PC's launcher sends it, and the PC's screen marker starts its pitch and distance readers from it.
  "POST /api/settings/hud-prefs": "pc",
  "POST /api/settings/poll-rates": "lan",
  "GET /api/settings/collection-focus": "lan",
  "POST /api/settings/collection-focus": "lan",
  "POST /api/settings/radar-radius": "lan",
  "POST /api/settings/include-bacterium": "lan",
  "POST /api/settings/include-exploration-scan-data": "lan",
  "POST /api/settings/pranav-antal-bonus": "lan",
  "POST /api/settings/fleet-carrier-sale": "lan",
  "POST /api/settings/feeder": "lan",
  "POST /api/settings/fleet-carrier-own": "lan",
  "POST /api/settings/photo-stamp": "lan",
  "POST /api/settings/system-card-chips": "lan",
  "POST /api/settings/foot-travel-odometer": "lan",
  "POST /api/settings/exo-map-tiers": "lan",
  // routes/journalSettingsRoutes.ts
  "POST /api/settings/journal-directory": "pc",
  "POST /api/feeder/import": "pc",
  "POST /api/settings/feeder-data-directory": "pc",
  "POST /api/settings/journal-history": "lan",
  // routes/noticesRoutes.ts
  "GET /api/settings/notify": "lan",
  // The EDDN watch is the PC's (owner 2026-12-01: "Do not show on phone").
  "GET /api/eddn/finds": "pc",
  "GET /api/eddn/feed": "pc",
  // routes/eddnCollectRoutes.ts: the EDDN watch tab's collector, the PC's like the rest of the watch.
  "GET /api/eddn/collect/status": "pc",
  "GET /api/eddn/collect/rules": "pc",
  "POST /api/eddn/collect/rules": "pc",
  "POST /api/eddn/collect/rules/test": "pc",
  "POST /api/eddn/collect/rules/:id/move": "pc",
  "DELETE /api/eddn/collect/rules/:id": "pc",
  "GET /api/eddn/collect/bodies": "pc",
  "GET /api/eddn/collect/bodies/:key": "pc",
  "DELETE /api/eddn/collect/bodies": "pc",
  "DELETE /api/eddn/collect/bodies/:key": "pc",
  "GET /api/eddn/collect/codex": "pc",
  "DELETE /api/eddn/collect/codex": "pc",
  "GET /api/eddn/collect/scoreboard": "pc",
  "POST /api/settings/notify": "lan",
  "POST /api/settings/star-predictions": "lan",
  // routes/procgenRoutes.ts
  "GET /api/procgen/checks": "lan",
  "POST /api/procgen/checks/open": "pc",
  "GET /api/procgen/star": "lan",
  "POST /api/notices/read": "lan",
  "POST /api/notices/unread": "lan",
  "POST /api/notices/test": "pc",  // can show a Windows notification on the PC (owner 2026-11-13)
  "POST /api/notices/clear-read": "pc",
  // routes/communityRoutes.ts
  "GET /api/system/spansh-search": "lan",
  "POST /api/system/hydrate-from-spansh": "lan",
  "GET /api/system/edsm-search": "lan",
  "GET /api/settings/edsm-credentials": "pc",
  "POST /api/settings/edsm-credentials": "pc",
  "DELETE /api/settings/edsm-credentials": "pc",
  "POST /api/settings/edsm-auto-fetch": "pc",
  "POST /api/settings/edsm-upload": "pc",
  "POST /api/settings/edsm-live-upload": "pc",
  "POST /api/settings/edsm-catch-up": "pc",
  "POST /api/settings/edsm-catch-up-cancel": "pc",
  "POST /api/settings/canonn-upload": "pc",
  "POST /api/settings/eddn-upload": "pc",
  "POST /api/settings/edexo-api-upload": "pc",
  "POST /api/settings/lookup-backup": "pc",
  "POST /api/settings/lookup-mode": "pc",
  "POST /api/settings/contribute-prompt": "pc",
  "POST /api/system/hydrate-from-edsm": "lan",
  // routes/uiRoutes.ts
  "POST /api/ui/view-system": "lan",
  "POST /api/ui/selected-body": "lan",
  "GET /api/ui/mirror": "lan",
  "POST /api/ui/mirror": "pc",
  "POST /api/ui/open-external": "pc",
  "POST /api/settings/open-miss-log": "pc",
  // routes/exoDataRoutes.ts
  "POST /api/exo-data-alerts/fix": "pc",
  "POST /api/exobiology/reset": "pc",
  // routes/hudRoutes.ts
  "POST /api/hud-pitch": "pc",
  "POST /api/hud-target-distance": "pc",
  "GET /api/hud/next-dice": "lan", // the Next jump HUD's dice grid; the phone's HUD asks too
  "GET /api/hud/overlay": "lan",
  // The HUD's windows on the PC's screen: the phone is a window or a HUD, it does not drive the PC (owner 2026-11-13;
  // was "lan" under the 2026-11-07 rule). The PC's own windows use IPC, not these.
  "POST /api/hud/overlay/open": "pc",
  "POST /api/hud/overlay/toggle": "pc",
  "POST /api/hud/overlay/set": "pc",
  "POST /api/hud/overlay/close": "pc",
  "GET /api/hud/layout": "lan",
  "POST /api/hud/layout": "pc",
  "POST /api/hud/visibility": "pc",
  // routes/backupRoutes.ts
  "GET /api/backup/status": "pc",
  "POST /api/backup/run": "pc",
  "POST /api/backup/settings": "pc",
  "POST /api/backup/open-folder": "pc",
  "GET /api/backup/folder-check": "pc",
  "GET /api/backup/list": "pc",
  "POST /api/backup/restore": "pc",
  "POST /api/backup/restore-missing": "pc",
  // routes/bookmarksRoutes.ts
  "GET /api/bookmarks": "lan",
  "POST /api/bookmarks": "lan",
  "DELETE /api/bookmarks/:id": "pc",
  // routes/greenGiantRoutes.ts
  "POST /api/ggg/mark": "lan",
  // routes/recordsRoutes.ts
  "GET /api/records": "lan",
  "POST /api/records/fetch-galactic": "lan",
  // routes/exomasteryRoutes.ts
  "GET /api/visited-cache": "lan",
  "POST /api/visited-cache/import": "pc",
  "POST /api/visited-cache/remove": "pc",
  "GET /api/exomastery/export": "lan",
  "GET /api/exomastery/shared": "lan",
  "POST /api/exomastery/open-shared-folder": "pc",
  "POST /api/exomastery/reload": "lan",
};

# Notice, credits and third-party material

EDEXO's source code (EDEXO-Compare until 1.3.0) is licensed under the PolyForm Noncommercial License 1.0.0 with two additional
permissions (streams and videos; donations without paywalls), since 1.3.0 — see [LICENSE](LICENSE); releases up to
1.2.20 were MIT and stay so. The data is CC BY-NC-SA 3.0 ([`data/LICENSE-DATA.txt`](data/LICENSE-DATA.txt)).
**Neither covers the species photographs, and neither covers Elite Dangerous game content.** See "Species
photographs" below, which is the part still being resolved.

---

## Standing on other people's work

This project would not exist without these communities, none of which are affiliated with it and none
of which have endorsed it.

### Spansh — [spansh.co.uk](https://spansh.co.uk)

Where this project started. Spansh's Exomastery planning dumps showed that "which species can live on
this body" is a question data can answer; they were the project's first data and, for its first months,
its only data. Since 1.4.0 the species profiles are built from every sighting in the EDDN archive (below)
and the older Exomastery and EDDN sightings it lacked, each with its body's record from Spansh's galaxy
dump; Bark Mounds, Amphora Plant and Crystalline Shards, each the only species of its genus, also count
every body whose DSS genus list in Spansh's galaxy dump names that genus (7,449 more sightings), and the
genus chances (`data/exomastery/genus-prior.json`) are counted from the DSS genus lists of the 2.8 million
bio bodies in Spansh's galaxy dump. (Since October 2026 the predictions are measured against a year of
EDDN finds, below.) The list of
systems Frontier populated, which the app ships to tell the Bubble from player colonies, comes from
Spansh's system search (`is_colonised`); `scripts/build-developer-systems.mjs` rebuilds it. The galaxy
map's star and body filters read `data/galaxy/system-traits.bin.gz`, each system's star classes and
planet types from Spansh's galaxy dump (`scripts/build-system-traits.ts`; downloaded with the galaxy
index from the `galaxy-index` release). Since 1.2.16 the galaxy map's stations (`stations.bin`, from Spansh's
`galaxy_stations.json.gz`: names, types, pads, services) and the neutron route planner's neutron stars
(`neutrons.bin`, from Spansh's galaxy dump, each with its nearest scoopable star) and the Laboratory bodies
(`laboratory.bin`: the top 1 % of landable bodies for each of the thirteen FSD injection and AFM refill
elements, from the materials in Spansh's galaxy dump) are built from Spansh's dumps too and downloaded from the
same release. Since 1.4.5 `data/boxel/main-giants.bin` lists the systems whose main star is a giant or supergiant
(262,943, from Spansh's galaxy dump), so the galaxy cards can name the giant the star-class index files under its
letter. Since 1.4.12 `data/boxel/second-neutrons.json.gz` lists the systems with a neutron star as a second star
within 500 ls of arrival (23,608, from Spansh's galaxy dump), for the neutron route planner.
Since 1.4.7 `data/engineering/stations.json` lists the stations with a material trader or a technology
broker (stations still being built left out) and the engineers' systems, from Spansh's `galaxy_stations.json.gz`;
which kind each trader and broker is comes from the station's economies, checked against the owner's own trades.

### EDSM — [edsm.net](https://edsm.net)

EDSM's data may be reused with credit, for non-commercial use (the same terms as EDAstro's); this project credits
it here and is non-commercial (see [LICENSE](LICENSE)).

Body records: gravity, temperature, pressure, atmosphere, volcanism and orbital geometry for the
bodies in the corpus, plus the system coordinates that place them. Queried through the public API at
one request per 1.5 s and cached, so a re-run costs EDSM nothing.

Codex data provided by EDSM: `data/codex/edsm-codex-regions.json` (the Encyclopedia's Codex map) is
drawn from EDSM's nightly codex dump (16.2 million sightings, 2018–2026) — per galactic region, a few
systems covering every codex entry EDSM has there, with the entries it has for each. The same dump,
matched against Spansh's bodies, is how the plant colour rules were checked on 119,657 bodies.
`data/rarity/species-rarity.json` is from the same dump: per species, how many systems EDSM's codex
has it in, galaxy-wide and per region — the rarity tiers and the region check read it.
`src/shared/alienSites.ts` (the galaxy map's Guardian and Thargoid site layers) is from the same dump too: the
systems its Guardian and Thargoid codex entries were reported in, with their coordinates.

### EDAstro — [edastro.com](https://edastro.com), by CMDR Orvidius

EDAstro's content is licensed under [CC BY-NC-SA 3.0](https://creativecommons.org/licenses/by-nc-sa/3.0/).
Part of this project's data is derived from it, which is why the project's data carries the same
licence ([`data/LICENSE-DATA.txt`](data/LICENSE-DATA.txt)). The EDAstro-derived files:

- `data/exomastery/region-species.json` — how often each species is recorded per region, from
  EDAstro's `codex-data.csv`;
- `data/exomastery/sector-map.json` — sector names from EDAstro's sector list;
- `data/exomastery/spatial-catalogue.json` — nebula coordinates (`nebulae-coordinates.csv`) and
  Guardian sites (`edsmPOI.csv`); its planetary nebulae (from 1.4.6) also mark those systems on the
  System card, the HUD, the route, the Boxels table and the galaxy map's Planetary nebulae layer;
- `data/rarity/extra/edastro-codex-*.json` — the species–system pairs EDSM's dump does not have,
  added to the rarity counts;
- `data/rarity/body-share.json` — the rarity tiers, from the Spansh galaxy dump's bodies with EDSM's
  and EDAstro's codex;
- `src/shared/nspModelData.ts` — region and star-type averages for the phenomena prediction;
- `data/boxel/boxel-helium.bin` — the boxels whose gas giants read 29.5 % helium or more, from
  EDAstro's `metallicity.csv`; and the helium-rich shares in `src/shared/heliumRich.ts`, measured on
  the same file;
- `data/boxel/boxel-metal-he.bin` and `src/shared/metallicityHeTable.ts` — each mass code a, f, g and h
  boxel's gas giant helium (the mean of its systems' lowest), and per helium band what such boxels' systems hold,
  from EDAstro's `metallicity.csv` (the boxel's metallicity where its stars cannot show it);
- `data/boxel/h-boxels.bin` — each sector's h boxel, its highest system number taken from EDAstro's
  `sector-list-H-mass.csv` where that is higher than Spansh's (the rest from Spansh's galaxy dump);
- `data/galaxy/bio-index.bin` — the galaxy map's index of systems with recorded biology: the species
  EDAstro's `codex-data.csv` has in each system, joined with the systems Spansh's galaxy dump shows
  with biological signals (a separate download from the app's `galaxy-index` release; not in this
  repository);
- `data/exomastery/genus-body-split.json` — per Sinuous Tubers and Brain Tree species, counts of
  planet type, volcanism, temperature band and atmosphere on the Spansh galaxy dump's bodies where
  EDSM's and EDAstro's codex log exactly one species of the genus in the system;
- `data/codex/variant-region-systems.json` (from 1.2.19) — per biological colour variant, how many systems
  have it logged, galaxy-wide and per region, counted from EDAstro's `codex-data.csv`;
- `data/codex/variant-sites/*.json.gz` (from 1.2.19, one file per region) — per region and colour variant, systems EDAstro's
  `codex-data.csv` lists for it (names and coordinates): all of them for the rarer ones, else one per 1,000 ly cube
  where it is logged most;
- `data/exomastery/genus-prior.json` — how often each genus is found on bodies of each planet type,
  signal count, atmosphere, temperature band, pressure band, gravity band, host star class and volcanism,
  counted from the DSS genus lists in the Spansh galaxy dump;
- `data/exomastery/genus-model.json` — how likely each genus is on a body with these measurements, stars, orbit and
  place, fitted on the same DSS genus lists.

Releases 1.1.0 to 1.2.7 shipped these under the MIT notice by mistake; they were always under
CC BY-NC-SA 3.0. Data the app downloads from EDAstro on the user's machine (phenomena, carriers,
points of interest, galactic records) stays EDAstro's and is not part of any release.

### EDDN — the Elite Dangerous Data Network ([EDCD](https://github.com/EDCD/EDDN))

Species sightings that commanders' tools send to EDDN (organic scans and codex entries), recorded by
the owner's own listener and added to the corpus the species profiles are built from (2026-10-01:
4,743 sightings across 89 species). EDDN is a live stream for players to share game data with tools;
it carries no licence of its own. Thanks to every commander and tool author who uploads.

### EDDN archive — [EDGalaxyData](https://edgalaxydata.space/EDDN/), by CMDR Bravada Cadelanne

A day-by-day archive of the messages EDDN relays, kept since 2017 and free to download — EDGalaxyData,
run by CMDR Bravada Cadelanne ([EDCodex entry](https://edcodex.info/?m=tools&entry=491)). No licence or
terms are stated for it. This project uses it for research: a year of scans, codex entries, FSS body
signals and organic scans (2025-10 to 2026-10) to check the green gas giant catalogue and the species
predictions against other commanders' finds, with each body's conditions. Since 1.4.0 the species
profiles themselves (`data/species/*/exomastery/`), `data/exomastery/body-type-prior.json` and
`species-prevalence.json` are built from it. The app also ships
tables measured on it: `data/exomastery/eddn-temperature-range.json` (the temperatures each species really
reaches), `colour-star-never.json` (colour stars a species is never found under), `measured-exclusions.json`
(conditions a species is never found in), `outlier-register.json` and the Encyclopedia's bands
(`species-bands.json`), and `data/boxel/boxel-replaced.bin` (the boxels whose scanned heavy arrival stars show
that they are replaced by small ones, which the Boxels screen reads for the boxels round them). Anything derived from it
that this project ships is part of the project's data and is under the data licence (CC BY-NC-SA 3.0,
[`data/LICENSE-DATA.txt`](data/LICENSE-DATA.txt)), unless CMDR Bravada Cadelanne states other terms,
in which case theirs apply. Thank you for keeping it running.

### Canonn Research Group — [canonn.science](https://canonn.science)

The app can send your discoveries to Canonn's research archive, off unless you switch it on. This
project did not start from Canonn — it started from Spansh's dumps, and its developer came across Canonn
much later — and its species rules do not come from Canonn's published conditions. Two things of
Canonn's were used afterwards as a check: its Bioforge figures, against the Bacterium tela rule, and its
codex reference list, when the colour variants' names were rebuilt from the game's own codex in
September 2026. Thank you for both.

### ED-DSN — [ed-dsn.net](https://ed-dsn.net)

The species photographs. Commanders flew to these places, landed, and photographed the organism, and
that is not a small thing to have done ninety-seven times.

The colour-variant tables in `data/species/eddsn-colour-variants.json` were transcribed from the same
site — which species reads its colour off the parent star and which off a material on the body, and
what each key maps to. Community knowledge rather than a proprietary dataset, and checked against
this commander's own journals before it was wired in, but ED-DSN is where it was read from and typing
several hundred rows by hand was the alternative.

Credited by link to the network rather than by commander name, at ED-DSN's request and ours: the
photographs were taken on an expedition years ago and a significant number of those commanders can no
longer be reached, so naming some and not others would be worse than naming none.

### edGGG — [ed-ggg.github.io/edggg](https://ed-ggg.github.io/edggg/), by CMDR Arcanic

The catalogue of green gas giants (`src/shared/gggCatalogue.ts`) and the cloud-ladder method the app follows are
edGGG's, included with credit under their author's terms (also named in `data/LICENSE-DATA.txt`).

### ED-Procgen_ID64-XYZ — [github.com/Intergalactic-Astronomical-Union/ED-Procgen_ID64-XYZ](https://github.com/Intergalactic-Astronomical-Union/ED-Procgen_ID64-XYZ)

The predicted system positions of the Boxels screen (`src/shared/stellarPlacement.ts`) follow rules this project
published: the hash and the number generator a system's place is rolled with, which roll decides what, and the
order of the re-rolls, worked out by its author from EDSM and Spansh data. It was used as the reference for those
rules. None of its source is in EDEXO (it is GPL-3.0; EDEXO is not): the code here was written from the rules and
from this project's own measurements on Spansh's galaxy dump, and is tested against real system positions.

The predicted arrival star of a system nobody has recorded (`src/shared/stellarClass.ts`) is rolled on the same
dice. What those rolls do to the star (its birth mass, the factor on its temperature, the class limits, the
system's age and what the star is at that age) was measured by this project on the star scans commanders sent to
EDDN over one year and on Spansh's galaxy dump; the temperature per birth mass
(`src/shared/stellarBaseTemperature.ts`) is a table of middle values from those EDDN scans, and the main-sequence
lengths young systems are rolled with (`src/shared/stellarYoungModulus.ts`) were read off them. It is tested
against real stars in Spansh's dump and in those scans.

### Catalogue systems — the Intergalactic Astronomical Union's publications ([github.com/Intergalactic-Astronomical-Union/publications](https://github.com/Intergalactic-Astronomical-Union/publications))

`data/boxel/boxel-catalogue.bin` holds the address and position of 143,105 catalogue systems (real stars such as
FF Aquilae B, which hold a system number in their boxel), taken from the `catalog_systems.csv` this project
published into the public domain (Unlicense). The predicted boxel positions place the systems after a catalogue
star from where it really is (`src/server/boxelCatalogue.ts`). Credit is given though none is required.

### Ship outlines — the HUD's Ship section

The ships seen from above (`src/shared/shipOutlines.ts`) are simplified silhouettes traced from other
people's drawings, and where each module sits comes from the same places:

- **ED Ship Chart** by Simon Janich (version 2.3, 2017, the to-scale chart of every ship from above,
  posted on the Frontier forums; its ship images are Frontier's, used there with Frontier's
  permission): the outlines of the 31 ships it shows.
- **Elite Dangerous Ship Anatomy (EDSA)** — [siriuscorp.cc/edsa](https://siriuscorp.cc/edsa/), first
  published at teall.info: the outlines of twelve newer ships, and where the hardpoints, utility
  mounts and core modules sit on 43 ships.
- **[coriolis-data](https://github.com/EDCD/coriolis-data)** (EDCD) and **[Inara](https://inara.cz)**:
  the slot layout of the six newest ships, whose outlines were traced from pictures and whose module
  positions are estimated.

The ships' vehicles (`src/shared/vehicleOutlines.ts`, from 1.3.1): the six ship-launched fighters are
traced from the **EDSA** blueprints as well; the SRV Scarab is measured on a fan-made blueprint's top
view (elite-dangerous-blog.co.uk), and the SRV Scorpion on the game's own radar icon; the Rhino and the
Nomad have no top view anywhere and are approximated from a screenshot.

Only the outline and a set of points are kept; no image from any of them ships with the app.

### Engineering data — the Engineering tab (from 1.4.7) and the Laboratory

`data/engineering/engineering.json` and `data/engineering/shipstats.json` are compiled from these, each read as
data at a fixed version; the game data in all of them is Frontier's:

- **[EDSY](https://github.com/taleden/EDSY)** by taleden (CC BY-NC 4.0; Frontier's game data used with
  Frontier's permission): materials, blueprints with their materials and modifier ranges per grade,
  experimental effects, module types and the modules' journal names; and (`shipstats.json`) each ship's hull
  values and each module's base values, from which the build comparison works out shields, armour, damage per
  second, speed and power (the arithmetic is EDEXO's own); and each ship's slots with their sizes
  (`src/shared/shipSlots.ts`).
- **[coriolis-data](https://github.com/EDCD/coriolis-data)** (EDCD, MIT): which engineers offer a
  blueprint, per module and grade.
- **[EDDI](https://github.com/EDCD/EDDI)** (EDCD, Apache-2.0): the engineers' systems, bases and bodies.
- **[FDevIDs](https://github.com/EDCD/FDevIDs)** (EDCD): material grades, the engineers' ids and the
  on-foot items' names.
- **[EDEngineer](https://github.com/msarilar/EDEngineer)** by msarilar (MIT): synthesis recipes,
  technology broker unlocks, engineer unlock steps and on-foot modifications. The Laboratory's Guardian
  recipes (`src/shared/guardianTech.ts`, since 1.3.7) come from it too.

`data/engineering/material-sites.json` (the shopping list's known sites, from 1.4.7) lists fixed places where
community guides farm engineering materials, compiled as facts (place, body, which materials) from the
**[Elite Dangerous Fandom wiki](https://elite-dangerous.fandom.com/)**, the
**[AXI wiki](https://wiki.antixenoinitiative.com/)**, **[Canonn](https://canonn.science/)** and player guides;
each site names the pages read. System coordinates are from **[EDSM](https://www.edsm.net/)**. No text is copied.

The frame shift drive constants (`src/shared/fsdDrives.ts`) are as published in
**[ed-odyssey-materials-helper](https://github.com/jixxed/ed-odyssey-materials-helper)** by jixxed (MIT).

---

## Species photographs

`data/species/<genus>/<genus>_photos/` holds 241 images of Elite Dangerous exobiology (each also
present as a cropped card, a thumbnail and a blurred backdrop, so 964 files). **237 of them were contributed by commanders
of the Bahuckel clan, by The Stellar Exobiologists Guild and by CMDR Nimblor [TSEG]**; the remaining 4 are sourced from the ED-DSN community, are **not covered by
this project's licences** and are not this project's to sublicense.

### Telling them apart, in the app and on disk

**Every photograph the app displays carries a credit, and the credit says which of the two it is.**
There is no unlabelled image.

| what you see under the photograph                              | what it means                                                                                                                                                                                                                                      |
| -------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| **`Photo by Bahuckel — CMDR <name>`**                          | Contributed. That commander took it themselves, in their own game, and gave it to this project knowingly — either the project owner's own, or a commander who photographed a species for the project or offered an existing shot in support of it. |
| **`Photo by Stellar Exobiologists Guild`**                     | Contributed by the guild, whose commanders took them in their own game and gave them to this project knowingly.                                                                                                                                    |
| **`Photo from: https://ed-dsn.net/ and its respective owner`** | Sourced from the ED-DSN community. Not this project's, not under its licences, and here with ED-DSN's agreement while replacements are photographed.                                                                                                              |

A named commander under an image is therefore a positive statement about where it came from and that
its author agreed to it being here. The ED-DSN line is the standing default, applied to anything not
named in the manifest, so an image can never be silently treated as contributed.

The contributed photographs are listed in `data/species/photo-credits.json`, which names the
commander against each file:

| commander                                     | images |
| --------------------------------------------- | ------ |
| Bahuckel — CMDR FALrenica (the project owner) | 178    |
| Bahuckel — CMDR PhoEniXDFA                    | 7      |
| Stellar Exobiologists Guild                   | 5      |
| CMDR Nimblor [TSEG]                           | 33     |

Each contributor took the photographs themselves and gave them to this project knowingly. That is
the difference from the ED-DSN set below, and it is the whole reason the manifest exists: an image
credited to the wrong person is the one mistake this area of the project cannot make.

These replace the ED-DSN images, which are there mainly as placeholders. Anything not listed in the
manifest is ED-DSN's and carries the standing credit below. **Once a species has a contributed
photograph, ED-DSN's of that same species is removed from the tree** — 85 were retired this way — so
the borrowed images shrink as contributed ones arrive. They are also **variant** photographs — the
exact colour a body grows — which is what lets a card show the plant you are about to walk up to
rather than one of its siblings.

Two rights sit in each image and neither belongs to this project:

- the game artwork, which is Frontier Developments';
- the capture itself, which belongs to the commander who took it.

### What has and has not been agreed

ED-DSN's owner was asked directly, told what the images are used for, and **agreed that this project
may keep them for now**, until replacements exist. That is the agreement of the network that
curates them, and it is what this project has.

It is deliberately not described as a licence. The photographs were taken on an expedition years ago
and a significant number of those commanders are no longer reachable, so most of the individual
authors have neither granted nor refused anything — and nobody else can grant it for them. The images
are therefore here with the curator's agreement and without the authors', which is stated plainly
rather than papered over.

### They are being replaced

ED-DSN and this project are organising an expedition to photograph each species afresh, with
commanders who agree up front that their images may be used here. Those images will replace the ones
in this folder. Until then these stand in.

**If any rights holder would prefer their image not be here, it will be removed on request** — open
an issue or contact the maintainer, and no justification is needed.

## Elite Dangerous

Elite Dangerous is © Frontier Developments plc. Elite Dangerous, its logos, artwork, game content and
the names of the species catalogued here are Frontier's property, used here as fan work under
Frontier's fan-content terms. This project is not affiliated with, endorsed by, or connected to
Frontier Developments.

## Galaxy picture

The Milky Way behind the galaxy map and the Classic map (`data/galaxy/milkyway-4096.jpg`, and the 3D
clouds made from it) is a reduced copy of the galaxy map by **zannyuk**, made entirely of in-game screenshots and
shared on [r/EliteDangerous](https://www.reddit.com/r/EliteDangerous/comments/4b95yy/65k_resolution_galaxy_map_made_entirely_of_ingame/) for anyone to use ("I'm sharing with all in case others want to do the same, so
feel free"). It shows Frontier's galaxy; see Elite Dangerous above.

## Galaxy region data

`data/exomastery/region-map.json` is from
[EliteDangerousRegionMap](https://github.com/klightspeed/EliteDangerousRegionMap) by Ben Peddell,
redistributed under its MIT licence — full text in `data/exomastery/region-map.LICENSE.txt`.

## The EDEXO browser's blocking

The desktop app ships `resources/edexo/browser-adblock.cjs`, a bundle of Ghostery's
[adblocker](https://github.com/ghostery/adblocker) (`@ghostery/adblocker`, `-content`,
`-extended-selectors`, `@ghostery/url-parser`) and its `@remusao/*` helpers, all **MPL-2.0**, unmodified;
their source is at that link and on npm, and the MPL-2.0 text is at
[mozilla.org/MPL/2.0](https://www.mozilla.org/MPL/2.0/). It also contains `tldts-experimental` (MIT).

The filter lists are not shipped: the browser downloads them from their publishers when it is first
opened — [EasyList and EasyPrivacy](https://easylist.to) (GPL-3.0 / CC BY-SA 3.0),
[uBlock Origin's lists](https://github.com/uBlockOrigin/uAssets) (GPL-3.0), and uBlock Origin's scriptlet
library as Ghostery packages it (GPL-3.0). This project is not affiliated with any of them.

## Runtime dependencies

Bundled into the application (their licence notices travel with it):

- the server: `express` and its dependencies (MIT), `ws` (MIT), `sql.js` (MIT; its `sql-wasm.wasm` ships beside
  it), and the browser's blocking bundle above;
- the app's pages: React, `react-dom` and `scheduler` (MIT), three.js (MIT), Radix UI primitives and Floating UI
  (MIT), Lucide icons (`lucide-react`, ISC), `html-to-image` (MIT), and the CSS Tailwind generates (MIT).

Nothing else in `package.json` is redistributed: the rest are build and test tools.

Exploration credits follow MattG's published exploration formulae
([Frontier forums](https://forums.frontier.co.uk/threads/exploration-value-formulae.232000/)); EDMC Pioneer's figures
were used only to confirm the results, none of its code is included.

Also derived and shipped: EDCD's FDevIDs commodity table (`scripts/commodity.fdevids.csv`, compiled into the
Colonize commodity list), and the Spansh-derived galaxy files the app downloads (`finder.bin`, `jumponium.bin.gz`, the
galaxy index; see Spansh above). The EDEXO typeface in `public/fonts` is the project's own.

# EDEXO

Companion app for Elite Dangerous that predicts the exobiology on a planet from an FSS scan alone.

It reads your local journal folder, merges every `Journal.*.log` into one picture of the galaxy you
have visited, and — for any body with a biological signal — narrows the codex down to the species
that can actually live there, with payout ranges, first-footfall tracking, a system map and a
species encyclopedia.

It also predicts the systems nobody has flown. A boxel's systems are placed and given their stars by
dice rolled from each system's address, and EDEXO follows those rules: where an unflown system sits, what its
arrival star is (and whether you can scoop it), how many bodies and gas giants it likely holds, its chance of
biology, and a likely helium-rich gas giant — each marked ≈ with how often such predictions hold. The same
predictions plan neutron routes through stars nobody has logged and list first-discovery Wolf-Rayets across the
galaxy.

Since 1.3.0 it also does colonisation: **Colonize** follows your construction sites from the journal and plans the
hauling (where to buy, trip by trip), with a HUD section and a read-only phone view. The app was called
EDEXO-Compare until 1.3.0; "Compare" is now its exobiology half.

Made by Bahuckel (CMDR FALrenica). Not affiliated with Frontier Developments.

Questions, ideas or a bug to report: **[join the EDEXO Discord](https://discord.gg/qeNHMGNkre)**, or
[open an issue](https://github.com/bahuckel/EDEXO/issues).

## Download

Windows x64, no installer. Nothing is written to Program Files and nothing is registered with
Windows; everything the app saves lives in `%LOCALAPPDATA%\ED Exo Compare\`.

|                                                                                                                |                                                                       |
| -------------------------------------------------------------------------------------------------------------- | --------------------------------------------------------------------- |
| **[Portable — one file](https://github.com/bahuckel/EDEXO/releases/download/v1.4.12/EDExoCompare.exe)** | Download and run. Unpacks itself somewhere temporary each time.       |
| **[Program folder — .zip](https://github.com/bahuckel/EDEXO/releases/tag/v1.4.12-zip)**                 | Extract and keep. Starts faster, and includes the two console builds. |

Both are the same version and the same code — [all releases](https://github.com/bahuckel/EDEXO/releases).

The galaxy map's data is a separate download, offered by the map the first time you open it and left
in place by updates: the index (every system with recorded biology, from EDAstro's codex data, about
260 MB), the stations (15.6 MB), the neutron stars for the route planner (43 MB) and the galaxy's
richest Laboratory bodies (jumponium and AFM refill materials, 55 MB), with one button that fetches whatever is
missing or newer. The colonisation candidate search has its own (150 MB), fetched from inside its tab.

Windows will say the publisher is unrecognised: the executable is not code-signed, so SmartScreen does
not know it. "More info" → "Run anyway". GitHub shows each release file's SHA-256 digest, to check a download
against.

### Linux — ![Tested on WSL Ubuntu](https://img.shields.io/badge/Linux-tested%20on%20WSL%20Ubuntu-yellowgreen)

**The AppImage has been tested on Ubuntu under WSL:** the launcher, the update check and the app window run,
it finds a Proton journal folder and serves the app on Ubuntu 24.04. It has not been tried on a Linux desktop of
its own with the game running, so the HUD windows have not been seen over the game yet. If you try it, an issue
saying what worked and what did not — distro, desktop, X11 or Wayland — is the most useful thing you can send.

|                                                                                                                                         |                                                                                          |
| --------------------------------------------------------------------------------------------------------------------------------------- | ---------------------------------------------------------------------------------------- |
| **[AppImage — launcher + HUD](https://github.com/bahuckel/EDEXO/releases/download/v1.4.12-zip/EDExoCompare-1.4.12-x86_64.AppImage)** | The same app as on Windows: launcher window, tray, HUD overlays. One file, x86_64.       |
| **[Browser build — .tar.gz](https://github.com/bahuckel/EDEXO/releases/download/v1.4.12-zip/EDExoCompare-1.4.12-linux-x64.tar.gz)** | No Electron. The app and the HUD pages open in your browser. For anything the AppImage cannot run on. |

**AppImage:** `chmod +x EDExoCompare-1.4.12-x86_64.AppImage`, then run it. From 1.4.7 it carries its own FUSE
library, so the old libfuse2 package is no longer needed; it uses the FUSE mount tool most desktops already have
(package `fuse3`). If it says FUSE is missing, install `fuse3` with your distro's package manager, or run
`./EDExoCompare-1.4.12-x86_64.AppImage --appimage-extract-and-run`.

On start the launcher checks your desktop and lists anything the HUD needs that is missing, with the
install command for your distro: XWayland on a Wayland session, a compositor on a bare window
manager (the HUD is see-through only with one), the AppIndicator extension for the tray on GNOME.

**If the AppImage closes at start** (seen on Wayland with a hybrid NVIDIA laptop: the graphics process
crashes, exit code 139): from 1.3.0 the app notices, turns **Hardware acceleration** off in the launcher's Settings
and starts again by itself; tick it to try the graphics card again later. If it still closes, start it
once with the graphics card off:

```bash
./EDExoCompare-1.4.12-x86_64.AppImage --disable-gpu --disable-gpu-sandbox
```

or set `EDEXO_SAFE_GRAPHICS=1` to keep it off. Without the graphics card the 3D galaxy map draws in
software (slower); the Classic map is unaffected.

**Browser build:** `tar xzf EDExoCompare-1.4.12-linux-x64.tar.gz`, then `./edexo-client.sh` in the
folder it makes. Its `README.txt` has the rest.

**Both:** the journals are found inside the game's Proton or Wine prefix — every Steam library
(native, Flatpak, Snap), Heroic and Lutris. Settings live in `~/.config/edexo-compare`. Run Elite
in **Borderless**: nothing can draw over an exclusive fullscreen game.

**Steam Deck:** in Gaming Mode the Deck's compositor (gamescope) shows one window, the game, so the
HUD windows cannot appear over it. Open the HUD in a browser on a phone or a second screen instead:
start the app in server mode (`./edexo-server.sh` in the browser build) and open
`/hud-overlay.html` at the address the launcher lists under **Settings → Network settings → LAN**. In Desktop
Mode it behaves like any Linux desktop.

## What it tells you

**Which body to fly to.** _Worth the trip?_ ranks every body in the system by expected value —
Σ chance × payout × first-footfall multiplier — alongside how many minutes on the ground it will
cost. Both timings are measured from your own journal, not guessed: approach and landing, and one
sampling run per genus.

**How likely each species is.** _Chance here_ is a calibrated probability, not a resemblance score.
It is built from how often a species has actually been recorded at this gravity, temperature,
pressure, planet class, atmosphere and host star, weighted by how common it is. Which genera are there
comes from the DSS lists of 2.8 million mapped bodies, read with everything the scans say: the star's age,
how far a moon is from its planet, the gases, the crust and the place in the galaxy. The chances of a body
add up to its signals. Checked on 372,812 bodies other commanders logged on EDDN, where every species on the
body is known (before a DSS): rows it calls 90–100 % turn up 99.9 % of the time, rows under 10 % 1.7 %.

**Which species, once you have mapped it.** After a DSS names the genus, the same posterior
renormalises inside that genus to say which of its species you are looking at, weighed per genus so it
is no surer than the data (1.4.1: rows called 65–80 % after a DSS turn up 73 % of the time).

**What you have not logged before.** A badge marks species new to your codex.

**What is left to find.** Achievements count every colour variant in your codex (a comp scan or a
first sample is enough), galaxy-wide and region by region, with Bronze, Silver and Gold steps — plus
stars, worlds and points of interest to visit in each region. Track one and its plants are marked in the
app and in the HUD.

**Where to go next.** The galaxy map (the galaxy icon in the top bar) draws all 5.4 million systems
with recorded biology in 3D, grouped by region, sector and neighbourhood, with your own systems on
top. Set a floor — _Worth ≥_ 50 M, say — and **Next target** flies to the nearest system above it that
you have not mapped or sampled, and copies its name to paste into the game's galaxy map; **Plan**
picks up to 20 more, each the nearest to the last, and visits them in the shortest order it finds —
back to where you started, if you tick **Back to start**. **NavRoute** lists every system on the
routes you plot in the game with its star class, to find neutron stars, Wolf-Rayets or black holes
along the way and check which EDSM does not know. Values there are the recorded species at 1×: those
systems come from other commanders' records, so first footfall is most likely gone. Without WebGL the
2D Classic map opens instead.

**What a system nobody has flown holds.** The **Boxels** screen predicts every unflown system of a boxel
from its address: its position (exact for 99.5–100 % once the boxel's kind is known, mass codes a to h), its
arrival star (the class, right for 94–99.6 % of main-sequence stars, or what the star has become by the system's
age; in f to h the odds of Wolf-Rayet, Herbig, black hole and the rest), a scoop dot (stars it marks scoopable
were scoopable 99 % of the time on other commanders' scans), what systems like it hold (planets in about two of
three, ≈ 15 bodies when there are some — about a third have none — by its main star where known or predicted; a gas
giant in 38 %; from 7.36 million fully scanned systems of the EDDN year), sharpened by the boxel's systems you
scanned, and a helium-rich gas giant where the boxel's gas giants read enough helium (EDAstro's data for 85,000
boxels, or your own scans). Every system you visit is checked against what would have been predicted before you
arrived: on the developer's journals, 94.2 % of 4,424 arrival stars.

**Where it was wrong.** Every species you find that the app failed to offer is written to a local
miss log, and that log is read, not just recorded: it is how most gates were corrected. On the developer's
own 764 confirmed finds the panel now lists every one before a DSS.

**On a second screen.** Open `?screen=triage` on a phone or tablet for a read-only triage view that
updates as you jump. In the desktop app, turn on **LAN access** in Network settings first.

**Backups.** **Settings → Backups** in the launcher zips your journals, the app's own data (settings, on-foot
scans, surface marks, the miss log) and your exomastery and codex downloads — when you leave the game,
on a timer, or when you ask. Every backup is complete; unchanged files are copied from the one before,
so it stays quick. The cockpit HUD's logs stay out, its settings are in. A backup that fails is tried again after an
hour, then after two, and so on. Saved browser passwords stay out (they can be read on this PC only). Choose a folder on another drive, a USB drive or a synced folder: the launcher warns
in red when the folder shares a partition with your journals, and in yellow when it shares the physical
drive. A restore never overwrites: app data goes back at the next start with the replaced files set
aside, and journals go into a folder you pick.

## Everything in it

A map of the app, screen by screen. Most of it is on by default; anything that sends data anywhere is
off until you turn it on.

### The main screen

- **Header**: the system you are in and its region, whether you honked, whether you are the first
  to visit, its star types, what your unsold exploration and exobiology data is worth (as Universal
  Cartographics pays it: the honk, +30 % for mapped bodies, the gas giant classes, an optional fleet
  carrier sale at -25 % or -15 % on your own, and the Pranav Antal bonus; a system the game left out of a sale
  can be marked sold), and whether every body is FSS'd. Behind it is a 3D landscape of the place you are at, in the
  real colours of its star, air and ground, with the plants that grow there; right-click it to copy or save it.
- **Route line**: jumps before you must refuel and the light years left on the plot, with fuel
  costed by your drive's own law (learned from your jumps) and a bar for how long the tank lasts.
  The route strip shows one refuel pump: yellow on the last system the tank reaches when it is
  scoopable, blinking red on the last scoopable star before it when it is not (skip that one and the
  tank runs dry with nowhere to scoop), a red "!" when none is in reach.
- **Next boxel**: the best unflown boxel within 500 ly by first-footfall credits per jump, asked
  again on every jump; a click opens it in the galaxy map.
- **Neutron route** card while you fly one, and a red **⚠ FSD** card when the drive is under 80 %.
- **Body tabs**: every body with biological signals, switched when you target one in the game, plus
  AutoScanned bodies that still want an FSS. Marks for a species missing from your codex (CX) and a
  first codex entry for the region (FCX). In system order, by value, by name, nearest first, or as the
  Scan route flies them: one choice for every window, the phone and the HUD's Exo bodies, also with Compare closed.
  With **+ Notable** on, bodies worth a look without plants stand among them, marked NOTABLE.
- **Body facts**: class, atmosphere and pressure, gravity, temperature, distance from arrival,
  volcanism and its geological signal count, and the jumponium and AFM refill materials in its crust.
- **Payout**: the least and most the body should pay, the x5 first-footfall bonus, and what you have
  already confirmed on foot or by composition scan. Beside it, the body's **expected value** (each listed
  species' chance x its price, one species per genus; what a further kind of Anemone or Brain Tree would add stands below
  it, not counted in), with a _DSS first_ tag when most of it rests on one
  unlikely species a DSS would settle; the body tabs can be ordered by it.
- **Candidates**: each species with its chance, payout, rarity and codex marks, and on a body you come back to which
  plants you finished and sold there; _Why this chance_
  says what the percentage is made of and how often rows at that chance came true on a year of EDDN
  finds; an _Unknown plant_ row when a signal is left unfilled; Thargoid sites with their Vista prices;
  `[CODEX FIRST]` for a colour nobody has logged in the region; `[RARE]` (and a notice) for a colour
  logged in 10 systems or fewer galaxy-wide (EDAstro's codex); a _worth sampling_ marker where the data
  needs more finds.
- **Simple look** (the switch above the bodies, or Shift+L): only the system's bodies with biology, a card each with
  its facts and, by genus, the likeliest species with their chance and value; a body's name opens it in the full
  screen (**Advanced look**, the default).

### Screens

They open as tabs (Ctrl+Tab, Ctrl+W, drag a tab out into its own window, Shift+F1 / Shift+F2 from the
game) or as pop-ups if Tab view is off. The lists measure from where you are now, so their distances move with
every jump, and the map pin beside a system's name shows it on the galaxy map.

- **My discoveries**: every species (on foot or by composition scan), body, system and star in your journals, sortable and filterable
  (body features such as small bodies, fast orbits, shepherd moons; stars that almost touch, systems that share one
  position; each system's metallicity and helium, its own or its boxel's), as a list or cards, with CSV export.
- **Unfinished business**: the biology you left behind and what it was worth; your last list is there at once while
  a newer one is made.
- **System map**: every body by class with orbits, rings and moons (a scanned planet's rings at their real spacing,
  coloured by class), stars with their spots, coronas and jets, a giant the larger the larger it really is, asteroid
  belts where they lie between the planets, terraformables, the biology worth chasing, and a _GGG ladder_ drawer for where a gas giant
  stands on the cloud ladder. Gas giants wear their real cloud colours once the scanner (below) has read them, their
  predicted ones until then; every other planet type has a slowly turning look of its own (rocky, icy, metal-rich,
  water world, Earth-like and so on), varied body by body.
- **Encyclopedia**: every species' conditions checked against the body you are at, each card coloured
  by the same check the body tab runs; gravity, temperature and pressure bands per atmosphere, measured
  on a year of finds; how often each colour of a species is found (systems, share of its finds, and its rarity on
  the species' scale), with **Colour** and **Rarity** filters. Also online as the
  [species guide](https://bahuckel.com/projects/edexo-compare/species).
- **Boxels**: every system in your saved boxels, flown or not, with stars, notable bodies and biology;
  one field to add a boxel from any of its systems, each boxel's actions behind ⋯ (Fetch from Spansh, run,
  check the end); flown **by number or in the shortest order** from where you are (positions from your
  plotted routes, Spansh and the systems you flew; for a system nobody has flown, the place its address
  predicts, marked ≈); the star an unrecorded system's address predicts (≈ F3, its digit told where it is sure and a
  "?" only where the star sits near the next class, read with the boxel's metallicity and the ages and types of its
  known stars; or what it has become by the system's age: ≈ white dwarf, ≈ small star; mass code a: ≈ not scoopable, where the address rules out an M
  dwarf; mass codes f to h: the odds of each type, Wolf-Rayet with its subtype, Herbig Ae/Be, black hole, O and B,
  carbon giants), with a **scoop dot** after it (green scoopable, purple not, rings for likely), checked against
  the stars you scanned; for a system nobody has scanned, what systems like it hold (**planets 66 % · ≈ 15**:
  the share with planets and the bodies when there are some, by the main star seen or predicted — a predicted
  Wolf-Rayet system has planets about one time in ten; a gas giant in 38 %), its chance of an Earth-like, water or
  ammonia world, and its chance of biology, with Stratum Tectonicas named where one such system in ten holds it: by
  the main star, the boxel's metallicity, its dice and the honk's counts, measured on 6.6 million systems scanned
  whole in the EDDN year, and lower for a very young d or e system (under about 100 million years by its dice or the
  boxel's age); **He-rich N %** where the boxel's gas giants read enough helium
  (from your scans or EDAstro's 85,000 boxels); a **Star type** filter that finds predicted stars too, and **Nobody
  logged** for first discoveries; a Distance column from where you are; optional
  **Dice columns**: each system's arrival-star birth mass and how its age is made (window, young, old); a Flying strip with the next system, the order and the run, which copies the
  next system after every jump (F6 copy, F7 start or stop, F8 / F9 previous and next); what each mass code
  holds across the galaxy; golden boxels where a genus is many times more common; To fly / Done / Flown
  through.
- **Scan route**: each system of your route from above at true scale (or Compact), the shortest way over
  the planets worth mapping and the biology worth sampling, the system's values and **CODEX ×N**, bodies
  others discovered from EDSM and Spansh; stars drawn as on the System map (at true scale never smaller than
  they are), asteroid belts as rings of rocks between their real edges; click a body, in the view or the list,
  for everything the System map says of it; names for all bodies, the route's or the next planet's only; your ship at the body you are at,
  following the next stop as you fly, a dotted line to a target off the route; **skip** takes a stop off and plans the
  way, the minutes and the values again, **put back** returns it.
  Optional live position from the game's network log, and (experimental) the target's distance read off the
  HUD four times a second while the tab shows, so the ship travels to it in supercruise.
- **Statistics**: a month calendar whose days open by the hour, in quarters of an hour, your own dates and a CSV by
  day; any period as totals or per hour played, with your share of first discoveries, bodies per jump, exobiology per
  100 jumps and days in a row; what your exobiology is worth, first-footfall bonus included; how you made your
  credits, a forecast for your next exobiologist and explorer rank, your records against the galactic ones, your
  carrier's upkeep, and _How good are my predictions_: every species you confirmed against what the app had listed.
- **Achievements**: quest-style goals by colour variant, region and rarity, by colour (every Indigo, every
  Teal ...) and by colour rarity, galaxy-wide and per region, with Bronze, Silver and Gold steps and a notice when
  you reach one; the sets **closest to the next medal** come first; track one on the HUD.
- **Carriers & Stations** and **Points of interest**: EDAstro's lists, downloaded when you ask, searchable by
  distance and service; carriers can refresh themselves every 12 hours and stations every 24 (or 6, 48, off). Carriers
  & Stations looks around your ship, or around any system you type in. The
  **Stations** tab finds the nearest station with the services you pick (refuel, repair, Universal Cartographics,
  Vista Genomics, Interstellar Factors, material traders, technology brokers and more), by pad size and distance
  from arrival — near you, or **along your route** (the one plotted in the game or the neutron route being flown,
  within a corridor of 10 to 500 ly, with each station's distance along the route, off it, and the detour).
  The nearest come live from EDEXO-API, as the last commander to dock there found them, with how long ago that was;
  the downloaded station file adds the rest, and answers along a route. A new station is marked "in deployment" until
  the game's weekly restart: some of the services it lists may still be closed. Each has a link to its page
  on Inara; nothing in the list comes from there.
  **Looking for** lists the nearest stations that sell a commodity, a ship or a module: pick it, or type "7A power
  distributor"; with price, stock, pad and how old that news is (commodities from EDEXO-API and Spansh, ships and
  modules from Spansh). **Find Tritium** asks EDEXO-API and Spansh for the nearest rings with Tritium hotspots and
  the stations and carriers that sold it in the last 30 days.
- **Browser** (desktop app only; "+" → Browser): a private browser in a tab. Nothing a site stores
  outlives the app unless you mark the site **Remember**; ads, trackers, cookie notices and YouTube
  ads are blocked (EasyList, EasyPrivacy and uBlock Origin's lists, fetched from their publishers when
  you first open it); every permission but fullscreen is denied. Optional, in its **Privacy & Security** menu, off by default: **Keep
  page cache** (faster revisits), **Remember passwords** (after a login a window beside **Remember** asks
  whether to save it; encrypted by the operating system, filled in on the site it was saved for, with an optional master password asked once per start). A start page with EDSM, EDAstro, Spansh, ED GGG, ED-DSN, Inara and your own links.
- **Bookmarks** with tags, notes and distances; **Green gas giants** by CMDR Arcanic's cloud ladder;
  **Data feeder** for your own Spansh Exomastery dumps (Options → Developer, off by default); a **Session log**.

### Engineering

A tab (the wrench) for everything that can be engineered, upgraded or made, read from your journals and set
against the game's engineering data:

- **Modules**: pick any ship you own; its outline (the HUD's) shows every module, engineered ones lit with their
  grade (weapons and utilities where they sit, core modules down the centre line, optional internals beside them).
  A ship stored on a carrier is marked in the list and beside it: **FC** on a fleet carrier, **SC** on a squadron
  carrier.
  **Open in EDSY** and **Open in Coriolis** open the ship there with its engineering, a saved build too; **Copy EDSY
  link** and **Copy SLEF** (this ship or every ship) are for EDSY's, Coriolis's and Inara's import. **Compare with an EDSY build** reads a build (EDSY's Export → SLEF,
  Coriolis's SLEF, an EDSY link or a journal Loadout, pasted in) and puts it beside your ship on one page: the totals both carry (jump
  range, mass, cargo, fuel, rebuy, value); shields, resistances, armour, module protection, damage per second, how
  long the weapons fire, power to spare and speed, worked out the same way for both; every slot side by side with
  what differs marked; then what the build still takes, which goes on the shopping list in one go. A module shows its blueprint, grade, progress, engineer, experimental effect and every modifier
  against the original; every blueprint its type takes, the materials for every roll from where it is to the grade
  you pick (the rolls a grade takes are fixed by your best unlocked engineer's rank since Update 18.08) against what
  you hold, and the engineers who offer it (top grade, unlocked / invited / known and what unlocks them, your rank,
  how far); MercGear-only and pre-engineered-only blueprints say so; its experimental effects and how often you could
  apply them now. **Every module type** browses all blueprints; **Technology broker modules** lists the Guardian,
  human and rescue megaship items, the ones you unlocked or bought (with what your purchase was charged), and the
  nearest brokers of each kind.
- **Inventory**: your materials (raw and manufactured) and encoded data by grade against the storage caps, with a
  search by name across all of them; a material shows what uses it, the trader rates and the nearest material
  traders of its kind.
- **Synthesis**: the **Laboratory** (Jumponium, AFM Refill and Guardian: the materials you hold, how many FSD
  injections, AFM refills or Guardian unlocks they make, and the nearest landable bodies rich in the elements you
  pick or the nearest Guardian sites; a body opens the galaxy map on it), and every synthesis recipe with what it
  takes and how many you could make.
- **On foot**: your suits and weapons with their grade and mods, the next grade's materials, every engineer's mods
  with your standing with them, and your ship locker.
- **Shopping list**: "+ List" on any blueprint, effect, synthesis, broker unlock or on-foot upgrade; the list adds
  up what it all takes, shows what is short and where to get it: a trade from your own surplus where a material
  trader covers it, landable bodies near you rich in a raw material (**Find nearby bodies**, from Spansh), the nearest
  known farm site (crash sites, Dav's Hope, crystalline shards, brain trees, Guardian and Thargoid sites; 33 places
  from community guides) and, for High Grade Emissions materials, the allegiance and system state that give them.
  Kept with your commander's files; a phone window shows it read-only.

A ship you have not flown since your journals begin has no module list until you board it once. Traders and
brokers come from Spansh's station dump; a station's kind follows its economy unless your own trade or unlock
there named it (✓).

### Galaxy map

- All 5.4 million systems with recorded biology in 3D, by region, sector and neighbourhood, with your
  own route on top; game-style controls (W A S D, Q E, R F) or a mouse; it runs on a phone.
- Every system is drawn as its main star: the colour and size of its class, a neutron star with its jets, a black hole
  as a ring of light. **View › Colour by** changes to the biology on record, the species or their value. Routes are neon
  lines; the system you picked has a mark with its name, and an arrow at the map's edge when it is out of view; your
  bookmarks stand on it as pins. You are the ship in the ring, its nose along your last jump.
- **Find** (species, systems and station names; a procedural name nobody has logged is placed from its address,
  marked "≈ from its name") and filters by species, genus, star or planet type;
  layers for points of interest, Notable Stellar Phenomena, carriers, bookmarks, green gas giants, the
  18 helium gas giants on record, 385 **Guardian** and 417 **Thargoid** site systems (what each site gives) and
  every known **station** (names on hover, pads by type); your own
  carrier and colonies marked, your stations in gold; your codex by region, with the biology others have
  logged in a region that is not in your codex yet, rarest first — a click flies to the nearest system in
  that same region that has it.
- **Carriers & Stations** drawer: the same three tabs, measured from the system you picked, else from your ship.
- **Colonisation candidate search** tab: the systems within 15 to 150 ly of your colonies, of a system you pick or of every
  colonised system, by what their bodies are — at least so many Earth-like, water or ammonia worlds, gas giants of
  each class, rocky or icy bodies, ringed, landable (with or without atmosphere) or terraformable bodies, bodies with
  biology or geology signals — and by the main star or a black hole, neutron star, white dwarf or giant in it.
  Systems already colonised or claimed are left out; nearest first or most bodies first. Its data is a download of
  its own: the 6.7 million systems within 150 ly of inhabited space, from Spansh's dump. Round one system it
  answers at once, round all 132,580 colonised systems in a few seconds, in a thread of its own.
- **Neutron** tab: a route through two or more stops by supercharged jumps from neutron star to
  neutron star, with refuel stops at a scoopable star near one, the order optimised if you want, and
  FSD wear per hop learned for each ship. About as many jumps as Spansh's Galaxy Plotter needs: the tab's [?] has the
  comparison. The supercharge is read from your ship's drive: ×6 with the Mk II
  SCO drive (the Caspian Explorer's, which other ships with a size 8 slot can fit), ×4 with any other. **Predicted
  neutron stars** (a switch): neutron stars nobody has logged, from the systems' addresses, each marked with how
  sure ("≈ neutron 72 %"), checked when you target one and dropped from the route when the game shows otherwise
  (or when you mark it ✗). A neutron star that is a **second star** near where you arrive (up to 500 ls) counts too
  where it saves jumps, and the stop and the HUD say which star to fly to. Neutron stars **newer than the downloaded
  file** come from EDEXO-API by themselves, for the part of the galaxy the way goes through: ones scanned since, and ones
  known so far only from a route somebody plotted ("known from a route"). No route asks for a jump out of reach:
  checked before it is shown, and planned again when the ship's range falls under the plan's. **The jumps between
  two stops are listed too**, with the fuel they take and leave in tonnes, by systems EDEXO-API knows within your
  range; where it knows none, the next row says how many jumps it is ("2 jumps, 156 ly"). Once you plot the
  next stop in the game, the list shows the game's own way there. **Fly this route** puts the next stop on the clipboard after
  each jump and plots again from your ship if you leave the route; **Stop** clears it everywhere. The route
  you fly has one banner in both route tabs, its stops ahead listed, progress as "jump 37 of 112 ·
  destination 1 of 2".
- **Spansh route** tab: have Spansh plan a route with its neutron or galaxy plotter, your ship's numbers filled
  in and sent only when you press the button; or paste a Spansh results link (exobiology, road to riches and its variants, neutron, galaxy
  plotter, fleet carrier) or import its result JSON or CSV file, and the route is drawn on the map and kept; exobiology and riches stops show Spansh's value beside
  EDEXO's (drop the ones EDEXO values under a floor), neutron and plotter routes are compared with EDEXO's
  own plan (jumps, supercharges, refuel stops). Every jump has its row here too: the systems Spansh planned where it
  names them, else ones EDEXO-API knows within the route's range. **Fly this route** works as in the Neutron tab; a fleet carrier route can follow
  **your carrier**, the next stop copied when it arrives at one, aboard or not. **Open in Neutron tab** hands
  a route's ends to EDEXO's planner; a kept route still flies after Spansh deleted its result.
- **Next target** and **Plan**: the nearest system above a value you set, and up to 20 more in the
  shortest order. **NavRoute** keeps every route you plot with each system's star class.
- **Expedition**: every boxel round you, or along a route to any system you name (or one of eight
  suggestions round you), ranked by the first-footfall credits its unflown systems should pay per
  jump, or by the bodies, star type or system worth you are looking for. Systems you visited, systems
  in the galaxy index and the 4.2 million flown since 2025 without biology are taken off. A boxel's
  card lists the system names nobody has recorded, ready to copy; a plan puts up to 20 boxels in
  flying order; a species lights only the boxels its position rule allows. **Whole galaxy** hunts every g
  and h boxel of the named sectors for a star or body, nearest first, checks the nearest 20 on Spansh (EDSM
  when Spansh is down) and puts the best one on the HUD. A star hunt weighs each boxel's height (from 1,024 ly
  off the plane the heavy stars are dead: mass code d neutron stars 7 % in the disc, 42 % out there). Looking for
  a Wolf-Rayet lists the nearest **predicted Wolf-Rayets that Spansh does not have** (about 12,300 in the galaxy, nearly
  all of them real), each with its place and distance. Plot a route to one and EDEXO asks EDSM and Spansh whether
  someone has logged it already. **High helium** lists the boxels whose gas giants hold the most helium, measured in a
  gas giant or expected from a main star's temperature, and says which. **Name** narrows any search to a boxel's letters
  ("AA-A", or "AA-" for any third letter), a sector or both, and **Not fully explored only** leaves finished boxels out;
  a boxel's card says what is left in the systems it knows ("8 of 12 bodies"). **Known to exist only** leaves out the
  boxels nobody has found a system in (the map's grid has boxels in empty space too, most of all near the edge), and
  lets you say how many systems a boxel must hold, by the highest number known in it.
  **Known bodies** (while EDEXO-API offers it) lists the bodies other commanders have scanned that, by the newest
  scan's word, nobody has walked on yet, valued by EDEXO's own predictor at five times for the first footfall and
  ranked per jump; a body no scan said anything about is marked unknown. A genus filter keeps the bodies where it is
  predicted, and the HUD's Hunt line follows the list's best body from where you are.
- The galaxy index, the stations and the neutron stars are one download from inside the map; its
  update button says how many systems it adds.

### Colonize

- **Your sites**: every construction site in your journals (read once from your whole history), in your colony or
  one you are helping, each as a card with what is left, in your hold and still to buy; delivered materials last
  and green; a site's own rules (pad, distance from the star, planetary ports, other carriers, systems per
  material); **Credits by week** per system, paid and spent.
- **Haul plan**: which station to buy what at, in as few trips of your hold's size as the sellers allow; the next
  trip stop by stop, the rest as cards. Nothing to tick: a purchase is done when the cargo is aboard, a trip when
  the site records the delivery. Docked at a site it shows what to unload; at a seller, what to buy.
- **Search** from the markets in your journal first, then Spansh and Inara (read in the app's own Browser tab when
  you press Read); **Sources**: your fleet carrier, a trade party's carriers, stations to avoid; **Wing**: who
  hauls what.
- A read-only view for your phone, and a streamer view, from the launcher's Colonize menu.

### Trader

Its own window (**Open Trader** in the launcher). The most profitable trade runs for the ship you fly, from the
markets EDEXO-API heard on EDDN: **round trips** A → B → A (a cargo each way) and **single trips** A → B.

- **Your ship** is read from the journal: its hold, the landing pad it needs and its laden jump range. Plan for
  another hold size or pad in the bar on top; a ship without cargo racks is asked for one.
- **Limits**, each yours to set and none by default: distance from the start to A, A to B, a station's distance from
  its star, how old the prices may be; surface ports and fleet carriers in or out; illegal goods, permit systems,
  anarchies and unusual prices (over three times the galactic average, or under a third of it) left out or not.
  Start where you are or at any system you name; without a distance, the 2,000 stations nearest the start are searched.
- **Each route**: the profit a trip, the goods each way with where to buy and sell them and for how much, both
  stations (kind, pad, distance from the star, how old their prices are), the light years and jumps between them.
  Ordered by profit a trip, per hour, a ton, the nearest start or the shortest hop.
- **Your pace**: once you have flown a round trip (bought at A, sold at B, docked at A again), every route also shows
  its time and profit per hour at your own speed (seconds a jump, minutes a stop, supercruise by the stations'
  distance). **Your runs** lists every trade run in your past year of journals with what it made and how long it
  took.

### Overlay (HUD)

Click-through panels over the game, each on or off: the exo-distance tracker (a radar with each sample
ringed at its genus's distance, your ship, your SRV and the plants your composition scanner named, placed
where two scans' heading lines cross, other species' scans in yellow, your samples numbered, the next plant
to sample, a heading guide, and the payout; optionally on whenever you are near a planet), discovery scan
count, candidates for the targeted body (scanned ones in order, on top or hidden, how many shown, the one
you sample on top), unsold data value, the next jumps with their star class and whether EDSM knows them,
"Arrived at destination" at the end of a plotted route, the Next
boxel line (or, on a neutron route, where to scoop and supercharge and the FSD's health), notable
bodies, notices (F5 clears them), a tracked achievement, **Colonize** (the haul plan's next stop and
the site you are working on, with bars that fill as you buy and deliver, and this week's credits),
**Carrier** (your carrier's jump countdown, lockdown and cooldown, with a tone; also a tile in the main
window) and
**Ship** (an outline of your ship with each part coloured by its health, the damaged parts worst first, and the
vehicles in its hangars, remembered for each ship; one you never launched or bought with EDEXO reading along can only
be counted as an empty bay).
Stacked, merged into
one panel, or combined into panels of your choosing (two that touch get a Combine button), and placed
anywhere, one by one, on any screen; in the original look, a title bar or an Elite-style frame angled
toward the middle of the screen; in capitals (a tick in Look, on by default), any colour, 50–200 % scale,
0–100 % background, hidden when the game is not in front. The launcher is enough for all of it: Compare can stay closed.

**HUD profiles**: a set of HUDs under a name (look, size, cards, places, cockpit panels) for each ship, the Nomad, the
SRVs and fighters; EDEXO changes to it when you get in. The list at the top of the Overlay window picks the one you see
and change there; close the window and your HUDs are your ship's again. Also, each off until you pick a profile for it:
**on foot**, for any suit or one suit alone, and the two **scanners** (FSS and DSS), after which the ship's are back. On
foot the game has no cockpit panels, so there the cockpit HUD lies flat on the screen, behind the suit's own HUD. With
the cockpit HUD on, EDEXO makes the first one for you: **On foot**, with the exobiology radar at the right edge; change
it like any other, or switch it off. In a scanner there are only the game's Comms and Info panels, so a cockpit HUD that
hangs on another panel shows under Comms there, until you move it. A profile you make while in a scanner starts with one
slot there.

Experimental, off by default: a **screen marker** over the game for each scanned plant, with
an optional reader of the game's own HUD pitch and heading, and a reader of the target's distance for the Scan
route. Those two go with the HUD over the game and read a capture of the screen. With the cockpit HUD on, one reader does
all of it **through EDEXO's DLL**: the DLL hands EDEXO the part of the picture with the HUD on it, and EDEXO reads pitch,
roll, heading, coordinates, height, gravity and the distance to your target there, up to ten times a second, in any HUD
colour. The radar then moves and turns between two writes of the game's own file, and the launcher shows the numbers it
reads. All of it stays on your PC: only what is on the screen is read, and nothing is kept or sent.

**Inside the cockpit** (Windows; the launcher's Overlay → **In the cockpit**): the same panels drawn by EDEXO's own
`edexo_hud.dll` in the game, so they sit in the cockpit and move with it like the game's own panels, swung, slanted or
turned in 3D, closer or further, with a see-through shadow behind each (as the game's own panels have; on by default,
a slider per panel), over the game's HUD or behind it (a box per panel). Two joysticks side by side place a panel: one
moves it, one turns it. Their arrows go by 0.01 (an angle by a degree); drag the middle and it moves for as long as
you hold it, faster the nearer to the edge. The panels fade out while one of the game's own panels, a map, the station
menu or a scanner without a profile of its own is open, and back in when you look ahead again (a box, on by default); a long list stops above the
edge of the screen and says how many rows are left. An eye hides one panel of several (**Show hidden** lists them), and
Show / Hide, or a key of your choice (none at first), all of them. If you like, they are **as bright as the game's own HUD**: turned
down in the game, they go down with it at once. In a Rhino, whose cockpit shows them smaller, the panels are drawn a
third larger by themselves. At the end of both tabs, **Save or load these settings** keeps the
settings of the HUD windows and the cockpit HUD in one file. The tab finds the game folders and installs the DLL with
a backup first: beside EDHM (one block in its `d3dx.ini`), behind ED-UP, the ED Unofficial Patch (as
`d3d11_edexo.dll`, named in its settings), or, without either, as the game's `d3d11.dll`; it never replaces another
mod's DLL, and **Uninstall** puts back what was there. Once it is in, an EDEXO update brings its
newer DLL along by itself: while the game is closed, or as soon as you close it. **After an EDHM update:** with the game
closed, start EDHM and update it, then start EDEXO, wait 5 seconds while it puts its DLL back beside EDHM's, and then
start the game. Folders it may not write get the
steps to do it by hand. The same DLL carries a **System map fix** (on by default, in the launcher's **Settings → Game**) for the faint
streaks beside the bodies on the system map since the game's 4.5 update, and EDEXO's own **Antialiasing** (off by
default, there too): it puts several frames together before the game draws its HUD, so thin lines stop breaking up and
crawling while the HUD stays sharp, in three strengths. It stays off beside ED-UP or EDAA, which have their own, and is not made for VR.

And a **gas giant scanner** (off by default, there too, works with the cockpit HUD off): as the game draws
a gas giant, in the FSS, on the system map or in flight, the DLL copies the colours it is painted with. EDEXO finds
the exact body among all you scanned, by the number the game itself draws it with, and a green one is confirmed at once,
named **(d3d11)** wherever a codex find says (codex), with a notice. One that is not green ends the guess. Click a gas
giant on the System map or the scan route and its **cloud colours** are there: the seven the game paints it in, lowest
layer to highest, numbered as in the GGG ladder below them; both draw it in them too. A giant you scanned before the
scanner was on has none until the game draws it again: open that system's map in the game, from anywhere, and all its
giants are read. Class I giants from 140 K up are all painted with one and the same picture; those have no colours of
their own, and there the guess stays. Nothing in the game is changed.

### Launcher and options

- The main screen has what you start (Compare, Colonize, Trader, the Overlay); everything set once is behind
  **Settings**: journal folder, key binds, the game, screenshots, backups, network, exomastery, the tray.
- **Options** in the app has a page for each subject: **Look** (colours, and the header's picture of the ground you are on), **Notices**, **Exobiology**, **Online data** (one table of
  the services with a Receive and a Send box each), **Phone and screens** (a QR code that opens EDEXO on your phone),
  **Journals and install** and **Developer**.
- **Open Compare** and **Open Colonize**, each in the app window or your browser, with a view for a phone or
  tablet and a **Streamer view** for OBS; **Open Trader** opens the Trader window.
- **Game** (in Settings): what EDEXO changes in Elite Dangerous itself, each off until you choose it, except the system
  map fix, and each put back when you switch it off.
  - **The game's HUD colour**: red, blue, yellow, the colour of EDEXO's own HUD, or any other. With EDEXO's DLL in the
    game it changes while you play, also while you move about in the palette; without it, from the game's next start.
    With EDHM installed you choose who colours the HUD, **EDHM or EDEXO**, with the game closed: for EDEXO, EDHM's
    `d3d11.dll` is set aside in the game folder, and choosing EDHM puts it back. While EDHM does it, EDEXO can take
    EDHM's colour (**Colour scheme**, below).
  - **More than the graphics menu offers**: a farther **draw distance** for rocks and plants (2 to 12 times; needs the
    Custom preset), a **sky** with more stars and nebulas, planets that are **sharp sooner**, or finer too, **less
    glare** around stars and lights, **no lens flares** and **no star streaks** each on its own. They show from the game's next start. Values you put into `GraphicsConfigurationOverride.xml` yourself are left alone.
  - **Antialiasing**, the **system map fix** and the **gas giant scanner**, all through the DLL.
  - **Safe copies** of the game's key binds, graphics, gameplay options and audio, made by themselves when they have
    changed (the first and the newest 14 are kept); each part can be put back on its own while the game is closed.
- **Screenshots**: a key of your own takes the game's screenshot (EDEXO presses the game's F10, or Alt+F10 for high
  resolution at 4, 3 or 2 times the screen, so it is the game's own picture) and saves it as JPG, PNG, WebP (lossless or at a quality you set) or
  BMP, named by system, body, date and time (a JPG also holds the date as "Date taken"); **Convert** does the same for shots you already have, one or a whole
  folder, with a before / after preview. The original BMP is kept or goes to the Recycle Bin, as you choose. If you
  like, a **second picture** is saved in the folder `Marked`, or in one folder for each sector there, with the details:
  commander, system and body, date and time, coordinates on a planet, each with a tick. They stand in a strip under
  the picture, or on it without the strip: the EDEXO logo at the bottom left, the details at the bottom right. Taken at
  a notable stellar phenomenon, it also says which one, and so does the file's name. **Keep only the marked one** saves
  no plain copy and sends the original to the Recycle Bin.
  - **Plant shots**: hold a key of your choice (K at first; in **Key binds**, under Screenshots) with the game's F10 or Alt+F10, and the second picture also
    names the plant you scanned last on that body, on foot or with the composition scanner, or at a phenomenon what you scanned
    there. The file is named for the system and body, then for it, without the date (a JPG
    holds it as "Date taken"). Off until you tick it.
    EDEXO then asks Windows about F10 and that one key, only while the game is in front.
- **Download / update data**: every downloadable file (galaxy index, stations, neutron stars, jumponium, the
  Finder index, boxel facts and metallicity, species tables, EDAstro's fleet carriers, points of interest, stellar
  phenomena and galactic records) with its date here and at the source and an Update button; checked once at every start, nothing downloaded until you press it. The
  data icon beside the service pills opens it and counts what is due.
- **Network settings**: this PC, your LAN (with an access key in the link) and your public address,
  each one can be hidden or turned off.
- **Backups** of your journals and the app's data, with warnings when the folder shares a drive with
  them.
- **Notices** (the bell, chosen in Options → Notices): your own body rules (a name and up to six conditions on a scan: class, atmosphere, gravity,
  temperature, distance, ...), notices for notable bodies, Notable Stellar Phenomena, nearby carriers with the
  services you pick, achievements, a scanned body rich in a Laboratory material you are short of, and a new
  Community Goal (where to sign up, the objective, when it ends and the rewards), with or without sound.
- **EDDN watch** (in Options → Notices, off by default): EDEXO listens to the EDDN relay, where other commanders' tools
  upload what they scan, and tells you of finds that meet your rules — a green gas giant, a Helium gas giant, a
  Wolf-Rayet star, a codex entry you name, your own body rules, a boxel whose gas giants read 31 % helium or more — anywhere or within a distance of you, at most so
  many an hour per rule. Its own tab keeps only what your rules ask for — exobiology above an amount (confirmed
  species, five times while the first footfall is still free), planet and star types, green and Helium gas giants,
  plants nobody had reported in their region, anything the 47 fields cover — and updates each kept body as
  more news of it comes; drop rules keep things out, and a rule can ring the bell. The tab also lists every codex
  entry heard (a plant first in its region marked), a scoreboard of points per uploading app, and everything heard since
  the app started, searchable ("Helium gas giant, Brain Tree"), with a pop-up on the main screen for a new match while
  that tab is open. Only on the PC: a phone or tablet window shows none of it.
- **Star predictions**: where the arrival-star predictions are used outside the Boxels screen — **All stars** (the
  galaxy map shows the predicted main star of any system nobody has recorded: hover, the selected system, the
  Finder's main-star filter), **Neutron stars only** (default: the route plotter's predicted neutron stars) or
  **None** (nothing runs; the plotter's switch is greyed out). With All or Neutron, every system you visit is checked
  — what the prediction would have been before you arrived, why, what the star was, and the planets you saw — into
  `edexo-star-checks.jsonl` beside your settings, and your older journals once in the background (5,454 systems in
  about 30 seconds on the developer's PC). It stays on your PC and is what the predictions are corrected from.
- **Colour scheme** for the app and the HUDs (a dark colour is lightened until it reads, and the text can take
  a colour of its own). **Same as the game** takes the colour of the game's own HUD, or the one most of
  your EDHM theme's lines, bars and icons have, and changes with it; **key binds** in one place, which also says when Elite's own key binds use the same key (one clears the current
  planet's radar marks), live only while Elite or the app is in front; **snapshot images** that render what you see without taking a screenshot of your
  screen; **About this install** for a bug report with paths masked.
- **Opt-ins**, each off by default: EDSM look-ups and journal upload (your own API key), Canonn, EDDN upload, the EDDN watch.
- **Import visited systems**: the game's own list of every system your account visited, for journals
  you no longer have; they count as visited on the map, in Find and in the planner.
- **Motion**: Full, Reduced or Off for every animation, and at Full six effects with a switch each (button
  press, opening explanations, rolling numbers, a loaded tick, drag to reorder, pull to refresh); **Old copies** lists the one-off backup copies in the
  data folder and removes them on a second click.
- **Close to tray**, **Hardware acceleration** (see Linux above), and **What's new** once after each update.

## Where the predictions come from

The project started from [Spansh](https://spansh.co.uk)'s Exomastery dumps, and it still works the
same way: rules say where a species can grow, and records of where it has grown decide.

- **The species rules** in `data/species/` — planet class, atmosphere, temperature, gravity, pressure,
  volcanism, star — were written for this app and are corrected by what has actually been found.
  Where a rule and the records disagree on a species seen often enough, **observation wins**.
- **The species profiles** (how often each species is found at each temperature, gravity, pressure and
  so on) are built, since 1.4.0, from every confirmed sighting in a year of EDDN — 2,065,004 bodies, each
  species logged on the exact body by a codex entry, a composition scan or an organic sample, from the
  EDGalaxyData archive, plus the older sightings it lacked, plus — for Bark Mounds, Amphora Plant and
  Crystalline Shards, each the only species of its genus — every body Spansh's galaxy dump lists with
  that genus: 4,215,072 species-on-body sightings in the profiles; only finds without a body record and lone outliers are left out. A lone
  find never sets a range (`data/exomastery/outlier-register.json` lists each one).
- **What grows on a body of this kind** (planet class, atmosphere, volcanism, temperature band) is counted
  on 1.79 million of those finds, on bodies where every genus was sampled.
- **How often each genus is on a body like this one** — by planet type, signal count, atmosphere,
  temperature, pressure, gravity, star and volcanism — comes from the 2.8 million bodies with a DSS genus
  list in Spansh's galaxy dump.
- **When more genera could grow than there are signals**, they compete for them: how often each one wins on a body of
  that kind is measured on the same DSS lists, and the chances add up to the signal count. On a high metal content
  world with thin carbon dioxide at 200-300 K and one signal, Bacterium gets it about five times in six, Stratum once.
  A species your filter leaves out still counts as a rival, so the filter never changes a chance.
- **The same year of finds** sets the measured limits — the temperatures a species really reaches,
  the colour stars it never grows under, the places it is never found — and a hold-out set of bodies no
  part of the model is built from judges every change: no change ships if it hides a species those finds
  confirm.
- **Your own journals** are the final check: the app's miss log, and the accuracy probes below.

No number reaches the screen as a percentage unless it has been checked against real finds.

### The 1 % chance floor

Every candidate carries a **Chance here** figure — how often a species with this profile turns out to
actually be on a body like this one. It is the one percentage in the app that has been calibrated
against real outcomes: on 372,812 EDDN bodies where every species is known, the 90-100 % band
comes in at 99.9 % and the 0-10 % band at 1.7 % before a DSS.
Where more genera could grow than there are signals, the genus chances are checked on DSS lists of systems the fit never
saw: what the app says is on average about one percentage point from what is there.

Candidates below **1 %** are moved behind _show unlikely_ rather than listed. The rule is no misses
first: a list of three where one is right beats a list of one that is wrong. The floor was 5 % until
1.2.11; measured over 2,960 bodies of every genus, 5 % hid the right species on 25 of them, 1 % on 4,
for one wrong row more on 2.5 % of the bodies.

Before a DSS a whole genus goes there too when the genus lists of mapped bodies give it less than **0.2 %** against
the other candidates. On 46,730 mapped bodies the fit never saw, that takes 15 % of the wrong genera out of the list
and 5 of 120,177 real ones with them. There are never fewer genera listed than signals.

The floor never empties a panel — if nothing clears it, the single best candidate stays — never
touches a row the model has no opinion about, and never argues with a species you have scanned on
foot yourself. A row it hid comes back when nothing else of its genus is listed and bodies like this
one carry that genus at least 80 % of the time. Checked against other commanders' finds on EDDN: after
a DSS, 31,985 of 31,987 confirmed species were listed.

To change it, edit `PRESENCE_FLOOR_PCT` in [`src/server/presenceFloors.ts`](src/server/presenceFloors.ts) and
rebuild.

## EDEXO-API

Since 1.4.6, most of what EDEXO looks up goes first to **EDEXO-API** (`api.bahuckel.com`), the project's own galaxy
service: a copy of the galaxy the developer runs on a small always-on home server. It listens to the
[EDDN](https://github.com/EDCD/EDDN) relay around the clock, reads Spansh's weekly dump of the systems that changed,
and fills the minutes it missed from the EDDN archive (EDGalaxyData, by CMDR Bravada Cadelanne). In December 2026 its
copy was rebuilt from Spansh's full dump and every year of the EDDN archive: every system Spansh knows with every body
field, plus what only EDDN carries (FSS signals, codex entries, barycentres, settlements, politics). EDEXO asks it for
systems and their bodies, system names, boxels, the values along a route, Tritium hotspots and markets, the nearest
stations with their services, the systems between two stops of a route, the
**Known bodies** search and the **Trader**'s trade routes (the start's position, your hold and pad, and your limits); the values along a route come back in one answer instead of one per system. The service's code is not public;
how it works and why it is built that way is on [its own page](https://bahuckel.com/projects/edexo-compare/api).

- **Where it looks.** *Options → Online data*, the **Receive** column: a box each for EDEXO-API, Spansh and EDSM, all
  on by default (one of the first two stays on). Spansh and EDSM are asked only when EDEXO-API can't be reached, and
  Spansh beside it for any kind of data its health check calls incomplete (since December 2026 only station markets).
  When EDEXO-API has no record of a system, that is the answer: Spansh and EDSM are not asked in its place.
- **Newer wins.** A scan replaces what the service holds only when it is at least as new; an older one only fills
  empty fields. A system known only from somebody's plotted route is not counted as visited.
- **Sending is yours to choose.** The **Send** box beside EDEXO-API is empty by default. Ticked, it sends the live
  events EDEXO would send to EDDN that the service keeps, with a random install token tied to no name, and **never
  your commander name**. With the gas giant scanner on, each gas giant it has read goes there too, once: its scan, its
  seven colours, and whether it is green and what says so.
- **Nothing about you is kept.** No accounts; no request is logged and no request body stored; addresses are hashed
  in memory for the rate limits only; uploader and software names are dropped from every message. The public
  [health check](https://api.bahuckel.com/v1/health) shows whether it is up, its version and which data is complete.

## EDSM

The app can look a system up on [EDSM](https://www.edsm.net/) so a system already in the community
database can be triaged before you arrive.

This is **off by default**, and it stays off until you enter your own EDSM API key from
[edsm.net/en/settings/api](https://www.edsm.net/en/settings/api) in **Options → Online data**, under the arrow beside EDSM. Turning it on sends
the name of each system you jump to to EDSM, at most once per system — asked the moment the FSD
starts its countdown, so the answer is waiting when you drop out of witchspace rather than arriving
after you have already read an empty panel. The key is stored on your
machine in its own file beside your settings, never in the settings file, and **Forget key** deletes
it and switches auto-fetch off.

## Canonn

The app can send your discoveries to [Canonn Research](https://canonn.science/), the community
science archive. The project is not affiliated with Canonn and its data does not come from there; the
switch is there for commanders who want to help their research.

This is **off by default**. Turning it on sends organic scans, the sales that date them, codex
entries and whatever else Canonn is currently asking for — **with your CMDR name attached**, because
their archive is keyed on it, and with the journal line exactly as the game wrote it. There is no
anonymous form of it. Only live events go: switching it on never uploads journals you already have.

There is no telemetry and no analytics. These requests run without you pressing anything, and none
carries anything about you:

- the update check — each time the launcher opens, at most once an hour, GitHub is asked for this
  project's releases (the app's version is in the user agent);
- the game server status — Frontier's status page, or EDSM's if that does not answer, about once a
  minute while the app's window is open;
- EDEXO-API's service check, at start and every 30 minutes (nothing sent), and its answer to which systems on your
  plotted route are already known (the system names only; EDSM when EDEXO-API can't be reached);
- the neutron stars newer than your star file, when you plan a neutron route (EDEXO-API; the map sectors the way goes
  through, 1,280 ly each, nothing else);
- what others have scanned in the system on screen, when your own scans don't cover its bodies (its number only;
  EDEXO-API first, Spansh only when EDEXO-API can't be reached or calls its bodies incomplete);
- whether a newer galaxy index, station list or neutron list is out — the sizes and versions of the
  files on this project's `galaxy-index` release, when the galaxy map asks;
- the data check, once each time the app starts and when you open Download / update data: the same release's file
  sizes and dates, and whether EDAstro's carrier list and codex file changed (their dates only); nothing is
  downloaded until you press Update;
- Frontier's public list of Community Goals, once an hour, for the notice when a new one starts
  (switch it off in **Options → Notices → Community goals**).

The **EDDN watch**, once you switch it on, keeps one connection open to the EDDN relay (eddn.edcd.io) and only
reads other commanders' public uploads: it sends nothing about you, and the relay sees your IP address, like any
website. Switching it off closes the connection. What its rules keep, the codex entries it heard and the scoreboard
(per app and day, with the uploader IDs the relay passes on, to count commanders) are kept on your PC in
`edexo-eddn-collector.json`, and never sent anywhere.

The browser fetches its filter lists from their publishers once you open it (weekly, YouTube's daily).
Every request is listed in the [privacy policy](public/legal/privacy.html), which ships with the app.

## Running it

The packaged app is a small launcher window; the app itself opens in your browser.

```
npm install
npm run dev            # Vite (5173) + API/WS (7111)
npm run electron:dev   # build, bundle and launch the Electron launcher
npm run dist:win       # portable .exe + CLI build into dist/
```

Point it at your journal folder from the launcher (**Settings → Journal folder**) if it is not in the default
`Saved Games\Frontier Developments\Elite Dangerous`.

### Ports and network modes

|                        | Binds            | Who can reach it                             |
| ---------------------- | ---------------- | -------------------------------------------- |
| `npm run start:client` | `127.0.0.1:7111` | this PC only                                 |
| `npm run start:server` | `0.0.0.0:7111`   | this PC **and every device on your network** |
| desktop app            | `127.0.0.1:7111` | this PC; with **LAN access** on, `0.0.0.0:7111` and your network too |

The desktop app (`.exe`, AppImage) has a **LAN access** switch in the launcher's **Network
settings**: off for a new install, so only this PC can open it; on for an install that already had
it. It applies after a restart.

Server mode exists so you can put the app on a second monitor, a tablet or a phone. It also means
the mutating endpoints (settings, exobiology reset, which system you are viewing) are reachable from
the LAN, so every non-loopback client must present an **access key**:

- the key is minted on first server-mode launch and stored beside your user settings
  (`%LOCALAPPDATA%\ED Exo Compare\edexo-compare-lan-key.txt`);
- the launcher's **Settings → Network settings → LAN** links already carry it as `?k=…`; open one on a device
  and it stays paired for a year via a cookie;
- requests from this PC never need it, so nothing about the local experience changes;
- delete the key file to un-pair every device.

Pass `--local` (or `--host 127.0.0.1`) to bind to this PC only, and no key is used at all.

If Windows has reserved 7111 (Hyper-V, WSL and Docker take blocks of ports when Windows starts), the app moves
to the first free one of 17111, 27111, 37111 and 47111 and remembers it, so a phone's links stay put. A port given
with `--port` is never moved from, and 7111 held by another copy of the app is reported, not moved from.

## Development

```
npm test               # vitest over the pure logic (matching, payouts, layout, cache encoding)
npm run lint
npm run typecheck      # everything: server, client, tests, electron, launcher
npm run typecheck:server
npm run typecheck:tests
```

### Measuring it

Accuracy is a measurement, not an opinion. The probes run against your own journal cache and the
species database, and print both scenarios — FSS-only and post-DSS — because a number for one of
them alone does not count.

```
npm run probe          # recall, ambiguity, precision, decidability, missing gate
npm run rank-probe     # mean rank, top-1, top-3, calibration buckets
npm run fixture        # regenerate the 20-body golden candidate fixture
```

`missing gate` is the one to watch: bodies where the app offers fewer candidates than the game
itself reports signals. It needs no ground truth to prove, and it should stay at zero.

### The feeder

The feeder builds species profiles from a local corpus of Spansh exports hydrated against EDSM (the
profiles before 1.4.0; still the tool for your own dumps). That corpus is a build input and is not in this
repository. The shipped model data rests on far more bodies, so the commands leave it alone when the local corpus is
smaller, and say so; `--allow-downgrade` replaces it.

```
npm run feeder -- status              # what the corpus holds vs what the app ships
npm run feeder -- import <file.csv>   # the one manual step
npm run feeder -- run [species...]    # hydrate, analyse, install
npm run feeder -- rebuild [species...] # rebuild profiles from packs on disk, no network
npm run feeder -- pack [species...]   # fold loose sample files into per-species archives
```

`EDEXO_PERF=1` turns on the server-side performance log — timers, counters and payload sizes
reported every 30 s. It is a no-op otherwise, so it stays compiled in permanently:
`npm run dev:perf` or `npm run start:client:perf`.

## Layout

```
src/server/     journal merge, species matching, the ranking model, HTTP + WS
src/client/     the React app, and the second screen
src/shared/     types and pure helpers used by both
src/feeder/     corpus → shipped species profiles
scripts/        the feeder CLI and the accuracy probes
data/species/   the species database, one folder per genus
public/         launcher, the transparent HUD overlays, and the privacy policy and terms (legal/)
electron/       launcher window
src/cli/        the console build's commands
tests/          vitest suites
e2e/            Playwright tests against the dev server
docs/           internal notes and research — not tracked, see .gitignore
```

## Credits

Built on these communities' work, none of them affiliated with this project:

- **[Spansh](https://spansh.co.uk)** — where this project started: its Exomastery dumps, the species
  profiles built from them, the galaxy dump behind the genus chances, the stations and neutron
  stars on the galaxy map, and the material traders and technology brokers of the Engineering tab.
- **[EDSM](https://edsm.net)** — body records, system coordinates and the codex dump behind the rarity
  tiers.
- **[ED-DSN](https://ed-dsn.net)** — the species photographs.
- **[EDDN](https://github.com/EDCD/EDDN)** (Elite Dangerous Data Network) — other commanders' live
  scans, the test set every prediction is checked against.
- **[EDGalaxyData](https://edgalaxydata.space/EDDN/)** by CMDR Bravada Cadelanne — EDDN's messages
  kept day by day since 2017: the sightings the species profiles are built on, the honk counts behind the planet
  odds, and the test sets every prediction is checked against.
- **[EDAstro](https://edastro.com)** by CMDR Orvidius — the codex sightings behind the galaxy map's index and the
  region tables, the nebula and Guardian-site coordinates, carriers, points of interest and galactic records, the
  gas giants' helium behind the helium-rich mark, and the sector lists behind the Wolf-Rayet list.
- **[ED-Procgen_ID64-XYZ](https://github.com/Intergalactic-Astronomical-Union/ED-Procgen_ID64-XYZ)** — the
  rules behind the predicted system positions of a boxel (the hash and the dice a system's place is rolled with),
  used as the reference; no source of it is in EDEXO. Its authors' **[publications](https://github.com/Intergalactic-Astronomical-Union/publications)**
  (public domain) give the catalogue systems the predicted positions are placed around.
- **zannyuk** — the galaxy map's picture of the Milky Way, a galaxy map made entirely of in-game screenshots
  and [shared on r/EliteDangerous](https://www.reddit.com/r/EliteDangerous/comments/4b95yy/65k_resolution_galaxy_map_made_entirely_of_ingame/) for anyone to use.
- **[Canonn Research Group](https://canonn.science)** — the optional upload of your discoveries. Its
  Bioforge figures and codex reference were used later to check one rule (Bacterium tela) and the colour
  variants' names; the project did not start from Canonn, and its rules do not come from there.
- **Engineering data**: **[EDSY](https://github.com/taleden/EDSY)** by taleden (blueprints, their materials and
  modifiers per grade, experimental effects, modules, and the ships' and modules' base values the build comparison
  works from), **[coriolis-data](https://github.com/EDCD/coriolis-data)**
  (which engineers offer what), **[EDDI](https://github.com/EDCD/EDDI)** (the engineers' bases),
  **[FDevIDs](https://github.com/EDCD/FDevIDs)** (material grades and names) and
  **[EDEngineer](https://github.com/msarilar/EDEngineer)** by msarilar (synthesis, technology broker unlocks,
  engineer unlocks, on-foot mods, and the Laboratory's Guardian recipes);
  **[ed-odyssey-materials-helper](https://github.com/jixxed/ed-odyssey-materials-helper)** by jixxed for the frame
  shift drive constants. The game data in all of them is Frontier's.
- **[Ghostery's adblocker](https://github.com/ghostery/adblocker)** (MPL-2.0), with the
  [EasyList](https://easylist.to) and [uBlock Origin](https://github.com/uBlockOrigin/uAssets) filter
  lists — the browser's blocking.

Full attribution in [NOTICE.md](NOTICE.md).

## Inara helper for Colonize (Chrome, optional)

Colonize finds sellers through Spansh on its own. To add Inara's buy searches too, load the helper in
[`chrome-extension/`](chrome-extension/): Chrome → `chrome://extensions` → Developer mode → **Load unpacked** →
that folder. On an Inara buy search (Colonize's **Inara** button opens one), use **EDEXO Colonize: → Scrape info**
in Inara's top bar; the result lands in `Downloads\EdexoColonize\inara`, which Colonize reads by itself.

## Support

EDEXO is free and stays free. If it helps you, you can [buy me a coffee](https://ko-fi.com/bahuckel) —
entirely optional; nothing in the app is behind it.

## Licence

Three parts, three licences:

- **Code — [PolyForm Noncommercial 1.0.0](https://polyformproject.org/licenses/noncommercial/1.0.0), since
  1.3.0.** Use it, change it, fork it, make your own builds — for anything non-commercial — and keep the
  `Required Notice` line from [LICENSE](LICENSE) with every copy. Selling it, or any part of it, or using it
  to make money is not allowed. Two additional permissions, in [LICENSE](LICENSE): **streamers and video
  makers** may show the app and its HUD in monetised content with no licence step and no credit needed, and
  a non-commercial fork may **take donations** as long as nothing is put behind a payment. Releases up to
  and including 1.2.20 were MIT, and copies of them stay MIT.
- **Data — [CC BY-NC-SA 3.0](https://creativecommons.org/licenses/by-nc-sa/3.0/).** The `data/`
  folder and the data tables generated into the code: credit the sources, no commercial use, share
  alike. Part of it is derived from [EDAstro](https://edastro.com)'s content, which carries this
  licence, so the data carries it too. Details, and the EDAstro-derived files, in
  [`data/LICENSE-DATA.txt`](data/LICENSE-DATA.txt). Releases 1.1.0–1.2.7 shipped those files under
  the MIT notice by mistake; the notice applies to them as well.
- **Photographs — Frontier's.** They are screenshots of Elite Dangerous; the game and its artwork
  belong to Frontier Developments and are under Frontier's terms, not either licence here.

If you build on the code, the `Required Notice` line is part of the licence; a link back as well —
"based on EDEXO by Bahuckel, https://bahuckel.com/projects/edexo-compare" — is appreciated. For the
data, credit is part of the licence too.

**Every photograph in the app is labelled with where it came from**, and the label is the answer:

- **`Photo by Bahuckel — CMDR <name>`** — contributed. That commander took it themselves and gave it
  to this project knowingly: either the project owner's own, or a commander who photographed a
  species for the project or offered an existing shot in support of it. These are listed by file in
  [`data/species/photo-credits.json`](data/species/photo-credits.json).
- **`Photo from: https://ed-dsn.net/ and its respective owner`** — sourced from the
  [ED-DSN](https://ed-dsn.net) community. Here with ED-DSN's agreement while replacements are
  photographed, and the standing credit for anything not named in that manifest.

So a named commander under an image means its author agreed to it being here; the ED-DSN line is the
default, which is why an image can never quietly pass as contributed. Any rights holder who would
prefer theirs removed can ask and it will be, with no justification needed — see
[NOTICE.md](NOTICE.md).

Elite Dangerous, its artwork and game content remain the property of Frontier Developments; see
the [terms](public/legal/terms.html).

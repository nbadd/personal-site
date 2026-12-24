# Projects, writing, and research

Nikhil Baddam's static website at https://nikhilbaddam.com/.
The homepage has no visible title; it opens with the nav and lists every
project, essay, and research paper in one dated table.
It shares the plain, Web 1.0 look of Borrowed in Boston: black Arial on white,
blue/purple links, a pipe-separated nav, rule dividers and grey-bordered tables.
Each row has the date and the title with a one-line description. A small
colored square before each title marks its kind (green projects, orange writing,
purple research); the nav doubles as the legend. Clicking a legend entry
filters the table to that kind (`/#projects`, `/#writing`, `/#research`) and
clicking it again shows everything. Essays and project collages use the same type,
links and rules from `styles.css`.
Existing essay and project URLs are preserved.

## Preview

Serve this directory with any static web server, for example:

```sh
python3 -m http.server 8000 --bind 127.0.0.1
```

Open `http://127.0.0.1:8000/`. The dashboard needs HTTP to load its local JSON.
There is no package installation or build step.

## Edit

- `index.html`: the dated table of projects, writing, and research. No JavaScript is needed.
- `styles.css`: shared plain styling for the homepage table, essays and project pages.
- `what-we-lose-in-the-pursuit-of-insight.html`: essay text and links.
- `assets/`: writing and project thumbnails.
- `projects/midterm-sentiment/`: standalone dashboard and saved weekly aggregates.
- `projects/chess/`: chess review and training page (Step 1: learning from past games), with nightly data from Chess.com.

The legacy `/#projects` and `/#writing` links now open the table filtered to
that kind. The previous `projects.html` redirect and writing/adventures redirects
still work.

## Tile dates

- I suck at chess: December 20, 2026, the day the page was built from the
  Chess.com game export of the same date.
- Midterm Sentiment Analysis: October 7, 2026, the date selected by the owner
  for the project tile. The saved dataset begins earlier, on August 10, 2026.
- Writing: September 17, 2026, preserved from the existing essay metadata.
- FedAwards: July 9, 2026, the original initial-deploy commit
  (`6aa1accb42b28ee92d2132fecd2b3b1f1cf4f54e`).
- Chronos: June 17, 2026, version 1.0 in the official App Store version history:
  https://apps.apple.com/ca/app/chronos-history/id6780136606.
- Research: April 18, 2019, the journal issue publication date for
  “Unfolding Pathways of Hen Egg-White Lysozyme in Ethanol,”
  https://doi.org/10.1021/acs.jpcb.9b01694.
  The paper was published online separately; the tile uses the issue date.
- Haptic Glove: 2018–2020, the span selected by the owner; sorted by its end year.
- Wind Tunnel: December 2, 2017, the date selected by the owner.

Dates use original project/research records, rather than the later date each
project was imported into this personal-site repository.

## I suck at chess

The "I suck at chess" tile opens `/projects/chess/`, Step 1 of a chess training
process: learning from past games. The page reads `projects/chess/data.json`,
which the `Update chess data` workflow (`.github/workflows/chess-data.yml`)
rebuilds every night at 03:23 India time from the Chess.com Published-Data API
for titan164, and again whenever the analysis code changes. The workflow also
asks GitHub Pages to rebuild after it commits.

- `tools/update.js` fetches every monthly archive (one request at a time),
  replays the games and analyses the latest 100 with `engine.js`, a small
  material-counting engine (move generation plus a capture search; no
  Stockfish). It ranks mistake types by how many losses they decided, picks
  puzzles (punished mistakes ordered by that ranking, missed wins, and winning
  moves found), records how often each trainer line is reached and where the
  player leaves it, and writes `data.json`. It only rewrites the file when the
  games change. Run it locally with `node projects/chess/tools/update.js`.
- `lines.js` holds the opening trainer (London System, Caro-Kann,
  Nimzo-Indian; 17 lines with an explanation of every move on both sides).
- `curated.json` keeps hand-written notes for some puzzles, keyed by opponent
  and move number.
- `sim.js` is the Simulator: an untimed game against Stockfish made to play
  like a person at a chosen rating (it picks among Stockfish's top 8 moves with
  rating-dependent noise, plus occasional natural-looking blunders). Every move
  the player makes is checked at depth 14 and labelled by the drop in winning
  chances (Lichess thresholds), with the best move, a retry option and a chart
  of winning chances. An unfinished game is kept in localStorage.
- `stockfish/` holds unmodified Stockfish.js 19 lite single-threaded release
  files (WebAssembly, GPLv3; see `stockfish/README.txt`). They run in a Web
  Worker and need no special server headers.

Styling follows the live Borrowed in Boston site (plain Arial on white, blue
links, rule dividers, grey-bordered tables). The text is an objective review,
not a first-person narrative. Learned lines and solved puzzles are kept in the
visitor's localStorage. Opponent names are public Chess.com usernames.

## Midterm Sentiment Analysis

The project tile opens `/projects/midterm-sentiment/`. It includes state/week
selection, sentiment charts, sample sizes, and the Jev methodology walkthrough.
The current public dataset is a static snapshot for August 10–October 18, 2026:
six states, twelve candidates, ten weeks, and 120 candidate/week observations.
Partial coverage remains marked on the dashboard.

`weekly-results.json` contains aggregate counts only. The website has no API keys,
database, raw X post text, post IDs, author IDs, or paid API requests. It does not
automatically fetch new posts or synchronize future local collections.

The source project is maintained separately as Midterm Sentiment Analysis. To refresh the
published frontend and aggregate snapshot, run this from its local checkout:

```sh
.venv/bin/python -m snapshot.export_site ../personal-site/projects/midterm-sentiment
```

The exporter writes an explicit six-file bundle from saved results. Review and
commit those generated files in this repository, then push `main` to deploy.
Do not copy the source project's `data/`, `.env`, raw archives, or local reports.

## FedAwards

The FedAwards tile opens `/projects/fedawards/`. This is the complete app hosted
on the personal website, adapted from `nbadd/fedawards` commit
`cdb6a03f9f66f069d72066af8c76f6ff97ec46c0`. It is a single static HTML file,
with no dependence on the `fedawards.io` domain.

Recipient searches and award-detail enrichment call the public USASpending.gov
API directly from the browser. Chart.js 4.4.0 and its data-label plugin 2.2.0 load
from jsDelivr. There is no separate application server, API key, or database.
The list can be filtered and sorted; annual/quarterly charts prorate contract
values over their periods of performance, and CSV exports reflect the filter.
These charts are not a record of actual cash payments by date.

The former `?q=recipient` search links also work on the new project path. Large
recipient searches can take time: the existing app retrieves all search pages
and then requests details for each returned award. API requests time out
after 30 seconds. Search failures show an error rather than an empty result;
failed detail lookups retain search values with a visible count warning.

Keep `fedawards.io` online during testing. Do not detach its domain, disable its
deployment, delete its repository, or cancel its registration until the owner
has tested and approved the replacement. Test search, details, filters, sorting,
annual/quarterly charts, CSV export, query links, and navigation on the personal
domain before retiring the old site. No domain/DNS settings were changed for
this integration. The personal-site copy is maintained in this repository.

## Chronos

The Chronos tile opens `/projects/chronos/`, a browser build of the separately
maintained `nbadd/chronos-history` app. It includes year search, BC/AD selection,
random discovery, event cards, and saved AI Origins timelines. Some events have
no saved precursor timeline and display that explicitly. Its historical
dataset currently contains 497 events through 2024. The web build has no API key
and makes no paid requests when a visitor explores events.

The native app's `master` branch is unchanged; web source lives on the separate
`codex/chronos-web` branch in the private Chronos repository. This public
repository contains only the exported browser assets. To update it, run this
from the Chronos checkout with its dependencies installed:

```sh
node scripts/export-web.mjs --dest /absolute/path/to/personal-site/projects/chronos
```

The exporter requires saved Origins for every event, disables environment-file
loading and client variable inlining, checks the output, and copies an explicit
asset bundle. Review and commit the output here, then push `main` to deploy.
Do not copy `.env`, source files, local generation ledgers, or native build files.

## Wind Tunnel

The Wind Tunnel tile opens `/projects/wind-tunnel/`, a photo and video collage of
a cardboard wind tunnel from December 2017. Media lives in
`projects/wind-tunnel/media/`: web-sized JPEGs and short muted H.264 loops
(with poster frames) cut from the original iPhone photos and videos. The tile
thumbnail is `assets/wind-tunnel-tile.jpg`, a crop of the finished tunnel photo.

## Haptic Glove

The Haptic Glove tile opens `/projects/haptic-glove/`, a photo and video collage
of the 2018–2020 glove, which moved from magnetorheological fluids to an
electrorheological design with thin wire electrodes. Media lives in
`projects/haptic-glove/media/`, cut from the original iPhone photos and videos
the same way as the Wind Tunnel page. The tile thumbnail is
`assets/haptic-glove-tile.jpg`, a crop of the finished glove photo.

## Deploy on GitHub Pages

This site is served by GitHub Pages straight from the repository root of the
`main` branch, with no build step. Every push to `main` deploys automatically,
usually within a minute. `CNAME` sets the custom domain `nikhilbaddam.com`, and
`.nojekyll` makes Pages serve the files as-is instead of running Jekyll.

GitHub Pages lets browsers cache pages for up to 10 minutes, so a just-deployed
change may need a hard refresh to appear.

# TERN

Standalone interactive page for the TERN paper. The page centres on ship encounters. It plays recorded and simulated tracks, compares the predicted distance with and without a turn, and follows the three decision tables H, D and B in a single flow chart. The interface is in English.

![M12 opening view](docs/view.jpg)

[Same view with the analysis panel open](docs/analysis.jpg) · [Dawn light](docs/morning.jpg) · [Large container ship](docs/large.jpg) · [Bulk carrier](docs/bulk.jpg) · [Tanker](docs/tanker.jpg)

By default the interface shows only graphics and key figures, and smaller captions appear on hover. Press **I** or the detail button at the top right to show all text at once.

## Live demo

Double-click `TERN.html` and use the full-screen button at the top right to start presenting. Multi-ship Control, TERN 2 and S1 are selected by default, and the view is paused directly above and behind the stern. In the simplified mode the values below appear only on hover, so you may want to press **I** first to show all text.

1. Click **Next decision**. The view pauses at 02:30. S1 is overtaking R1. If it holds its course, the predicted closest distance between the two ships is 0.06 nmi. After a 7° turn to port the predicted distance is 0.62 nmi, an increase of 0.56 nmi.
2. Click [No turn](docs/cpa.jpg) and [7° left](docs/turn.jpg) to switch between the two predictions. Arrows mark each ship's direction of travel, and the line between the rings marks the closest distance. Both distances on the left refer to S1 and R1.
3. Click **Analysis** to open the [live flow chart](docs/decision.jpg). The comparison card moves to the left. Start with the highlighted cell in table H. The closest distance is below 0.30 nmi and the drawn value of 5.33% is below the turn threshold of 5.65%, so the decision enters branch D. The target gap for overtaking is 0.53 nmi (0.5315 on hover).
4. Drag the timeline to 27:00 to see the [return check in table B](docs/return.jpg). Table B is looked up by the gap after resuming the plan and the encounter state. Here the return conditions are met and the bottom of the panel shows **Resume plan**.
5. Switch to Own-ship Control and click **Next decision** to jump to 32:00. [S1 turns 9° to starboard](docs/crossing.jpg) to give way to R3, and the predicted closest distance rises from 0.22 nmi to 0.60 nmi. Drag to 36:00 to see a return request that is rejected.

## Standalone deployment

Unzip the locally generated `TERN_Page-static.zip` into a static site directory, or deploy all files in `dist/` directly. The entry point is `index.html`, and assets use relative paths. The replays, decision tables and exact table row and column indices for both cases ship with the site. Neither building nor visiting the page requires a connection to apagent. After changing the source, rebuild and treat the latest `dist/` as authoritative.

## Running locally

For an offline preview, double-click `TERN.html`. This single file contains both cases, the ship models, fonts and video, and can be rebuilt with `pnpm offline`. It is a local preview artifact and is excluded from Git. GitHub Pages uses the multi-file build described below.

Use Node.js 24 and pnpm 11. The project includes all site data, ship models, the lockfile covering the font dependencies, and the fallback video. Building and running do not need the original research repository, Python, raw AIS data or an external CDN.

```sh
pnpm install --frozen-lockfile
pnpm dev
```

For the production version, use these commands.

```sh
pnpm build
pnpm preview
```

`pnpm build` first validates the cases, models and paper table, then runs type checking and the Vite build. Copy `dist/` to any static HTTP server. If you already have a build and Python, you can run `python -m http.server 8000 --bind 127.0.0.1 --directory dist` in this directory and open the [local preview](http://127.0.0.1:8000/). Opening the development entry `index.html` by double-clicking runs into browser restrictions on loading modules and data files.

## GitHub Pages

Use this directory as the repository root and keep `.github/workflows/pages.yml`, `pnpm-lock.yaml`, `data/` and `public/`. Git ignores `node_modules/`, `dist/` and `.tmp/`. Set the Pages build source to GitHub Actions. After a push to `main`, the workflow builds and uploads `dist/`. Assets use relative paths, so GitHub Pages subdirectories are supported. The workflow can also be triggered manually from the Actions tab.

Before publishing, you can set `VITE_PAPER_URL` and `VITE_CODE_URL` in the repository's Actions Variables. Locally, put them in `.env.local`. Paper is hidden when its variable is not set. On a standard GitHub Pages domain, Code points to the current project repository by default. If the research code lives in a separate repository, set `VITE_CODE_URL` to that repository's address. Locally, Code is hidden when it is not set. Once the paper is public, update `VITE_PAPER_URL`.

## Viewing and controls

- The top bar selects the case, the run (5 TERN runs, the human record, and keeping the plan), the ship to follow and the lighting. The bottom bar shows the encounter state and current action, and the detailed mode (**I**) adds heading and speed. Drag the timeline to reach an exact time. Coral ticks mark avoidance commands of the followed ship, and cyan ticks mark returns to the plan. Opening or closing any floating panel leaves the bottom bar layout unchanged.
- **ECDIS** at the bottom left is centred on the followed ship and shows 6-minute course vectors of nearby ships, planned routes and range rings. The range is chosen automatically or manually. Press **E** to toggle it, and press **U** or the round button at its top left to switch between north up and head up. The choice is remembered.
- Hover over any ship in the 3D view or ECDIS to show a fixed-size information card with dimensions, heading, course and speed, range and bearing, and CPA/TCPA.
- **Analysis** and the help menu open from the right. The **Forecast** comparison card moves to the left when the analysis panel is open, so both can be open together. Opening or closing a panel keeps the camera, zoom and playback position. The analysis panel is closed by default. Press **F** to toggle the same flow chart, whose tables, branch arrows and current result update in place every 30 seconds of simulated time. If the window is too short, scroll inside the panel.
- **H** is looked up by encounter type, predicted closest distance and time to the closest point. Brighter cells mean a higher estimated share of crews starting to turn within one decision step. The turn threshold is this share minus the background rate, with a lower bound of zero. The highlighted cell comes from the original bins stored in the log.
- **D** marks the target gap for the current encounter type. For an ordinary avoidance or an urgent turn, the first choice is the smallest turn that meets the gap to all ships and complies with the rules for the limiting ship.
- **B** checks whether the ship can return to its plan when it is off plan and takes no avoidance action in this step. A cell is highlighted only when a return draw is made. A return request is rejected if the gap after returning would be smaller than the present gap and below 0.30 nmi. When neither avoidance nor return is triggered, the middle arrow points straight to holding course.
- Between two 30 s records, controlled ships are integrated with the ship response model used in the simulation (first-order heading response after a 30 s command delay with a turn-rate limit, first-order speed response, 5 s steps). The deviation from the record is within 0.3 m. Tracks and ship positions use the same motion model. The Recorded mode interpolates along the AIS record and draws the 3D track with one point per second.
- In normal replay, the solid cyan line follows the path travelled by the ship's centre, and the pale blue line ahead shows the rest of the replayed track. The light dashed line extends from the initial position along the planned course. Resuming the planned course and speed does not force the ship back onto this line, so it may keep a lateral offset. In the forecast mode, the animated cyan dashed line starts at the decision position and shows the path predicted under the command selected at that moment.
- **Forecast** shows the avoidance prediction nearest in time from the current camera. **Next decision** jumps to the next avoidance command, pauses and switches to a top-down view. The comparison card on the left shows the track after the turn by default, and **Map** offers automatic, holding the original course, the fan of candidate courses, or the chosen turn. Playing again or dragging to another time closes the command snapshot and returns to the live track. At widths of 980 pixels or less, the analysis and forecast panels are shown one at a time.
- Ship models differ by type (container ship, bulk carrier, tanker, fishing vessel, patrol vessel, passenger ship, sailing vessel, generic small craft), and the main ship of each case has a dark blue livery. Container ships come in two sizes with separately designed container bays, bridge and funnel. At close range, the reflection of the followed ship moves with the ripples. Sea and sky share one lighting model, nearby swell and wakes share the wave height, and fine ripples are filtered by pixel footprint and playback speed. Weather, waves and foam are visual simulations for presentation and freeze when paused.
- Camera 1 follows from directly above and behind the stern along the ship's centreline, camera 2 is on the bridge, and camera 3 can be moved freely. Drag or zoom in the top-down decision view to take over the camera.
- Ship models are scaled to the length and beam in metres given in the scene files, and estimated values are labelled "estimated". Distant ships use a logarithmic depth buffer, so superstructures do not flicker from limited depth precision.
- Daylight / Dawn at the top right switches the lighting, and adding `?light=morning` to the address opens the dawn light directly. Without WebGL2, the replay falls back to true-scale 2D tracks and ship markers.

| Key           | Function                                                                           |
| ------------- | ---------------------------------------------------------------------------------- |
| 1 / 2 / 3     | Stern / bridge / free camera                                                       |
| Space         | Play or pause                                                                      |
| A / F         | Forecast layer / decision panel                                                    |
| E / U         | Toggle ECDIS / north up or head up                                                 |
| I             | Simplified mode or detailed text                                                   |
| H / Esc       | Hide or show the interface / leave hidden mode or close panels one layer at a time |
| P / Shift + P | Screenshot at the current size (4K by default) / 8K                                |

In the free camera, the left button orbits, the right button pans along the sea surface and the wheel zooms. The question-mark menu sets the export size and whether 3D markers are included. Exports do not contain text controls.

## License

The code is released under the [MIT License](LICENSE). Ship models, liveries and scene effects were created for this project. The track data are derived from Danish historical AIS data, and the applicable terms are described in the [data and verification notes](docs/verification.md#data-source-and-release). License texts for the fonts and front-end components are in `public/licenses`.

## Directory and verification

| Path               | Contents                                                                                 |
| ------------------ | ---------------------------------------------------------------------------------------- |
| `src/`           | TypeScript, 3D rendering, cameras, page and data parsing                                 |
| `public/scene/`  | M12 and O09 only, as JSON with a JS fallback of the same content                         |
| `public/models/` | 8 ship types, 9 original glTF ship models, Meshopt compression                           |
| `public/media/`  | Still image and short video used without WebGL2                                          |
| `data/`          | Replay metrics from the paper and the original Table S1, used for build checks           |
| `tools/`         | Validation, modelling, browser tests and optional research data refresh                  |
| `docs/`          | Verification record, screenshots used here and the license of the original exporter code |

`pnpm test` checks the data on its own. After `pnpm build`, `pnpm smoke` tests the interactions and the 4K and 8K screenshots in an installed Chrome, `node tools/fallback.mjs` tests the fallback path, and `node tools/performance.mjs` measures frame rate and resource use. Set the environment variable `BROWSER_CHANNEL=msedge` to use Edge.

`pnpm models` regenerates the ship models. `node tools/media.mjs` records the video again from the built interactive page. It needs Chrome and an FFmpeg with libx264, and the `FFMPEG` environment variable can point to the executable. Rebuild after recording.

[Research data and verification notes](docs/verification.md)

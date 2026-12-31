# Data and verification notes

## Case sources

This project shows only the two cases below. The data were refreshed on 2026-12-31 from the revised run of the method (`full_v2`, TERN 1.1.0). The research-side source is `output/full_v2_cases/showcase/package/data`. The case numbers M12 and O09 are names of this page. The package of the revised run uses other names, so the exporter finds each case by its encounter number.

| Case | Encounter number | Main run | Controlled / recorded ships | Step | Main ship avoidance / return |
| --- | --- | --- | --- | --- | --- |
| M12 | 2026-08-25#354 | agent2 | 5 / 11 | 30 s | Step 5 / 54 |
| O09 | 2026-09-01#406 | agent1 | 1 / 16 | 30 s | Step 64 / 141 |

M12 replays a multi-ship closed loop, and O09 replays a single ship. Each case is replayed 5 times with the original random seeds. In total there are 2,870 decision-step records of controlled ships and 16 avoidance commands. Avoidance times, turn angles and return times match the log item by item. For each command, the current speed level is taken from the original action plane, with one course every 5°. After export, the data were compared item by item with the original `planes.npz`. All 407 gaps and compliance flags for M12 and all 185 for O09 agree.

Planar coordinates in the source data are in metres, with x to the east and y to the north. The rendering maps them to (x, 0, −y). The front end interpolates positions with cubic Hermite curves from the course and speed vectors. Recorded ships show the AIS heading and fall back to the course over ground when no heading is reported. Angles are unwrapped before interpolating across 360°. No track is invented for periods in which a ship has no observations.

The 3D scale line connects the two CPA positions recomputed for the current limiting target, and its reading is `d_m / 1852`. The minimum gap in the command log covers all relevant ships, so its source and precision differ. For the M12 main run, the figure shows 0.06 → 0.62 nmi, while the logged minimum gap of the new command is about 0.60 nmi. For the O09 main run, the figure shows 0.22 → 0.60 nmi, while the log gives about 0.57 nmi. The exporter checks the error between the log and the value recomputed over all ships. The largest absolute differences in the two cases are 0.0287 and 0.0425 nmi, against a tolerance of 0.05 nmi. The value 0.3 nmi is used only as a numerical threshold.

Ship appearance is illustrative. Cargo ships are mapped by length to container ships or bulk carriers, divided at 200 metres. Container ships use different arrangements of containers, bridge and funnel on either side of 280 metres, and the main ship carries fictional TERN lettering on its hull. R11 in M12 and R7 and R14 in O09 have no length or beam in either the case or the AIS static table. They keep the original exporter's default length of 30 metres and estimated beam of L/6.5, and both the data and the interface mark them as estimated. Models, deck equipment, liveries, weather and wakes were created for this project. No third-party ship models, ship names or brands are used. Each ship's planar track is kept separate from the rendering of its attitude.

## Decision panel

The table lookups and branch order follow `Policy.when`, `Policy.back`, `decide`, `select` and `check` in apagent's `src/apagent/agent.py`. The page uses the rule branches and drawn values already recorded, and neither playback nor dragging the timeline draws new random numbers. Compared with the first release, the revised method keeps an overtaking relation once it has started and leaves out ships that are already moving away. The tables H and D, the encounter types and the turn thresholds are updated accordingly. The tracks, commands and returns of all runs are unchanged, except run 4 of M12, in which S1 now turns 7° instead of 6°.

- `h_dcpa_bin`, `h_tcpa_bin` and `b_plan_bin` record the bins before rounding. Indices start at 0, and −1 means no cell is highlighted at that step. Table H has 13 rows and 7 columns. Its last row starts at 1.5 nmi, and the final 30-minute tick on the horizontal axis corresponds to the model's 30.01-minute boundary. Cells are drawn at equal width following the original bins. Table B has 8 rows and 2 columns, with the columns split by whether the closest point after resuming the plan has passed.
- The build checks, step by step, the table H probability after subtracting the background rate with a lower bound of zero, the table B request probability, the priority order of the four branches and the conditions for rejecting a return. The highlighted cell is set by the recorded row and column. Browser tests also check that boundary ticks and the highlight box align with the cells, the commands and return in M12, the rejected return in O09, and the last row and time-rounding boundaries.
- The page shows only the sampled candidates at command times and the logged results. The full action plane cannot be recomputed from the sparse samples. The priority order of command selection and its fallback logic are executed on the research side. Neither case triggers the urgent branch, which starts below 0.2 nmi and 6 minutes.

## Research results

`data/replay.json` takes the data for the three methods from `sets.replay` in `output/full_v2/scene_metrics/summary.json`. The Replay part of `tern_figures_v2/out/tab/tableS1.tex` is used to check the four statistics over 2,222 encounters. Every build compares the 12 rounded values one by one. This overall sample is reported separately from the two individual cases shown on the site.

## Verification on the local machine

Screenshots of the running page are available for the [opening view](view.jpg), the [same view with the analysis panel open](analysis.jpg), [low-angle dawn light](morning.jpg), the [predicted closest distance](cpa.jpg) and the [decision panel](decision.jpg) (1600 × 900, retaken on 2026-12-23; the analysis, decision and return views on 2026-12-31).

- Browser tests also check that the elements of the bottom bar keep their positions when ECDIS, the forecast, the analysis and the help are opened or closed, that the I key switches between simplified and detailed modes, that the U key switches ECDIS between north up and head up, and that the analysis panel updates in place between replay steps while the element under the pointer stays the same.

- Browser tests cover the GitHub Pages subpath `/TERN_Page/` and the local `TERN.html` without a network connection. They include both cases, the followed ship, cameras, paused still frames, lighting changes, distances before and after a turn, the candidate fan, charts, the 390 × 844 mobile layout and the 2D fallback without WebGL2.
- Analysis shows H, D, B and the branch arrows in one panel. Browser tests check that 91 H cells, 5 D targets and 16 B cells are visible on the same screen and that the tables do not cover the merging arrows. The tests cover holding course, ordinary turns, and return requests that are accepted and rejected.
- At 60× speed, starting from 00:48, 85 frames were sampled at each of 1366 × 768, 1920 × 1080 and 390 × 844. Before the change, the varying width of the clock text moved the left end of the track by about 14.84 pixels at 1920 × 1080. With a fixed width and tabular figures, the range of the track's left end and width is 0 in all three groups, and positions computed from the slider's actual travel never move backwards.
- At 1024 × 720, 1280 × 720, 1366 × 768, 1440 × 900 and 1920 × 1080, the turn comparison and analysis panels were opened together and both tracks of all 16 avoidance commands were stepped through. In all 160 states, the labels of the two ships and the closest-distance reading stay clear of the panels and the replay controls.
- With the stern camera paused, an 806 × 500 pixel area without controls was compared before and after opening Analysis, and the pixels are identical. The tests also compare the camera matrix, orbit centre, positions of the top and bottom controls, the position of the closest-distance label in the top-down decision view, and the whole canvas of the 2D fallback mode before and after panels are toggled.
- The first section of M12 was compared before and after the change. Using the original camera directly above and behind the stern at 15× speed, WebGL frames at 1366 × 768 were sampled at a fixed step of 1/60 s, and 60 pairs of adjacent frames were compared after skipping the first 4 frames. In a 340 × 180 area of open sea starting at (50, 80) from the bottom-left corner, the mean absolute change in luminance, computed with RGB weights 0.2126, 0.7152 and 0.0722, fell from 17.46 to 3.00 (0–255). This measures frame-to-frame change in that area, including wave motion, and does not represent the level of flicker under all lighting, positions and devices.
- For all runs and all ships that can be followed, the planar distance between the end of the travelled track and the ship's position at the same time was compared at 1/4, 1/2 and 3/4 of each 3D track segment. The TERN and keep-plan modes reuse the 5-second integration segments, and the error is below 0.000001 metres. The Recorded mode samples once per second, and the largest sampling errors in the two cases are about 0.0344 metres and 0.0143 metres. This test only assesses the consistency between track drawing and position interpolation. The dashed line of the original planned course is fixed at the starting point and is not part of this comparison.
- One time was taken within each interval between adjacent samples, and the page's interpolation function was cross-checked independently with the equivalent cubic Bézier formula. Over 5,380 checks, the component error is below 0.000001 metres. This test verifies the interpolation code and does not estimate the measurement error of the raw AIS data.
- In headless Chrome on the local machine with an RTX 3080 Ti Laptop GPU, single measurements of the stern view, forecast and candidate fan during playback gave 98–100 fps at 1080p and 1440p. With a simulated 10 Mbps connection, 70 ms latency and the cache disabled, the first frame took about 3.1 seconds. Results vary with device and network, and real phone hardware and projectors were not covered.
- Offscreen PNGs at 3840 × 2160 and 7680 × 4320 were checked for tiling and complete composition, and the current viewport size stays unchanged.
- 4K and 8K output uses separate tiled render targets. Both sizes work, and the actual time and memory needed depend on the device.

## Optional source data refresh

Building, deploying and viewing the site only read the snapshots inside the project. Rerunning the research simulations and reading the unpublished raw AIS data require the original research environment, which is needed only to refresh the data. The public site does not include the raw AIS data, the ship identifier mapping or the model parameter files.

Run the following commands in a Python environment with the research dependencies installed. `SOURCE` is the path to a trusted copy of the research project, whose configuration file should point to the complete original dataset that you are permitted to use.

```sh
python -B tools/export_scene.py --source SOURCE --case M12 --format both
python -B tools/export_scene.py --source SOURCE --case O09 --format both
python -B tools/refresh_results.py --source SOURCE
pnpm build
```

The exporter is adapted from the apagent project; see its [MIT License](apagent-LICENSE.txt). License texts for the fonts and open-source front-end components are in `public/licenses`.

## Data source and release

The tracks are derived from Danish historical AIS data. For the source, see the [Danish Maritime Authority](https://www.dma.dk/safety-at-sea/navigational-information/ais-data) and the [Danish Emergency Management Agency's AIS page](https://www.brs.dk/da/om-os/organisation/sikre-farvande/ais-data/). The official pages cover free access to historical data and the reuse of public-sector information. No separate license that explicitly permits public redistribution of these derived tracks was found, so the applicable terms should be confirmed before release.

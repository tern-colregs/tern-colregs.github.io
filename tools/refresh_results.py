"""Extract the small, public part of the replay statistics from an optional original run."""
import argparse
import json
from pathlib import Path
from shutil import copyfile

project = Path(__file__).resolve().parents[1]
parser = argparse.ArgumentParser()
parser.add_argument("--source", type=Path, required=True)
parser.add_argument("--run", default="full_v2")
parser.add_argument("--figures", default="tern_figures_v2", help="folder whose out/tab holds Table S1 of that run")
args = parser.parse_args()
src = args.source / "output" / args.run / "scene_metrics" / "summary.json"
raw = json.loads(src.read_text(encoding="utf-8"))
replay = raw["sets"]["replay"]
snapshot = {
    "version": raw["version"],
    "encounters": replay["encounters"],
    "methods": {key: replay["methods"][key] for key in ("agent", "net", "crew")},
}
(project / "data" / "replay.json").write_text(json.dumps(snapshot, indent=2, allow_nan=False), encoding="utf-8", newline="\n")
copyfile(args.source / args.figures / "out" / "tab" / "tableS1.tex", project / "data" / "tableS1.tex")
print("Replay statistics refreshed. Run pnpm test to verify against Table S1.")

"""Refresh the two anonymised scenes from a trusted local research workspace.
Adapted from the apagent exporter (MIT, see docs/apagent-LICENSE.txt).
Only needed to change the research inputs. Website builds work from the shipped scenes.
"""
import argparse
import json
import sys
from pathlib import Path

import numpy as np
import pandas as pd

PROJECT = Path(__file__).resolve().parents[1]
KN, NM = 1852.0 / 3600.0, 1852.0
R_SCENE = 6 * NM
RESP = dict(Tn=1.16, kR=2.5, tau=1.6, delay=30.0, dt=5.0)
W = 30 * 60.0
ENCOUNTER = {"M12": "2026-08-25#354", "O09": "2026-09-01#406"}      # the page keeps these names whatever the case is called in the package of a run
HIST = 4                                                   # 4 steps of 30 s = 120 s of observed velocity


def wrap(a):
    return (a + np.pi) % (2 * np.pi) - np.pi


def own_track(x, y, psi, U, L, psiA, UA, psi_c, U_c, horizon):
    """The own ship under the order (psi_c, U_c), the command (psiA, UA) in force during the delay. core.simulate, one command."""
    P = RESP
    out = [(0.0, x, y)]
    t = 0.0
    while t < horizon - 1e-9:
        pc, uc = (psiA, UA) if t < P["delay"] else (psi_c, U_c)
        vx, vy = U * np.sin(psi), U * np.cos(psi)
        Uu = max(U, 0.3)
        Tp = max(P["Tn"] * L / Uu, 1.0)
        rmax = Uu / (P["kR"] * L)
        e = float(wrap(pc - psi))
        st = np.sign(e) * min(abs(e) * (1 - np.exp(-P["dt"] / Tp)), rmax * P["dt"])
        x, y = x + P["dt"] * vx, y + P["dt"] * vy
        psi = float(wrap(psi + st))
        U = max(0.0, U + (uc - U) * (1 - np.exp(-P["dt"] / (P["tau"] * L))))
        t += P["dt"]
        out.append((t, x, y))
    return np.array(out)


def main():
    a = argparse.ArgumentParser()
    a.add_argument("--case", required=True, choices=("M12", "O09"))
    a.add_argument("--source", required=True, type=Path, help="apagent research directory")
    a.add_argument("--format", choices=("json", "js", "both"), default="both")
    a.add_argument("--run", default="full_v2_cases", help="run whose showcase package holds the replayed case")
    a.add_argument("--configs", default="configs_full_v2", help="settings folder of that run, inside the research directory")
    a.add_argument("--out", default=str(PROJECT / "public" / "scene"))
    o = a.parse_args()
    ROOT = o.source.resolve()
    import os
    os.environ["APAGENT_RUN"] = o.run
    os.environ["APAGENT_CONFIGS"] = str(ROOT / o.configs)
    sys.path.insert(0, str(ROOT / "src"))
    from apagent.config import ROOT as DAYS
    package = ROOT / "output" / o.run / "showcase" / "package" / "data"
    index = pd.read_csv(package / "scenes.csv").set_index("id")["case"]
    source_case = index[ENCOUNTER[o.case]]                   # the case is found by its encounter number, not by its name
    d = package / source_case
    planes = np.load(d / "planes.npz")
    meta = json.loads((d / "meta.json").read_text(encoding="utf-8"))
    S = pd.read_csv(d / "ships.csv")
    T = pd.read_csv(d / "tracks.csv")
    Dc = pd.read_csv(d / "decisions.csv")
    step_s = float(meta["step_s"])
    date = meta["id"].split("#")[0]

    beam = {}
    key = ROOT / "output" / o.run / "showcase" / "mmsi_key.csv"
    stat = pd.read_parquet(DAYS / date / "static.parquet")
    if key.exists() and stat is not None:
        K = pd.read_csv(key)
        K = K[K["case"] == source_case]
        st = stat.drop_duplicates("mmsi").set_index("mmsi")
        for lab, m in zip(K["label"], K["mmsi"]):
            if m in st.index:
                r = st.loc[m]
                b = r["width"] if pd.notna(r["width"]) else (r["c"] + r["d"] if pd.notna(r["c"]) and pd.notna(r["d"]) else np.nan)
                if pd.notna(b) and 2 <= b <= 70:
                    beam[lab] = float(b)

    ships = []
    for r in S.itertuples(index=False):
        L = float(r.L) if pd.notna(r.L) else 30.0
        model = {"tanker": "tanker", "military": "patrol", "fishing": "fishing",
                 "cargo": "container" if L >= 200 else "bulk"}.get(r.type, "generic")
        ships.append(dict(model=model, label=r.label, steered=bool(r.steered), type=str(r.type), L=round(L, 1),
                          B=round(beam.get(r.label, L / 6.5), 1), B_estimated=r.label not in beam,
                          L_estimated=bool(pd.isna(r.L)),
                          plan_course=None if pd.isna(r.plan_course) else round(float(r.plan_course), 2),
                          plan_speed_kn=None if pd.isna(r.plan_speed) else round(float(r.plan_speed), 2)))
    shipd = {s["label"]: s for s in ships}

    def run_tracks(m, n):
        g = T[(T["method"] == m) & (T["run"] == n)]
        return {s: g[g["ship"] == s].sort_values("step")[["step", "x_m", "y_m", "heading_deg", "speed_kn"]].round(2).to_numpy().tolist()
                for s in sorted(g["ship"].unique(), key=lambda v: int(v[1:]))}

    runs = {}
    for m, n, name in [*[("agent", k, f"TERN run {k}") for k in range(5)], ("crew", 0, "Human mariners (recorded)"), ("keep", 0, "Keep plan")]:
        if ((T["method"] == m) & (T["run"] == n)).any():
            runs[f"{m}{n}"] = dict(name=name, method=m, run=n, tracks=run_tracks(m, n))
    record = run_tracks("record", 0)
    for lab, tr in record.items():                          # the package keeps no heading or speed for recorded ships: course over ground and
        P = np.array([[q[1], q[2]] for q in tr])            # speed from the 30 s displacement (COG, not the AIS heading)
        for i, q in enumerate(tr):
            a, b = (i - 1, i) if i > 0 else (0, min(1, len(tr) - 1))
            d = P[b] - P[a]
            if b != a and np.hypot(*d) > 0.5:
                q[3] = round(float(np.degrees(np.arctan2(d[0], d[1])) % 360), 1)
                q[4] = round(float(np.hypot(*d) / ((tr[b][0] - tr[a][0]) * step_s) / KN), 2)
            else:
                q[3] = tr[i - 1][3] if i > 0 and tr[i - 1][3] == tr[i - 1][3] else 0.0
                q[4] = 0.0

    def state(tr, k, lab=None):
        """Position and observed velocity (displacement over the last 120 s) of one ship at step k; None if not present.
        A steered ship's history before the start holds its plan (worlds.start); a recorded ship uses the steps it has."""
        A = {int(s): (x, y, h, v) for s, x, y, h, v in tr}
        if k not in A:
            return None
        x, y, h, v = A[k]
        sd = shipd.get(lab)
        if sd is not None and sd["steered"] and k - HIST < min(A):
            k0 = min(A)
            vp = np.array([np.sin(np.radians(sd["plan_course"])), np.cos(np.radians(sd["plan_course"]))]) * sd["plan_speed_kn"] * KN
            old = np.array(A[k0][:2]) - vp * (k0 - (k - HIST)) * step_s
            return np.array([x, y]), (np.array([x, y]) - old) / (HIST * step_s)
        j = min((kk for kk in A if k - HIST <= kk < k), default=None)
        if j is None:                                       # no history: heading and speed
            vel = np.array([np.sin(np.radians(h)), np.cos(np.radians(h))]) * v * KN
        else:
            vel = (np.array([x, y]) - np.array(A[j][:2])) / ((k - j) * step_s)
        return np.array([x, y]), vel

    # Recorded ships as the agent saw them: positions and smoothed velocities of plane.Day (the same source as worlds.run),
    # read with the case's MMSI (kept inside this script). Without the dataset: the package tracks (less exact at the first steps).
    seen_rec = None
    try:
        from apagent import plane as ap
        from apagent.config import DT, STEP
        K = pd.read_csv(key)
        K = K[K["case"] == source_case].set_index("label")["mmsi"].astype(int).to_dict()
        enc = int(meta["id"].split("#")[1])
        Day = ap.Day(date)
        E = ap.encounters(date).set_index("enc")
        k_start = int(E.loc[enc, "k_start"])
        origin = Day.own(K["S1"], k_start)[0]
        steered_m = {K[x["label"]] for x in ships if x["steered"]}
        lab_of = {m: lab for lab, m in K.items()}

        def seen_rec(s, k, p_own):
            out = {}
            for m, _, p, v, _ in Day.targets(K[s], k_start + STEP * k, origin + p_own):
                if int(m) in steered_m:
                    continue
                out[lab_of.get(int(m), f"x{int(m) % 997}")] = (p_own + p, np.asarray(v, float))
            return out
        print(f"recorded ships from the dataset ({date}, k_start {k_start})")
    except Exception as ex:
        raise RuntimeError("Research input is missing") from ex

    reports = pd.read_parquet(DAYS / date / "reports.parquet", columns=["mmsi", "t", "heading", "cog"],
                              filters=[("mmsi", "in", list(K.values()))])
    heading_ais = {}
    for lab, points in record.items():
        r = reports[reports.mmsi == K[lab]].sort_values("t").drop_duplicates("t")
        hd = r.heading.where(r.heading.between(0, 359.99), r.cog)
        valid = hd.between(0, 359.99)
        tm = r.t[valid].to_numpy()
        angles = np.unwrap(np.radians(hd[valid].to_numpy(dtype=float)))
        ts = k_start * DT + np.array([q[0] for q in points]) * step_s
        ids = np.searchsorted(tm, ts)
        result = []
        for q, t, i in zip(points, ts, ids):
            h = q[3]
            if len(tm) and min(abs(t - tm[max(0, i-1)]), abs(t - tm[min(i, len(tm)-1)])) <= 120:
                h = np.degrees(np.interp(t, tm, angles))
            result.append(round(float(h), 1) % 360)
        heading_ais[lab] = result

    def ahead(res):
        """Closest distances of the ships that are not yet moving away: the only ones that count (skip_passed, configs/method.json)."""
        return [v[0] for v in res.values() if v[2] > 0]

    decisions = {}
    worst = 0.0
    for key_, R in runs.items():
        if R["method"] != "agent":
            continue
        G = Dc[(Dc["method"] == "agent") & (Dc["run"] == R["run"]) & (Dc["kind"] == "command")].sort_values(["step", "ship"])
        out = []
        for z in G.itertuples(index=False):
            k, s = int(z.step), z.ship
            own = state(R["tracks"][s], k, s)
            if own is None:
                continue
            p0, _ = own
            rows = {int(q[0]): q for q in R["tracks"][s]}
            psi, U = np.radians(rows[k][3]), rows[k][4] * KN
            sd = shipd[s]
            pc, uc = np.radians(sd["plan_course"]), sd["plan_speed_kn"] * KN
            psiA, UA = pc + np.radians(z.offset_before_deg), uc * z.speed_before
            psiN, UN = pc + np.radians(z.offset_after_deg), uc * z.speed_after
            tg = {}
            src = {q: v for q, v in R["tracks"].items() if q != s}
            if seen_rec is None:
                src.update(record)
            for lab, tr in src.items():
                st_ = state(tr, k, lab)
                if st_ is not None and np.hypot(*(st_[0] - p0)) < R_SCENE:
                    tg[lab] = st_
            if seen_rec is not None:
                tg.update(seen_rec(s, k, p0))
            L = sd["L"]
            tracks_ = {}
            res = {}
            for nm_, (pa, ua) in (("before", (psiA, UA)), ("after", (psiN, UN))):
                tr_ = own_track(p0[0], p0[1], psi, U, L, psiA, UA, pa, ua, W)
                tracks_[nm_] = tr_
                dmin = {}
                for lab, (q0, v) in tg.items():
                    Q = q0[None] + v[None] * tr_[:, :1]
                    dd = np.hypot(*(tr_[:, 1:] - Q).T)
                    i = int(np.argmin(dd))
                    dmin[lab] = (float(dd[i]), float(tr_[i, 0]), i)      # i = 0: the ship is moving away
                res[nm_] = dmin
            lim = z.limiting_ship
            chk = dict(logged_dcpa_active_nm=round(float(z.clearance_nm), 4),
                       recomputed_dcpa_active_nm=round(res["before"][lim][0] / NM, 4) if lim in res["before"] else None,
                       logged_clearance_after_nm=round(float(z.clearance_after_nm), 4),
                       recomputed_clearance_after_nm=round(min(ahead(res["after"])) / NM, 4) if ahead(res["after"]) else None)
            if chk["recomputed_clearance_after_nm"] is not None:
                worst = max(worst, abs(chk["recomputed_clearance_after_nm"] - chk["logged_clearance_after_nm"]))
            item = dict(ship=s, step=k, t=k * step_s, limiting=lim, encounter=z.encounter, dcpa_nm=round(float(z.clearance_nm), 3),
                        tcpa_min=round(float(z.tcpa_min), 2), D_nm=None if pd.isna(z.D_nm) else round(float(z.D_nm), 3),
                        level=None if pd.isna(z.level) else int(z.level), urgent=bool(z.urgent),
                        offset_before=float(z.offset_before_deg), offset_after=float(z.offset_after_deg),
                        speed_before=float(z.speed_before), speed_after=float(z.speed_after),
                        clearance_after_nm=round(float(z.clearance_after_nm), 3), check=chk)
            if lim in res["after"]:
                for nm_ in ("before", "after"):
                    dlim, tc, i = res[nm_][lim]
                    tr_ = tracks_[nm_][: i + 1]
                    q0, v = tg[lim]
                    sel = np.unique(np.r_[np.arange(0, len(tr_), int(step_s / RESP["dt"])), len(tr_) - 1])
                    item[f"own_path_{nm_}"] = tr_[sel][:, 1:].round(1).tolist()
                    item[f"tgt_path_{nm_}"] = (q0[None] + v[None] * tr_[sel][:, :1]).round(1).tolist()
                    item[f"cpa_{nm_}"] = dict(t_s=round(tc, 1), own=tr_[-1, 1:].round(1).tolist(),
                                              tgt=(q0 + v * tc).round(1).tolist(), d_m=round(dlim, 1))
            if lim not in res["after"]:
                raise ValueError(f"Missing target at {key_}/{s}/{k}")
            candidates = []
            pi = int(z.plane)
            assert pi >= 0
            ri = int(np.argmin(abs(planes["speed_ratio"] - z.speed_before)))
            assert abs(planes["speed_ratio"][ri] - z.speed_before) < 1e-6
            for j in range(0, 181, 5):
                offset = int(round(planes["course_offset_deg"][j]))
                path = own_track(*p0, psi, U, L, psiA, UA, pc + np.radians(offset), UA, W)
                # End each path at its limiting encounter, including a CPA between 30 s samples.
                sep = np.minimum.reduce([np.linalg.norm(path[:, 1:] - q - v * path[:, :1], axis=1)
                                         for q, v in tg.values()])
                end = int(sep.argmin())
                idx = np.unique(np.r_[np.arange(0, end, int(step_s / RESP["dt"])), end])
                candidates.append(dict(offset_deg=offset, clearance_nm=float(planes["clearance_nm"][pi, ri, j]),
                                       compliant=bool(planes["compliant"][pi, ri, j]),
                                       path=path[idx, 1:].round(1).tolist()))
            item["candidates"] = candidates
            worst = max(worst, abs(chk["recomputed_dcpa_active_nm"] - chk["logged_dcpa_active_nm"]))
            out.append(item)
        decisions[key_] = out

    # ---- the decision framework, step by step: every decision step of every steered ship in the TERN runs, replayed with the
    # loop of the showcase (plot/showcase/export.py run_multi, same seeds), with what decide() read and drew at the step.
    steps, tables = {}, None
    try:
        import importlib.util
        import pickle
        sys.path.insert(0, str(ROOT / "plot" / "showcase"))
        spec = importlib.util.spec_from_file_location("sc_export", ROOT / "plot" / "showcase" / "export.py")
        ex = importlib.util.module_from_spec(spec)
        spec.loader.exec_module(ex)
        from apagent.config import DB, TB, RB, OUT, MAIN, BAND, GUARD_D, GUARD_T
        M = pickle.load(open(OUT / "models.pkl", "rb"))
        roles = ["HEADON", "CROSS_GIVEWAY", "CROSS_STANDON", "OVERTAKING", "OVERTAKEN"]
        nd, nt = len(DB) - 1, 7
        tables = dict(
            H=dict(dcpa_edges=list(DB[:-1]), tcpa_edges=list(TB[:nt + 1]), roles=roles, background=M["when_bg"],
                   rate={r: [[round(float(M["when_type"].get((d, t, r), M["when_pool"].get((d, t), M["when_base"]))), 5) for t in range(nt)] for d in range(nd)] for r in roles},
                   pool_tcpa_beyond=[round(float(M["when_pool"].get((d, nt), M["when_base"])), 5) for d in range(nd)], base=M["when_base"]),
            D=dict(by_role={r: round(float(M["reach"]["med"][r]), 6) for r in roles}, pooled=round(float(M["reach"]["all"]), 6)),      # six decimals: the page rounds to two itself
            B=dict(mp_edges=list(RB[:-1]), rate=[[round(float(M["back"].get((d, p), M["back_base"])), 5) for p in (0, 1)] for d in range(len(RB) - 1)]),
            band_nm=BAND, urgent=dict(dcpa_nm=GUARD_D, tcpa_min=GUARD_T))
        pol = ex.Policy(M, MAIN)
        e = dict(ap.encounters(date).loc[lambda q: q["enc"] == enc].iloc[0].to_dict(), date=date)
        cap = []
        orig = ex.decide

        def traced(pol_, rng, cmd, look, ov, psi, typ, rel):
            new, s_, p_act, p_back, ev_ = orig(pol_, rng, cmd, look, ov, psi, typ, rel)
            cap.append((cmd, new, s_, p_act, p_back, ev_))
            return new, s_, p_act, p_back, ev_
        ex.decide = traced
        for key_, R in runs.items():
            if R["method"] != "agent":
                continue
            cap.clear()
            replay = ex.run_multi if meta["kind"] == "multi" else ex.run_single
            A, _ = replay(Day, e, pol, R["run"], planes=False)
            n_s = len(A)
            out = {}
            for i, (cmd, new, s_, p_act, p_back, ev_) in enumerate(cap):
                a, n = A[i % n_s], i // n_s
                lab = lab_of.get(int(a["mmsi"]))
                lim = lab_of.get(int(s_.get("mmsi", -1)), "") if s_.get("j", -1) >= 0 else ""
                kind = ("command" if ev_["type"] == "step" else "return") if ev_ is not None else ("held" if s_.get("branch") in (1, 2) else "refused" if s_.get("branch") == 3 else "")
                f = lambda v, nd_=4: None if v is None or (isinstance(v, float) and not np.isfinite(v)) else round(float(v), nd_)
                # Use the same half-open bins as Policy.when/back before rounding
                # for display. A rounded time of 15.00 can belong to either column.
                hd = int(np.digitize(s_["mn"], DB)) - 1 if lim else -1
                ht = int(np.digitize(s_["tm"], TB)) - 1 if lim else -1
                bd = int(np.digitize(s_["mp"], RB)) - 1 if f(s_.get("r_B"), 5) is not None else -1
                out.setdefault(lab, []).append([n, lim, s_.get("role", ""), f(s_["mn"]), f(s_["tm"], 2), f(s_.get("m0")), int(bool(s_.get("in_band"))),
                                                int(bool(s_.get("urgent"))), f(p_act, 5), f(s_.get("r_H"), 5), int(s_.get("branch", 4)), f(s_.get("mp")),
                                                int(s_.get("passed", 1)), f(p_back, 5), f(s_.get("r_B"), 5), kind,
                                                round(float(cmd[0]), 1), round(float(cmd[1]), 3), round(float(new[0]), 1), round(float(new[1]), 3),
                                                hd, ht, bd])
            steps[key_] = out
            # check: the replay gives the same commands as the package's decision log
            got = sorted((lab, r[0], r[18]) for lab, rows in out.items() for r in rows if r[15] == "command")
            want = sorted((z.ship, int(z.step), float(z.offset_after_deg)) for z in Dc[(Dc["method"] == "agent") & (Dc["run"] == R["run"]) & (Dc["kind"] == "command")].itertuples())
            print(f"  steps {key_}: {sum(len(v) for v in out.values())} decision steps; commands as in the package: {got == want}")
            if got != want or None in out:
                raise ValueError(f"Replay differs from package: {key_}")
            for lab, rows in out.items():
                logged = Dc[(Dc.method == "agent") & (Dc.run == R["run"]) & (Dc.ship == lab) & (Dc.kind == "return")]
                if [r[0] for r in rows if r[15] == "return"] != list(logged.step):
                    raise ValueError(f"Recovery mismatch at {key_}/{lab}")
        ex.decide = orig
    except Exception as ex_:
        raise RuntimeError("Decision replay failed") from ex_

    scene = dict(case=o.case, heading_ais=heading_ais, featured={"M12": "agent2", "O09": "agent1"}[o.case], id=meta["id"], encounter=meta["encounter_en"], step_s=step_s, steps=int(meta["steps"]),
                 band_m=meta["band_nm"] * NM, pair=meta["pair"], own="S1", ships=ships, runs=runs, record=record, decisions=decisions,
                 prediction_check_max_abs_nm=round(worst, 4), tables=tables, decision_steps=steps,
                 step_fields=["step", "limiting", "role", "dcpa_nm", "tcpa_min", "m0_nm", "in_band", "urgent", "p_act", "r_H", "branch", "mp_nm",
                              "passed", "p_back", "r_B", "event", "offset_before", "speed_before", "offset_after", "speed_after",
                              "h_dcpa_bin", "h_tcpa_bin", "b_plan_bin"],
                 note="Positions from the TERN closed-loop runs and the AIS record (anonymised labels). "
                      "Predicted tracks recomputed with the agent's response model; see 'check' in each decision.")
    dst = Path(o.out)
    dst.mkdir(parents=True, exist_ok=True)
    print(f"beam from AIS: {sum(not s['B_estimated'] for s in ships)} of {len(ships)} ships; largest |recomputed - logged| clearance after: {worst:.4f} nmi")
    for k, v in decisions.items():
        for it in v:
            c = it["check"]
            print(f"  {k} {it['ship']} step {it['step']}: DCPA active logged {c['logged_dcpa_active_nm']} recomputed {c['recomputed_dcpa_active_nm']}; "
                  f"after logged {c['logged_clearance_after_nm']} recomputed {c['recomputed_clearance_after_nm']}")


    if worst > 0.05:
        for run, items in decisions.items():
            for it in items:
                c = it["check"]
                for field in ("dcpa_active_nm", "clearance_after_nm"):
                    if abs(c["recomputed_" + field] - c["logged_" + field]) > 0.05:
                        print("FAILED", run, it["ship"], it["step"], field)
        raise ValueError("Exceeded 0.05 nmi tolerance")
    data = json.dumps(scene, separators=(",", ":"), allow_nan=False)
    if o.format != "js":
        (dst / f"{o.case}.json").write_text(data, encoding="utf-8", newline="\n")
    if o.format != "json":
        (dst / f"{o.case}.js").write_text("window.SCENE = " + data + ";\n", encoding="utf-8", newline="\n")


if __name__ == "__main__":
    sys.exit(main())

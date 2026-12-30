"""Small, reproducible instrument alternatives on an immutable Studio version."""
from __future__ import annotations

from typing import Literal, get_args

from ..core.manifest import file_sha256
from ..core.toolkit import tool_result
from . import multiverse as mv

AffinityMode = Literal["", "simili", "compatibili", "inaspettati"]


def variations(project_dir, base, tracks=None, ranges=None, query="", count=3, preview_id="", title="", save=False, mode="",
               audition_bars=None, seed_role="", candidate_refs=None, compact=False):
    root = mv._project(project_dir)
    arr = mv._read(root, base)
    mv._scope(tracks)
    mv._require(type(count) is int and 1 <= count <= 3, "Use count 1..3")
    mv._require(isinstance(query, str), "Use a text query")
    mv._require(isinstance(seed_role, str) and len(seed_role) <= 128 and (not seed_role or seed_role.strip()),
                "Use one exact seed_role from studio_constellation search")
    seed_role = seed_role.strip().lower()
    mv._require(mode in get_args(AffinityMode), "Use simili, compatibili or inaspettati, or omit mode")
    if candidate_refs is not None:
        mv._require(tracks and len(tracks) == 1, "Use one track ID for an exact comparison")
        mv._require(not query.strip() and not seed_role, "Use either candidate_refs or query/seed_role")
        mv._require(isinstance(candidate_refs, list) and 1 <= len(candidate_refs) <= count
                    and all(isinstance(s, str) and s.strip() and len(s) <= 1024 for s in candidate_refs)
                    and len(set(candidate_refs)) == len(candidate_refs), "Give 1..count distinct candidate_refs, maximum 3")
        mode = mode or "compatibili"
    mv._require(isinstance(preview_id, str) and isinstance(title, str), "Use text for preview_id and title")
    mv._require(type(save) is bool and save == bool(preview_id), "To save, pass both save=true and the chosen preview_id")
    mv._require(not save or title.strip(), "Give the new version a title")
    if audition_bars is not None:
        mv._require(not save, "Use audition_bars for previews only. Omit it when saving a selected preview_id.")
        from .passage import _window_frames
        _window_frames(mv.arrangement.load(arr, str(root)), audition_bars)
    if ranges is not None:
        mv._require(isinstance(ranges, list) and ranges and all(isinstance(r, list) and len(r) == 2 for r in ranges),
                    "Supply [from,to] pairs")
        for lo, hi in ranges:
            mv._span(lo, hi, arr["bars"])
        # MCP parses bar bounds as floats. A local preview with integer bars
        # must yield the same preview_id when reopened through MCP.
        ranges = sorted([float(lo), float(hi)] for lo, hi in ranges)
        mv._require(all(a[1] <= b[0] for a, b in zip(ranges, ranges[1:], strict=False)), "Overlapping ranges")

    plan = mv._plan(root, arr, mode="variations", affinity=mode or None, query=query, limit=count,
                    tracks=tracks, ranges=ranges, seed_role=seed_role, candidate_refs=candidate_refs)
    previous = {r["id"]: r["ref"] for r in plan["rows"]}
    reference = mv._hash(arr)
    options, trials = [], []
    cache = {}
    audio_hashes = {}
    seen = set()
    for candidate in plan["plans"]:
        choices = candidate["choices"]
        refs = {ref for c in choices for ref in (previous[c["id"]], c["ref"]) if ref}
        fresh = mv._buffers(root, sorted(refs - cache.keys()))
        cache.update(fresh)
        if candidate_refs is not None:
            # An edited tail beyond the planner's first 1.5 s must also expire a preview.
            audio_hashes.update({r: file_sha256(mv.arrangement.resolve_ref(r, str(root))) for r in fresh})
        elif mode:
            audio_hashes.update({r: mv._hash(buf) for r, buf in fresh.items()})
        result = mv._bridge("apply", arr=arr, choices=choices, buffers={r: cache[r] for r in refs}, ranges=ranges, trims={})
        changes = result["changes"]
        key = sorted((c["id"], c["ref"]) for c in changes)
        if tuple(key) in seen:
            continue
        seen.add(tuple(key))
        identity = [base, reference, ranges, result["arr"]]
        if mode:
            # Bind a contextual preview to the exact request, rationale and audio used to balance it.
            identity.extend([mode, tracks, query, count, candidate["seed"], candidate["variation"],
                             candidate["details"], {r: audio_hashes[r] for r in refs}])
        if seed_role:
            identity.append(dict(seed_role=seed_role))
        if candidate_refs is not None:
            identity.append(dict(candidate_refs=candidate_refs))
        stamp = mv._hash(identity)
        if save and preview_id != stamp:
            continue
        meta = dict(mode="variations", seed=candidate["seed"], variation=candidate["variation"],
                    ranges=ranges, tracks=[c["id"] for c in changes], preview_id=stamp)
        if seed_role:
            meta["seed_role"] = seed_role
        if mode:
            meta["affinity"] = mode
            for change in changes:
                change.update(candidate["details"][change["id"]])
        report = mv._finish(root, base, arr, result, title, save, False, meta)
        report.update(preview_id=stamp, seed=candidate["seed"])
        if candidate.get("requested"):
            report["requested_ref"] = candidate["requested"]
        if seed_role:
            report["seed_role"] = seed_role
        if mode:
            report["mode"] = mode
        for c in report["changes"]:
            c["previous"] = previous[c["id"]]
        if save:
            return report
        if compact:
            for key in ("base", "title", "saved", "summary", "seed_role", "mode"):
                report.pop(key, None)
            if not report["warnings"]:
                report.pop("warnings")
        options.append(report)
        if audition_bars is not None:
            trials.append((stamp, result["arr"]))
    mv._require(not save, "Stale or unknown preview_id. Preview the current version again.")
    response = dict(base=base, saved=False, ranges=ranges, rows=plan["rows"],
                    locks=(arr.get("meta") or {}).get("roccia_locks", {}), proposals=options)
    if mode:
        response["mode"] = mode
        if not options:
            response["hint"] = ("Check locks, active instruments and ranges." if not plan["rows"] else
                                "Try a broader query." if query.strip() else "No compatible alternatives in the local library.")
    if seed_role:
        response["seed_role"] = seed_role
    if candidate_refs is not None and plan.get("skipped"):
        response.update(skipped=plan["skipped"], hint="Skipped original, duplicate, unavailable or incompatible refs. "
                        "Use a different playable one-shot for this part.")
    if not options and candidate_refs is None:
        response["library_roles"] = plan.get("roles", [])
        if seed_role:
            response["hint"] = "Check the selected tracks and query. Use an exact library role for the seed only."
    if trials:
        from .casting import audition
        response["audition"] = audition(root, base, arr, trials, audition_bars)
    return response


def register(server):
    @server.tool()
    def studio_variations(project_dir: str, base: str, tracks: list[str] | None = None,
                          ranges: list[list[float]] | None = None, query: str = "", count: int = 3,
                          preview_id: str = "", title: str = "", save: bool = False, mode: AffinityMode = "",
                          audition_bars: list[float] | None = None, seed_role: str = "",
                          candidate_refs: list[str] | None = None, compact: bool = False) -> dict:
        """Propose up to 3 editable instrument alternatives on numbered base vN. No master. Omit tracks to
        auto-skip source locks, voice and unscored stems. Use stable IDs and optional zero-based half-open
        ranges [[4,8]] for local changes. Set mode to simili (close timbre), compatibili (fits the arrangement)
        or inaspettati (contrasting yet playable) for a reason per change. Omit mode for classic selection.
        query searches text. seed_role requires an exact role from studio_constellation search (roles).
        Both filter the seed only. To constrain one replacement, pass only its ID in tracks.
        For an exact comparison set one track and candidate_refs=[ref,...] from sounds_search (1..count).
        Use studio_ref for generated sounds. Omit query and seed_role. Defaults to compatibili. Skips
        incompatible or unavailable refs without substitutes. Repeat the ordered list to save.
        compact removes repeated proposal headers. Retains changes, rights, warnings and preview IDs.
        Preview with audition_bars=[start,end] for temporary level-matched WAVs of
        the full mix, base then proposals, 0.4 to 8 seconds, zero-based bars, end excluded. The last three sets
        stay in local cache. Native pre-master estimate, finite history. Omit audition_bars for planning alone
        or when saving. Repeat base, tracks, ranges, mode, query, seed_role and count with one
        preview_id, title and save=true to branch only that proposal. Combine versions via studio_montage.
        Requires Node 22.12+."""
        return tool_result(variations, project_dir, base, tracks, ranges, query, count, preview_id, title, save, mode,
                           audition_bars, seed_role, candidate_refs, compact)

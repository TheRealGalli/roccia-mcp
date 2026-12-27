"""Small, reproducible instrument alternatives on an immutable Studio version."""
from __future__ import annotations

from typing import Literal, get_args

from ..core.toolkit import tool_result
from . import multiverse as mv

AffinityMode = Literal["", "simili", "compatibili", "inaspettati"]


def variations(project_dir, base, tracks=None, ranges=None, query="", count=3, preview_id="", title="", save=False, mode=""):
    root = mv._project(project_dir)
    arr = mv._read(root, base)
    mv._scope(tracks)
    mv._require(type(count) is int and 1 <= count <= 3, "Use count 1..3")
    mv._require(isinstance(query, str), "Use a text query")
    mv._require(mode in get_args(AffinityMode), "Use simili, compatibili or inaspettati, or omit mode")
    mv._require(isinstance(preview_id, str) and isinstance(title, str), "Use text for preview_id and title")
    mv._require(type(save) is bool and save == bool(preview_id), "To save, pass both save=true and the chosen preview_id")
    mv._require(not save or title.strip(), "Give the new version a title")
    if ranges is not None:
        mv._require(isinstance(ranges, list) and ranges and all(isinstance(r, list) and len(r) == 2 for r in ranges),
                    "Supply [from,to] pairs")
        for lo, hi in ranges:
            mv._span(lo, hi, arr["bars"])
        ranges = sorted(ranges)
        mv._require(all(a[1] <= b[0] for a, b in zip(ranges, ranges[1:], strict=False)), "Overlapping ranges")

    plan = mv._plan(root, arr, mode="variations", affinity=mode or None, query=query, limit=count, tracks=tracks, ranges=ranges)
    previous = {r["id"]: r["ref"] for r in plan["rows"]}
    reference = mv._hash(arr)
    options = []
    cache = {}
    audio_hashes = {}
    seen = set()
    for candidate in plan["plans"]:
        choices = candidate["choices"]
        refs = {ref for c in choices for ref in (previous[c["id"]], c["ref"]) if ref}
        fresh = mv._buffers(root, sorted(refs - cache.keys()))
        cache.update(fresh)
        if mode:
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
        stamp = mv._hash(identity)
        if save and preview_id != stamp:
            continue
        meta = dict(mode="variations", seed=candidate["seed"], variation=candidate["variation"],
                    ranges=ranges, tracks=[c["id"] for c in changes], preview_id=stamp)
        if mode:
            meta["affinity"] = mode
            for change in changes:
                change.update(candidate["details"][change["id"]])
        report = mv._finish(root, base, arr, result, title, save, False, meta)
        report.update(preview_id=stamp, seed=candidate["seed"])
        if mode:
            report["mode"] = mode
        for c in report["changes"]:
            c["previous"] = previous[c["id"]]
        if save:
            return report
        options.append(report)
    mv._require(not save, "Stale or unknown preview_id. Preview the current version again.")
    response = dict(base=base, saved=False, ranges=ranges, rows=plan["rows"],
                    locks=(arr.get("meta") or {}).get("roccia_locks", {}), proposals=options)
    if mode:
        response["mode"] = mode
        if not options:
            response["hint"] = ("Check locks, active instruments and ranges." if not plan["rows"] else
                                "Try a broader query." if query.strip() else "No compatible alternatives in the local library.")
    return response


def register(server):
    @server.tool()
    def studio_variations(project_dir: str, base: str, tracks: list[str] | None = None,
                          ranges: list[list[float]] | None = None, query: str = "", count: int = 3,
                          preview_id: str = "", title: str = "", save: bool = False, mode: AffinityMode = "") -> dict:
        """Propose up to 3 editable instrument alternatives on numbered base vN. No render. Omit tracks to
        auto-skip source locks, voice and unscored stems. Use stable IDs and optional zero-based half-open
        ranges [[4,8]] for local changes. Set mode to simili (close timbre), compatibili (fits the arrangement)
        or inaspettati (contrasting yet playable) for a reason per change. Omit mode for classic selection.
        query filters the seed only. Preview first. Repeat base, tracks, ranges, mode, query and count with one
        preview_id, title and save=true to branch only that proposal. Combine versions via studio_montage.
        Requires Node 22.12+."""
        return tool_result(variations, project_dir, base, tracks, ranges, query, count, preview_id, title, save, mode)

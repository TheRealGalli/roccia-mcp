"""Public names are presentation metadata. Never use them as file or project keys."""
import json
from functools import lru_cache
from pathlib import Path


@lru_cache(maxsize=1)
def _registry():
    return json.loads(Path(__file__).with_name("sky.json").read_text(encoding="utf-8"))


@lru_cache(maxsize=1)
def _reverse():
    return {name.casefold(): ref for ref, name in _registry().items()}


def ref_for_name(query):
    return _reverse().get(query.strip().casefold()) if query else None


def fields(ref):
    name = _registry().get(ref) if ref.startswith(("pack:", "starter:")) else None
    return {"name": name} if name else {}

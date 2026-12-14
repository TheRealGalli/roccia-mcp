"""Read the skill files (core.paths.skill_dir()). Plain files, no templating beyond {placeholders} in prompts."""
from __future__ import annotations

from ..core.errors import RocciaError
from ..core.paths import skill_dir


def read(rel: str) -> str:
    """Read a file of the skill by relative path. Refuses paths that leave the skill folder."""
    root = skill_dir().resolve()
    p = (root / rel).resolve()
    if root not in p.parents and p != root:
        raise RocciaError(f"{rel!r} is outside the skill folder", hint="use a topic name such as 'method'")
    if not p.is_file():
        raise RocciaError(f"skill file not found: {rel}", hint="call guide(topic='start') to see the available topics")
    return p.read_text(encoding="utf-8")


def list_references() -> list[str]:
    """Every markdown file under references/ (genre templates included), relative to the skill folder."""
    root = skill_dir() / "references"
    return sorted(p.relative_to(skill_dir()).as_posix() for p in root.rglob("*.md")) if root.exists() else []


def method_topics() -> list[str]:
    """Top-level reference topics (references/<topic>.md), e.g. method, quality, subagents."""
    root = skill_dir() / "references"
    return sorted(p.stem for p in root.glob("*.md")) if root.exists() else []

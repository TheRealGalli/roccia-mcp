"""Exceptions. Tools catch RocciaError subclasses and return {"ok": False, "error": ..., "hint": ...}."""


class RocciaError(Exception):
    """Base error. `hint` tells the AI what to do next (install something, pick another sound, ...)."""

    def __init__(self, message: str, hint: str = ""):
        super().__init__(message)
        self.hint = hint

    def to_dict(self) -> dict:
        return {"ok": False, "error": str(self), "hint": self.hint, "type": type(self).__name__}


class NotInstalled(RocciaError):
    """A plugin, binary (ffmpeg), optional extra (analysis/separation) or the sound pack is missing."""


class MissingSound(RocciaError):
    """A sound id or file referenced by an arrangement/recipe cannot be resolved."""


class LicenceError(RocciaError):
    """An export/publication would include a sound whose licence does not allow it."""


class NotImplementedYet(RocciaError):
    """Skeleton stub: the work package that owns this function has not implemented it yet."""

"""Measure only a completed normal render for the chosen version."""
from __future__ import annotations

import json
from pathlib import Path

from ..core.control_clock import select_signals
from ..core.errors import RocciaError
from ..core.manifest import file_sha256
from ..lock import heavy_job
from .control_score import signal_size
from .multiverse import _hash, _require


def _identity(p: Path):
    _require(not p.is_symlink() and p.is_file(), f"Missing or unsafe {p.name}")
    info = p.stat()
    return info.st_dev, info.st_ino, info.st_size, info.st_mtime_ns, info.st_ctime_ns


def measure_version(root, version, raw, seconds, *, summary_only=False, signals=None, compact=False):
    import soundfile as sf

    try:
        return _measure(root, version, raw, seconds, sf, summary_only, signals, compact)
    except TimeoutError:
        raise RocciaError('Audio engine busy. Retry later or use controls=score.') from None
    except (OSError, ValueError, RecursionError, sf.SoundFileError):
        raise RocciaError('Unreadable local mix or render report. Use controls=score.') from None


def _measure(root, version, raw, seconds, sf, summary_only, signals, compact):
    from ..measure.control_audio import MIX_SIGNALS, audio_controls

    selected = select_signals(signals, MIX_SIGNALS)
    signal_size(seconds, len(selected))
    d = root / 'renders' / version
    wav, report = d / 'mix.wav', d / 'report.json'
    busy = d / '.studio-render'

    def snapshot():
        _require(d.is_dir() and not d.is_symlink() and not d.parent.is_symlink()
                 and not busy.exists() and not busy.is_symlink(), 'Choose a finished local render')
        return _identity(report), _identity(wav)

    with heavy_job('music/controls', timeout_s=30):
        before = snapshot()
        _require(before[0][2] <= 16 * 1024**2 and before[1][3] <= before[0][3],
                 'Check the render report and newer mix')
        meta = json.loads(report.read_bytes())
        _require(isinstance(meta, dict) and meta.get('schema') == 'roccia.render/1' and meta.get('variant') == 'normal'
                 and type(meta.get('factor')) in (int, float) and meta['factor'] == 1 and meta.get('arrangement_fingerprint') == _hash(raw),
                 'Unverified, retimed or stale render. Use controls=score or a matching normal master.')
        info = sf.info(str(wav))
        _require(info.samplerate > 0 and abs(info.frames - seconds * info.samplerate) <= 1.001,
                 'The render and written clocks differ. Use controls=score.')
        # Read only the local WAV. A copied report may name an unrelated path.
        digest = file_sha256(wav)
        _require('mix_sha256' not in meta or meta['mix_sha256'] == digest,
                 'The WAV does not match the render report. Use controls=score or the original mix.')
        measured = audio_controls(wav, seconds=seconds, summary_only=summary_only, signals=selected, compact=compact)
        _require(before == snapshot(), 'The render changed while measuring. Retry after it completes.')
        if 'mix_sha256' not in meta:
            measured['warnings'].append('Older report without a WAV checksum. Confirm the selected mix by ear.')
        measured['sha256'] = digest
        return measured

"""PADsynth pads: lush, perfectly looping wavetables from a harmonic profile.

Independent implementation of the PADsynth algorithm as published (in words and pseudo-code) by Paul Nasca, who
placed the algorithm description in the public domain. Written from that description, not from ZynAddSubFX code.
Our code: Apache-2.0, Roccia Industries.

How it works (in our own words): every harmonic k of the note is not a single sine but a Gaussian "smear" of
energy around k*f0 in a very large spectrum (2**18 bins by default); its width grows with k (bandwidth in cents,
times k**bw_scale). Each bin gets a random phase, then ONE inverse FFT turns the spectrum into a long time-domain
table. Because an inverse FFT is periodic by construction, the table loops perfectly (no seam, no crossfade), and
the random phases make it sound like a large chorus/ensemble of the same note. Left and right use different phases
(same spectrum) -> wide, decorrelated stereo.

Two ways to use it (all deterministic for a given seed; output float64 (2, n) at core.audio.SR, peak <= 1):
  * render_notes(notes, preset)  -> audio directly (one exact-pitch table per note, cached).
  * build_sfz(preset)            -> writes looping FLAC samples + an .sfz into the user data folder (optionally
                                    registered as a user instrument) so the normal sampler plays it like any pack.
Presets: see PRESETS / list_presets() ("choir_ah", "strings", "glass", "warm_saw", "hollow", "air").
"""
from __future__ import annotations

import math
import os
from functools import lru_cache

import numpy as np

from ...core.audio import SR
from ...core.errors import RocciaError
from ...core.notes import midi_to_hz

CREDIT = "Roccia Music PADsynth voice (independent implementation of Paul Nasca's public-domain PADsynth algorithm)"
LICENCE = "CC0-1.0"          # the samples this module renders are our own output

# Each preset: harmonic amplitude profile + PADsynth spread + playback hints.
#   bw_cents: bandwidth of the 1st harmonic; bw_scale: how fast width grows with k (1 = same width in cents for all);
#   width: stereo decorrelation 0 (mono) .. 1 (fully independent L/R phases); attack_s / release_s: default envelope.
PRESETS: dict[str, dict] = {
    "choir_ah": {"bw_cents": 45.0, "bw_scale": 1.0, "width": 0.85, "attack_s": 0.35, "release_s": 1.2,
                 "range": [36, 84], "notes": "warm 'aah' vowel choir pad (formants ~730/1090/2440 Hz); best C3-C5, "
                                             "thick ensemble, slow attack"},
    "strings": {"bw_cents": 22.0, "bw_scale": 1.0, "width": 0.8, "attack_s": 0.25, "release_s": 0.9,
                "range": [28, 96], "notes": "string-section pad (sawtooth spectrum, body resonance, soft top); "
                                            "classic lush ensemble strings"},
    "glass": {"bw_cents": 5.0, "bw_scale": 0.7, "width": 0.7, "attack_s": 0.08, "release_s": 1.8,
              "range": [48, 100], "notes": "glassy, bell-like shimmering pad (sparse partials, narrow spread); "
                                           "great high up, for sparkles and atmospheres"},
    "warm_saw": {"bw_cents": 14.0, "bw_scale": 1.0, "width": 0.9, "attack_s": 0.12, "release_s": 0.8,
                 "range": [24, 96], "notes": "warm detuned-saw (supersaw-like) pad, low-passed ~2.5 kHz; chords, "
                                             "trance/hyper pads, also as a soft bass-pad"},
    "hollow": {"bw_cents": 9.0, "bw_scale": 0.9, "width": 0.75, "attack_s": 0.15, "release_s": 0.9,
               "range": [36, 96], "notes": "hollow, square-ish (odd harmonics) organ/clarinet-like pad; dark, "
                                           "mysterious"},
    "air": {"bw_cents": 140.0, "bw_scale": 1.25, "width": 1.0, "attack_s": 0.6, "release_s": 2.0,
            "range": [36, 96], "notes": "breathy, wind-like noisy pad (very wide spread); textures, risers' bed, "
                                        "background air"},
}

_NYQ_GUARD = 0.46 * SR
_TARGET_RMS = 10 ** (-15 / 20)
_MAX_PEAK = 10 ** (-1 / 20)


def list_presets() -> list[dict]:
    """[{"id", "notes", "range", "attack_s", "release_s"}] for every preset."""
    return [{"id": k, "notes": v["notes"], "range": v["range"], "attack_s": v["attack_s"], "release_s": v["release_s"]}
            for k, v in PRESETS.items()]


def _preset(preset: str) -> dict:
    if preset not in PRESETS:
        raise RocciaError(f"unknown padsynth preset {preset!r}; choose one of {sorted(PRESETS)}")
    return PRESETS[preset]


def _lp(f, fc, order=2):
    return 1.0 / np.sqrt(1.0 + (f / fc) ** (2 * order))


def harmonic_profile(preset: str, f0: float, seed: int = 0) -> np.ndarray:
    """Amplitudes of harmonics k = 1..K (K: last one below ~0.46*SR) for a note at f0 Hz. Formant presets
    (choir_ah) depend on f0 because formants sit at fixed Hz. A small seeded jitter (+-1.5 dB) avoids a sterile
    spectrum. Returns a float64 array, index 0 = harmonic 1."""
    _preset(preset)
    K = max(1, int(_NYQ_GUARD // f0))
    k = np.arange(1, K + 1, dtype=np.float64)
    f = k * f0
    if preset == "choir_ah":
        form = 0.015
        for fc, bw, g in ((730, 110, 1.0), (1090, 130, 0.55), (2440, 190, 0.28), (3400, 260, 0.12)):
            form = form + g * np.exp(-(((f - fc) / bw) ** 2))
        a = form / k ** 0.35 * _lp(f, 5500, 2)
    elif preset == "strings":
        body = 1.0 + 0.6 * np.exp(-(((f - 450) / 220) ** 2)) + 0.35 * np.exp(-(((f - 2600) / 700) ** 2))
        a = body / k * _lp(f, 6500, 2)
    elif preset == "glass":
        a = 0.015 / k
        for h, g in ((1, 1.0), (2, 0.45), (3, 0.08), (4, 0.32), (6, 0.1), (8, 0.18), (12, 0.06), (16, 0.05)):
            if h <= K:
                a[h - 1] = g
    elif preset == "warm_saw":
        a = 1.0 / k * _lp(f, 2500, 3)
    elif preset == "hollow":
        a = np.where(k % 2 == 1, 1.0, 0.08) / k * _lp(f, 4000, 2)
    else:  # air
        a = 1.0 / k ** 0.5 * _lp(f, 7000, 1) * (1.0 - np.exp(-f / 600))
    jitter = 10 ** (np.random.default_rng(7919 + seed).uniform(-1.5, 1.5, K) / 20)
    a = a * jitter * np.clip((_NYQ_GUARD - f) / 2000.0, 0.0, 1.0)  # fade partials near the top
    return a / max(float(np.max(a)), 1e-12)


def spectrum(f0: float, amps: np.ndarray, bw_cents: float, bw_scale: float = 1.0, size_log2: int = 18) -> np.ndarray:
    """PADsynth magnitude spectrum (rfft bins 0..N/2) for harmonics `amps` of f0: each harmonic k is a Gaussian
    centred at k*f0, width bw_k = (2**(bw_cents/1200) - 1) * f0 * k**bw_scale Hz, area proportional to its amplitude."""
    N = 1 << int(size_log2)
    nb = N // 2 + 1
    hz_per_bin = SR / N
    # Wide Gaussians (bw > 32 bins, e.g. "air" low notes) are drawn on a coarser grid (decimation D, a power of 2,
    # so they stay >= 16 coarse bins wide) and linearly upsampled: same result to ~1e-3, 10-50x less work.
    layers: dict[int, np.ndarray] = {1: np.zeros(nb)}
    base = (2 ** (bw_cents / 1200.0) - 1.0) * f0
    for i, A in enumerate(amps):
        if A <= 1e-6:
            continue
        k = i + 1
        fk = k * f0
        bw_bins = max(base * k ** bw_scale / hz_per_bin, 1.5)    # never narrower than ~one bin (no pure sine)
        D = 1 << max(0, int(math.log2(bw_bins / 16.0))) if bw_bins > 32 else 1
        lay = layers.get(D)
        if lay is None:
            lay = layers[D] = np.zeros(nb // D + 2)
        c, w = fk / hz_per_bin / D, bw_bins / D
        lo, hi = max(1 if D == 1 else 0, int(c - 4 * w)), min(lay.shape[0] - 1, int(c + 4 * w) + 1)
        if lo >= hi:
            continue
        x = (np.arange(lo, hi) - c) / w
        lay[lo:hi] += A * np.exp(-x * x) / bw_bins
    mag = layers.pop(1)
    for D, lay in layers.items():
        mag += np.interp(np.arange(nb) / D, np.arange(lay.shape[0]), lay)
    mag[0] = 0.0
    return mag


@lru_cache(maxsize=32)
def _table_cached(preset: str, midi_c: int, seed: int, size_log2: int, bw_cents: float | None, width: float | None):
    p = _preset(preset)
    f0 = midi_to_hz(midi_c / 100.0)
    amps = harmonic_profile(preset, f0, seed)
    bw = p["bw_cents"] if bw_cents is None else float(bw_cents)
    mag = spectrum(f0, amps, bw, p["bw_scale"], size_log2)
    N = 1 << size_log2
    rng = np.random.default_rng([2612, seed, midi_c, size_log2])
    ph = rng.uniform(0, 2 * np.pi, (2, mag.shape[0]))
    a = np.fft.irfft(mag * np.exp(1j * ph[0]), N)
    b = np.fft.irfft(mag * np.exp(1j * ph[1]), N)
    w = p["width"] if width is None else min(1.0, max(0.0, float(width)))
    # R = c*a + s*b (equal energy): w = 0 -> mono, w = 1 -> independent phases
    c = math.cos(w * math.pi / 2)
    s = math.sin(w * math.pi / 2)
    x = np.stack([a, c * a + s * b])
    x -= x.mean(axis=1, keepdims=True)
    rms = float(np.sqrt(np.mean(x * x)))
    x *= _TARGET_RMS / max(rms, 1e-12)
    pk = float(np.max(np.abs(x)))
    if pk > _MAX_PEAK:
        x *= _MAX_PEAK / pk
    x[np.abs(x) < 1e-15] = 0.0                                   # no denormals
    x.setflags(write=False)
    return x


def table(midi: float, preset: str = "strings", seed: int = 0, size_log2: int = 18, bw_cents: float | None = None,
          width: float | None = None) -> np.ndarray:
    """One perfectly looping PADsynth table for a note: float64 (2, 2**size_log2) at SR (2**18 = 5.46 s), RMS
    -15 dBFS, peak <= -1 dBFS. Playing it in a loop (index modulo its length) has no seam. midi may be fractional
    (cached to the cent). bw_cents / width override the preset. Read-only array: copy it before editing."""
    if not 12 <= int(size_log2) <= 20:
        raise RocciaError("size_log2 must be 12..20 (2**18 is the default and the quality target)")
    if not 0 < midi_to_hz(midi) < _NYQ_GUARD:
        raise RocciaError(f"note {midi} out of range")
    return _table_cached(preset, int(round(midi * 100)), int(seed), int(size_log2),
                         None if bw_cents is None else float(bw_cents), None if width is None else float(width))


def _env(n: int, on: int, att: int, rel: int) -> np.ndarray:
    """raised-cosine attack, hold to note-off `on`, raised-cosine release over `rel` samples (n = on + rel)."""
    e = np.ones(n)
    a = min(att, n)
    if a:
        e[:a] = 0.5 - 0.5 * np.cos(np.pi * np.arange(a) / a)
    lvl = e[min(on, n) - 1] if on > 0 else 0.0
    r = n - on
    if r > 0:
        e[on:] = lvl * (0.5 + 0.5 * np.cos(np.pi * np.arange(r) / r))
    return e


def render_notes(notes: list, preset: str = "strings", seed: int = 0, tail_s: float | None = None,
                 attack_s: float | None = None, release_s: float | None = None, bw_cents: float | None = None,
                 width: float | None = None, size_log2: int = 18) -> np.ndarray:
    """Render pad notes straight from PADsynth tables -> float64 (2, n) at SR, peak <= 1 (scaled down only if the
    mix would exceed -0.3 dBFS).

    notes: [(start_s, midi, dur_s, vel 0..1), ...] (vel optional, default 0.8); midi may be fractional.
    tail_s: extra time after the last note-off (default: the release). attack_s / release_s / bw_cents / width:
    override the preset. Each note starts at a seeded random point of its table (no identical attacks)."""
    p = _preset(preset)
    att = p["attack_s"] if attack_s is None else max(0.0, float(attack_s))
    rel = p["release_s"] if release_s is None else max(0.005, float(release_s))
    tail = rel if tail_s is None else max(0.0, float(tail_s))
    ns = []
    for i, nt in enumerate(notes or []):
        t, m, d = float(nt[0]), float(nt[1]), float(nt[2])
        v = float(nt[3]) if len(nt) > 3 else 0.8
        if d <= 0 or t < 0:
            raise RocciaError(f"note {i}: start must be >= 0 and duration > 0")
        ns.append((t, m, d, min(1.0, max(0.0, v))))
    end = max((t + d for t, _, d, _ in ns), default=0.0) + tail
    out = np.zeros((2, int(round(end * SR)) + 1))
    rng = np.random.default_rng([4441, int(seed)])
    for t, m, d, v in ns:
        tb = table(m, preset, seed, size_log2, bw_cents, width)
        N = tb.shape[1]
        on, r = int(round(d * SR)), int(round(rel * SR))
        n = on + r
        j = int(round(t * SR))
        n = min(n, out.shape[1] - j)
        if n <= 0:
            continue
        idx = (int(rng.integers(0, N)) + np.arange(n)) % N
        out[:, j:j + n] += tb[:, idx] * _env(n, min(on, n), int(round(att * SR)), r) * v ** 1.2
    pk = float(np.max(np.abs(out))) if out.size else 0.0
    if pk > 10 ** (-0.3 / 20):
        out *= 10 ** (-0.3 / 20) / pk
    out[np.abs(out) < 1e-15] = 0.0
    return out


def default_dir(preset: str, seed: int = 0):
    """Where build_sfz writes by default: <user data dir>/synth/padsynth/<preset>-s<seed>/."""
    from ...core import paths
    return paths.data_dir() / "synth" / "padsynth" / f"{preset}-s{int(seed)}"


def build_sfz(preset: str = "strings", out_dir: str | None = None, seed: int = 0, step_st: int = 6, lo: int = 24,
              hi: int = 96, size_log2: int = 18, register_as: str | None = None, attack_ms: float = 20.0) -> dict:
    """Write a playable, looping SFZ instrument for `preset`: one FLAC (24-bit, SR) every `step_st` semitones
    (12 = one per octave, 3 = one per minor third; 6 is the default size/quality balance) from midi `lo` to `hi`,
    plus <preset>.sfz with loop_mode=loop_continuous, loop_start/loop_end on exactly one period of the table,
    ampeg_attack/ampeg_release from the preset. Each file = a baked `attack_ms` anti-click ramp (pre-roll taken from
    the same periodic table) followed by one full period, so the loop seam is sample-continuous.

    out_dir: default default_dir(preset, seed) in the user data folder. register_as: also register it as a user
    instrument with that id (catalog.register_user) so instrument tools can play it by name.
    Returns {"sfz", "dir", "samples": [{"file", "midi", "lokey", "hikey"}], "bytes", "registered"}."""
    p = _preset(preset)
    step = int(step_st)
    if not 1 <= step <= 12 or not 0 <= lo <= hi <= 127:
        raise RocciaError("step_st must be 1..12 and 0 <= lo <= hi <= 127")
    from ...core.audio import save
    from ...lock import heavy_job
    d = os.path.abspath(os.path.expanduser(str(out_dir))) if out_dir else str(default_dir(preset, seed))
    os.makedirs(d, exist_ok=True)
    centers = list(range(lo, hi + 1, step))
    pre = max(1, int(round(attack_ms / 1000 * SR)))
    samples, size = [], 0
    with heavy_job(f"padsynth.build_sfz:{preset}"):
        for i, m in enumerate(centers):
            tb = table(m, preset, seed, size_log2)
            N = tb.shape[1]
            x = np.concatenate([tb[:, N - pre:], tb], axis=1)       # file[i] = table[(i - pre) mod N]
            x[:, :pre] *= np.sin(0.5 * np.pi * np.arange(pre) / pre) ** 2
            name = f"{preset}_{m:03d}.flac"
            path = save(x, os.path.join(d, name), bits=24)
            size += os.path.getsize(path)
            lk = 0 if i == 0 else m - step // 2
            hk = 127 if i == len(centers) - 1 else centers[i + 1] - step // 2 - 1
            samples.append({"file": name, "midi": m, "lokey": lk, "hikey": hk, "loop_start": pre,
                            "loop_end": pre + N - 1})
    lines = [f"// PADsynth '{preset}' (seed {int(seed)}) - {CREDIT}.",
             "// Samples rendered by Roccia Music, licence CC0-1.0. Loops: one exact period of each table.",
             "<control>", "<global>", "loop_mode=loop_continuous",
             f"ampeg_attack={p['attack_s']:.3f} ampeg_release={p['release_s']:.3f} amp_veltrack=80"]
    for s in samples:
        lines.append(f"<region> sample={s['file']} pitch_keycenter={s['midi']} lokey={s['lokey']} hikey={s['hikey']} "
                     f"loop_start={s['loop_start']} loop_end={s['loop_end']}")
    sfz = os.path.join(d, f"{preset}.sfz")
    with open(sfz, "w", encoding="utf-8") as f:
        f.write("\n".join(lines) + "\n")
    reg = None
    if register_as:
        from ...instruments import catalog
        reg = catalog.register_user(register_as, sfz, family="synth", licence=LICENCE, credit=CREDIT,
                                    notes=f"PADsynth {preset}: {p['notes']}", range=p["range"],
                                    release_s=p["release_s"], max_st=max(2, (step + 1) // 2), vel_curve=1.2,
                                    threshold_db=-40)
    return {"sfz": sfz, "dir": d, "samples": samples, "bytes": size, "registered": register_as if reg else None}

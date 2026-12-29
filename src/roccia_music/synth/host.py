"""Plugin hosting through pedalboard: load, set state/params, play MIDI, render. Cross-platform via core.plugins.

Engines:
  "surge": patch = path RELATIVE to the Surge XT data dir (core.paths.surge_data_dirs(): the copy that comes with the
           package first), e.g. "patches_factory/Basses/Sub 1.fxp". Patches are Surge's own content, never copied
           into our repo (they come with the plugin part of the package, as Surge ships them).
           Load: parse the .fxp (CcnK/FPCh chunk) and set it as plugin state (see original _imposta/strumento()).
  "dexed": a cartridge that ships WITH the official Dexed install + program number, or "voice": a 155-byte single
           voice (hex, DX7 VCED order) that WE authored (CC0). Third-party cartridges of unclear origin are never
           referenced. Verified: Dexed's own assets/builtin_pgm.zip holds "Dexed_01.syx" and
           "SynprezFM/SynprezFM_01..32.syx" (the official Dexed unpacks them on its first run); the plugin part of the
           package ships them in Dexed/Cartridges.
  "odin":  "param"/"raw" only (Odin2 is open source; init patch + our parameters).
Params: "param" in plugin units, "raw" normalised 0..1.
"""
from __future__ import annotations

import base64
import logging
import os
import re
import struct
from pathlib import Path

import numpy as np

from ..core import paths, plugins
from ..core.audio import SR
from ..core.errors import MissingSound, RocciaError
from ..core.stdio import quiet_stdout as _core_quiet_stdout

log = logging.getLogger("roccia_music.synth")
ENGINES = {"surge": "Surge XT", "dexed": "Dexed", "odin": "Odin2"}

# ------------------------------------------------------------------ JUCE plugin state codec (VST3 "VC2!" blob)
_ALPHABET = ".ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+"
_LUT = np.full(256, -1, np.int16)
for _i, _c in enumerate(_ALPHABET):
    _LUT[ord(_c)] = _i


def juce_b64_decode(text: bytes) -> bytes:
    """JUCE MemoryBlock::fromBase64Encoding ("<size>.<6-bit little-endian chars>"), vectorised."""
    n, body = text.split(b".", 1)
    n = int(n)
    v = _LUT[np.frombuffer(body, np.uint8)]
    v = v[:np.argmax(v < 0)] if (v < 0).any() else v
    bits = ((v[:, None] >> np.arange(6)) & 1).astype(np.uint8).ravel()
    bits = np.concatenate([bits, np.zeros(max(0, 8 * n - len(bits)), np.uint8)])[:8 * n]
    return np.packbits(bits, bitorder="little").tobytes()


def juce_b64_encode(data: bytes) -> bytes:
    bits = np.unpackbits(np.frombuffer(data, np.uint8), bitorder="little")
    n = (len(bits) + 5) // 6
    bits = np.concatenate([bits, np.zeros(6 * n - len(bits), np.uint8)]).reshape(n, 6)
    v = (bits.astype(np.int64) << np.arange(6)).sum(1)
    return (str(len(data)) + ".").encode() + np.frombuffer(_ALPHABET.encode(), np.uint8)[v].tobytes()


def get_state(p) -> bytes:
    rs = p.raw_state
    a = rs.index(b"<IComponent>") + 12
    b = rs.index(b"</IComponent>")
    return juce_b64_decode(rs[a:b])


def set_state(p, data: bytes) -> None:
    rs = p.raw_state
    a = rs.index(b"<IComponent>") + 12
    b = rs.index(b"</IComponent>")
    xml = (rs[8:a] + juce_b64_encode(data) + rs[b:]).rstrip(b"\x00") + b"\x00"
    p.raw_state = b"VC2!" + struct.pack("<I", len(xml)) + xml


# ------------------------------------------------------------------ content locations
def find_surge_patch(rel: str) -> Path:
    p = Path(os.path.expanduser(rel))
    if p.is_absolute():
        if p.exists():
            return p
        raise MissingSound(f"Surge patch not found: {rel}")
    for d in paths.surge_data_dirs():
        c = d / rel
        if c.exists():
            return c
    raise MissingSound(f"Surge XT patch {rel!r} not found in the Surge data folders",
                       hint="Surge XT and its patches come with the package: plugins_install() repairs them")


# moved to core (re-exported under the old name for B's code and tests)
dexed_cartridge_dirs = paths.dexed_cartridge_dirs


def find_cartridge(rel: str) -> Path:
    for d in dexed_cartridge_dirs():
        c = d / rel
        if c.exists():
            return c
    raise MissingSound(f"Dexed cartridge {rel!r} not found",
                       hint="Dexed and its built-in cartridges come with the package: plugins_install() repairs them")


def cartridge_voice_names(rel: str) -> list[str]:
    d = find_cartridge(rel).read_bytes()
    return [d[6 + 128 * i + 118:6 + 128 * i + 128].decode("ascii", "replace").rstrip() for i in range(32)]


# ------------------------------------------------------------------ DX7 single voice (VCED 155 bytes) -> cartridge
def vced_to_vmem(v: bytes) -> bytes:
    """Unpacked single voice (155 bytes, DX7 VCED order) -> packed 128-byte cartridge voice (VMEM)."""
    if len(v) != 155:
        raise RocciaError("a DX7 voice must be 155 bytes (310 hex chars)")
    out = bytearray(128)
    for op in range(6):
        s, d = v[op * 21:op * 21 + 21], op * 17
        out[d:d + 11] = s[0:11]
        out[d + 11] = (s[11] & 3) | ((s[12] & 3) << 2)
        out[d + 12] = (s[13] & 7) | ((s[20] & 15) << 3)
        out[d + 13] = (s[14] & 3) | ((s[15] & 7) << 2)
        out[d + 14] = s[16]
        out[d + 15] = (s[17] & 1) | ((s[18] & 31) << 1)
        out[d + 16] = s[19]
    g = v[126:]
    out[102:110] = g[0:8]
    out[110] = g[8] & 31
    out[111] = (g[9] & 7) | ((g[10] & 1) << 3)
    out[112:116] = g[11:15]
    out[116] = (g[15] & 1) | ((g[16] & 7) << 1) | ((g[17] & 7) << 4)
    out[117] = g[18]
    out[118:128] = g[19:29]
    return bytes(out)


def vmem_to_vced(p: bytes) -> bytes:
    """Packed cartridge voice (128 bytes) -> unpacked single voice (155 bytes)."""
    out = bytearray(155)
    for op in range(6):
        s, d = p[op * 17:op * 17 + 17], op * 21
        out[d:d + 11] = s[0:11]
        out[d + 11] = s[11] & 3
        out[d + 12] = (s[11] >> 2) & 3
        out[d + 13] = s[12] & 7
        out[d + 20] = (s[12] >> 3) & 15
        out[d + 14] = s[13] & 3
        out[d + 15] = (s[13] >> 2) & 7
        out[d + 16] = s[14]
        out[d + 17] = s[15] & 1
        out[d + 18] = (s[15] >> 1) & 31
        out[d + 19] = s[16]
    out[126:134] = p[102:110]
    out[134] = p[110] & 31
    out[135] = p[111] & 7
    out[136] = (p[111] >> 3) & 1
    out[137:141] = p[112:116]
    out[141] = p[116] & 1
    out[142] = (p[116] >> 1) & 7
    out[143] = (p[116] >> 4) & 7
    out[144] = p[117]
    out[145:155] = p[118:128]
    return bytes(out)


def cartridge_from_voice(vced: bytes) -> bytes:
    """A full 32-voice cartridge sysex (4104 bytes) with `vced` in slot 0 (the other slots repeat it)."""
    body = vced_to_vmem(vced) * 32
    chk = (-sum(body)) & 0x7F
    return bytes([0xF0, 0x43, 0x00, 0x09, 0x20, 0x00]) + body + bytes([chk, 0xF7])


# ------------------------------------------------------------------ layers
def _set_params(p, param: dict | None, raw: dict | None) -> None:
    for k, v in (param or {}).items():
        if k not in p.parameters:
            raise RocciaError(f"unknown parameter {k!r} for {getattr(p, 'name', p)}",
                              hint=f"some valid names: {list(p.parameters)[:20]}")
        setattr(p, k, v)
    for k, v in (raw or {}).items():
        if k not in p.parameters:
            raise RocciaError(f"unknown parameter {k!r} for {getattr(p, 'name', p)}")
        p.parameters[k].raw_value = float(v)


# moved to core.stdio (re-exported under the old name)
quiet_stdout = _core_quiet_stdout


def _quiet_load(name: str, key: str):
    with quiet_stdout():
        return plugins.load(name, key)


def _quiet_process(p, x, sr):
    with quiet_stdout():   # plugin process: never on the MCP channel
        return np.asarray(p(np.ascontiguousarray(x, dtype=np.float32), sr, reset=True), dtype=np.float64)


def load_layer(layer: dict, key: str = "", *, sync_controller: bool = False):
    """Prepared plugin instance for one recipe layer (patch/voice/params applied). NotInstalled if the synth is missing."""
    eng = layer.get("engine")
    if eng not in ENGINES:
        raise RocciaError(f"unknown engine {eng!r}", hint=f"engines: {list(ENGINES)}")
    p = _quiet_load(ENGINES[eng], f"{eng}:{key}")
    if eng == "surge":
        d = find_surge_patch(layer["patch"]).read_bytes()
        if d[:4] != b"CcnK" or d[8:12] != b"FPCh":
            raise RocciaError(f"not a Surge .fxp patch: {layer['patch']}")
        set_state(p, d[60:60 + struct.unpack(">I", d[56:60])[0]])
        p([], duration=0.3, sample_rate=SR, num_channels=2, buffer_size=512, reset=True)   # the patch applies on the first block
        if sync_controller:
            # Surge applies a patch asynchronously. After the first block the
            # processor owns the new patch but JUCE still reports the previous
            # controller values. Restore this *applied* state to sync both
            # before applying the recipe overrides. Leave render paths alone.
            p.raw_state = p.raw_state
    elif eng == "dexed":
        if layer.get("voice"):
            syx, prog = cartridge_from_voice(bytes.fromhex(layer["voice"])), 0
        else:
            syx, prog = find_cartridge(layer["cartridge"]).read_bytes(), int(layer.get("program", 0))
        s = get_state(p)
        m = re.search(rb'sysex="([^"]*)"', s)
        if not m:
            raise RocciaError("unexpected Dexed state format (no sysex attribute)", hint="update Dexed to 0.9.6 or newer")
        s = s[:m.start(1)] + base64.b64encode(syx) + s[m.end(1):]
        s = re.sub(rb'<cartridge program="\d+"', b'<cartridge program="%d"' % prog, s)
        set_state(p, s)
        # parameters saved in the state override the voice: force a program change through the parameter
        pr = p.parameters.get("program") if hasattr(p.parameters, "get") else None
        if pr is not None:
            pr.raw_value = ((prog + 1) % 32) / 31
            pr.raw_value = prog / 31
        p([], duration=0.2, sample_rate=SR, num_channels=2, buffer_size=512, reset=True)
    _set_params(p, layer.get("param"), layer.get("raw"))
    return p


def notes_to_midi(notes: list[tuple], transpose: int = 0, vel_scale: float = 1.0) -> list:
    """[(t_s, midi, dur_s, vel 0..1)] -> list of mido.Message with absolute .time (seconds), note-offs before note-ons
    on the same sample, even when floating-point addition produces slightly different times."""
    from mido import Message
    ev = []
    for t, n, d, v in notes:
        if v <= 0 or vel_scale <= 0 or d <= 0:
            continue
        start, end = round(t * SR), round((t + d) * SR)
        n = int(round(n)) + int(transpose)
        if end <= start or not 0 <= n <= 127:
            continue
        vv = int(max(1, min(127, round(float(v) * 127 * vel_scale))))
        ev.append((start, 1, Message("note_on", note=n, velocity=vv)))
        ev.append((end, 0, Message("note_off", note=n, velocity=0)))
    ev.sort(key=lambda e: (e[0], e[1]))
    return [m.copy(time=sample / SR) for sample, _, m in ev]


# the knobs worth turning on each synth (every other parameter can still be named; see knobs())
KNOBS = {
    "surge": ["a_filter_1_cutoff", "a_filter_1_resonance", "a_filter_2_cutoff", "a_filter_2_resonance", "a_volume",
              "a_amp_eg_attack", "a_amp_eg_release", "a_osc_1_unison_detune", "a_lfo_1_rate", "a_portamento",
              "a_send_fx_1_level", "a_send_fx_2_level", "b_filter_1_cutoff", "b_filter_1_resonance", "global_volume"],
    "dexed": ["cutoff", "resonance", "output", "master_tune_adj", "portamento_tm"],
    "odin": ["filter1_frequency", "filter1_resonance", "filter2_frequency", "filter2_resonance", "master", "glide",
             "lfo1_frequency", "unison_detune", "osc1_detune"],
}


def knob_info(p, name: str) -> dict:
    q = p.parameters[name]
    try:
        scale = {str(v): q.get_text_for_raw_value(v) for v in (0, 0.25, 0.5, 0.75, 1)}
    except Exception:          # some parameters do not describe their values
        scale = {}
    return {"name": name, "now": round(float(q.raw_value), 4), "scale": scale}


def knobs(p, engine: str, words: list[str] | None = None, limit: int = 60) -> dict:
    """The plugin's knobs: the useful ones (KNOBS) or every parameter whose name has all the words.
    -> {"count": all parameters, "knobs": [{"name", "now" (raw 0..1), "scale": {raw: text}}]}."""
    names = list(p.parameters)
    if words:
        pick = [n for n in names if all(w.lower() in n.lower() for w in words)]
    else:
        pick = [n for n in KNOBS.get(engine, []) if n in p.parameters]
    return {"count": len(names), "knobs": [knob_info(p, n) for n in pick[:limit]]}


def play_automated(plugin, notes: list[tuple], duration_s: float, curves: dict, transpose: int = 0,
                   vel_scale: float = 1.0, block: int = 256) -> np.ndarray:
    """play() while knobs move: curves {parameter name: (times_s, raw values 0..1)}. The audio is made in blocks of
    `block` samples and every knob is set, interpolated, at the start of each block."""
    if isinstance(block, bool) or not isinstance(block, (int, np.integer)) or block <= 0:
        raise RocciaError("block must be a positive integer", hint="use 256 samples")
    block = int(block)
    msgs = notes_to_midi(notes, transpose, vel_scale)
    total = int(round(duration_s * SR))
    out = np.zeros((2, total))
    params = {k: plugin.parameters[k] for k in curves}
    i, mi, first = 0, 0, True
    while i < total:
        nb = min(block, total - i)
        t0 = i / SR
        for k, (ts, vs) in curves.items():
            params[k].raw_value = float(np.clip(np.interp(t0, ts, vs), 0.0, 1.0))
        ev = []
        while mi < len(msgs):
            sample = round(msgs[mi].time * SR)
            if sample >= i + nb:
                break
            ev.append(msgs[mi].copy(time=max(0, sample - i) / SR))
            mi += 1
        y = np.asarray(plugin(ev, duration=(nb + 0.25) / SR, sample_rate=SR, num_channels=2, buffer_size=nb,
                              reset=first), dtype=np.float64)
        first = False
        if y.shape[0] == 1:
            y = np.vstack([y, y])
        k = min(nb, y.shape[1])
        out[:, i:i + k] = y[:, :k]
        i += nb
    return out


def play(plugin, notes: list[tuple], duration_s: float, transpose: int = 0, vel_scale: float = 1.0) -> np.ndarray:
    y = plugin(notes_to_midi(notes, transpose, vel_scale), duration=duration_s, sample_rate=SR, num_channels=2,
               buffer_size=512, reset=True)
    y = np.asarray(y, dtype=np.float64)
    if y.shape[0] == 1:
        y = np.vstack([y, y])
    return y


# ------------------------------------------------------------------ fx chains
_FORBIDDEN_PB = {"load_plugin", "VST3Plugin", "AudioUnitPlugin", "ExternalPlugin", "Pedalboard", "Chain", "Mix"}


def _tempo(v, bpm):
    """"1/8d"-style note values in fx args -> seconds at bpm (default 108)."""
    if isinstance(v, str) and re.fullmatch(r"\s*\d+\s*/\s*\d+\s*[dt]?\s*", v):
        from ..fx.time import division_s
        return division_s(v, bpm or 108.0)
    return v


def fx_chain(spec: list[dict], bpm: float | None = None):
    """[{"pb": "Chorus", "args": {...}} | {"vst": "CHOWTapeModel", "param": {...}} | {"ir": "plate-medium", "mix": 0.2, ...}]
    -> callable(x, sr) -> x. "ir" uses fx.space.convolution_reverb. Missing VST -> skipped with a warning, except OTT,
    replaced by Roccia's own multiband (fx.multiband.ott) at the same depth.
    pb args may use note values ("delay_seconds": "1/8d") resolved at bpm. The callable has .warnings and .plugins."""
    import pedalboard as pb
    steps, warnings, used = [], [], []
    for i, e in enumerate(spec or []):
        if "pb" in e:
            name = e["pb"]
            cls = getattr(pb, name, None)
            if name in _FORBIDDEN_PB or not isinstance(cls, type) or not issubclass(cls, pb.Plugin):
                raise RocciaError(f"unknown pedalboard effect {name!r}", hint="use a built-in pedalboard effect class name")
            args = {k: _tempo(v, bpm) for k, v in (e.get("args") or {}).items()}
            board = pb.Pedalboard([cls(**args)])
            steps.append(lambda x, sr, _b=board: _b(np.ascontiguousarray(x, dtype=np.float32), sr, reset=True).astype(np.float64))
        elif "ir" in e:
            from ..fx.space import convolution_reverb
            kw = {"mix": e.get("mix", 0.2), "tail_s": e.get("tail_s", 3.0), "predelay_ms": e.get("predelay_ms", 20.0),
                  "lowcut": e.get("lowcut", 200.0), "highcut": e.get("highcut", 8000.0)}
            # the tail stays inside the length already planned (tail of the notes), as in the original
            steps.append(lambda x, sr, _ir=e["ir"], _kw=kw: convolution_reverb(x, _ir, **_kw)[:, :x.shape[1]])
        elif "vst" in e:
            name = e["vst"]
            if name == "OTT" and plugins.find("OTT") is None:
                # Xfer OTT is closed source and not part of the package: Roccia's own multiband at the same depth
                from ..fx import multiband
                d = multiband.depth_fraction((e.get("param") or {}).get("depth", 100.0))
                steps.append(lambda x, sr, _d=d: multiband.ott(x, "ott", depth=_d)[:, :x.shape[1]])
                used.append("Roccia multiband (OTT)")
                continue
            try:
                p = _quiet_load(name, f"fx:{name}:{i}")
                _set_params(p, e.get("param"), e.get("raw"))
            except Exception as ex:   # missing plugin: the chain still works, the AI is told
                warnings.append(f"skipped {name}: {ex}")
                continue
            used.append(name)
            steps.append(lambda x, sr, _p=p: _quiet_process(_p, x, sr))
        else:
            raise RocciaError(f"bad fx item {e!r}", hint='use {"pb": ...}, {"vst": ...} or {"ir": ...}')

    def chain(x, sr=SR):
        for f in steps:
            x = f(x, sr)
        return x
    chain.warnings = warnings
    chain.plugins = used
    for w in warnings:
        log.warning(w)
    return chain

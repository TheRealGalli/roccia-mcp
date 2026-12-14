"""Reference copy of the ORIGINAL engine (Italian JSON keys, ffmpeg loudness and ffmpeg master), used only as a test
oracle for acceptance test A1: the new engine must reproduce its output. Kept as close to the original code as possible
(same algorithms, same order, same constants); only file paths, plugin lookup and printing were adapted.
Needs ffmpeg on PATH."""
# ruff: noqa: E501, E741  (kept line-for-line close to the original)
from __future__ import annotations

import math
import os
import re
import subprocess

import numpy as np

from roccia_music.core.audio import ffmpeg
from roccia_music.core.plugins import find as find_plugin

SR = 48000
VEL = {"x": 1.0, "o": 0.78, "g": 0.45}
_cache: dict = {}


def leggi(path, root):
    p = path if os.path.isabs(path) else os.path.join(root, path)
    if p not in _cache:
        r = subprocess.run([ffmpeg(), "-v", "error", "-i", p, "-f", "f32le", "-ac", "2", "-ar", str(SR), "-"], capture_output=True, check=True)
        _cache[p] = np.frombuffer(r.stdout, np.float32).reshape(-1, 2).T.astype(np.float64).copy()
    return _cache[p]


def intona(x, st):
    if abs(st) < 1e-3:
        return x
    r = 2 ** (st / 12)
    n = int(x.shape[1] / r)
    t = np.arange(n) * r
    i0 = np.floor(t).astype(int); fr = t - i0; i1 = np.minimum(i0 + 1, x.shape[1] - 1)
    y = x[:, i0] * (1 - fr) + x[:, i1] * fr
    if r > 1.05:
        from pedalboard import LowpassFilter
        y = LowpassFilter(min(20000, 0.45 * SR / r * 1.9))(y.astype(np.float32), SR).astype(np.float64)
    return y


def passi(pat):
    return [(i, VEL[c]) for i, c in enumerate(pat) if c in VEL]


def hp_np(y, hz):
    from pedalboard import HighpassFilter
    return HighpassFilter(hz)(y.astype(np.float32), SR).astype(np.float64)


def svf_auto(x, tipo, punti, q=0.8):
    t0, t1 = punti[0][0], punti[-1][0]
    i0, i1 = int(t0 * SR), min(x.shape[1], int(t1 * SR) + int(0.3 * SR))
    tt = np.arange(i0, i1) / SR
    f = np.exp(np.interp(tt, [p[0] for p in punti], [math.log(p[1]) for p in punti]))
    f = np.clip(f, 20, 0.45 * SR)
    g = np.tan(np.pi * f / SR); k = 1 / q
    a1 = 1 / (1 + g * (g + k)); a2 = g * a1; a3 = g * a2
    y = x.copy()
    for c in range(2):
        v = x[c, i0:i1]; out = np.empty_like(v); ic1 = ic2 = 0.0
        for n in range(len(v)):
            v3 = v[n] - ic2; v1 = a1[n] * ic1 + a2[n] * v3; v2 = ic2 + a2[n] * ic1 + a3[n] * v3
            ic1 = 2 * v1 - ic1; ic2 = 2 * v2 - ic2
            out[n] = v2 if tipo == "lp" else v[n] - k * v1 - v2
        y[c, i0:i1] = out
    return y


class Monta:
    def __init__(self, A, root):
        self.A = A
        self.root = root
        self.bpm = A["bpm"]
        self.passo = 60 / self.bpm / 4
        self.batt = 16 * self.passo
        self.n = int((A["battute"] + 2) * self.batt * SR)
        self.bus = {}
        self.colpi = {}

    def buf(self, nome):
        if nome not in self.bus:
            self.bus[nome] = np.zeros((2, self.n))
        return self.bus[nome]

    def metti(self, bus, x, t, g, pan=0.0, fino=None):
        i = int(round(t * SR))
        if i >= self.n:
            return
        x = x[:, : self.n - i]
        if fino is not None:
            m = max(0, int(round(fino * SR)) - i)
            if m < x.shape[1]:
                x = x[:, :m].copy()
                f = min(m, int(0.004 * SR))
                if f:
                    x[:, -f:] *= np.linspace(1, 0, f)
        if pan:
            x = x * np.array([[min(1, 1 - pan)], [min(1, 1 + pan)]])
        self.buf(bus)[:, i:i + x.shape[1]] += g * x

    def traccia(self, T):
        if T.get("automazione") and not T.get("_dentro"):
            vero = T["bus"]; T2 = dict(T, bus="__tmp__", _dentro=True)
            self.bus.pop("__tmp__", None)
            self.traccia(T2)
            x = self.bus.pop("__tmp__", np.zeros((2, self.n)))
            for A_ in T["automazione"]:
                x = svf_auto(x, A_["tipo"], [(b * self.batt, hz) for b, hz in A_["punti"]], A_.get("q", 0.8))
            self.buf(vero)[:] += x
            return
        g0 = 10 ** (T.get("gain_db", 0) / 20)
        pan = T.get("pan", 0.0)
        if "stem" in T:
            x = leggi(T["stem"], self.root)
            for P in T["parti"]:
                L = P.get("lunghezza_battute") or round(x.shape[1] / SR / self.batt)
                b = P["da"]
                while b < P["a"]:
                    fino = P["a"] * self.batt
                    self.metti(T["bus"], x, b * self.batt, g0 * 10 ** (P.get("gain_db", 0) / 20), pan, fino=fino if b + L > P["a"] else None)
                    b += L
            return
        S = self.A["suoni"][T["suono"]]
        base = leggi(S["file"], self.root) * 10 ** (S.get("gain_db", 0) / 20)
        eventi = []
        for P in T["parti"]:
            extra = (P.get("max_s", T.get("max_s")), P.get("allinea_fine", T.get("allinea_fine", False)))
            nota0 = P.get("nota", T.get("nota"))
            taglia = P.get("taglia", T.get("taglia", False))
            g = P.get("vel", 1.0) * 10 ** (P.get("gain_db", 0) / 20)
            if "colpi" in P:
                for c in P["colpi"]:
                    ms = extra[0]
                    if len(c) > 4 and c[4]:
                        d = c[4] * self.passo
                        ms = min(ms, d) if ms else d
                    nota_c = c[3] if (len(c) > 3 and c[3] is not None) else nota0
                    eventi.append((c[0] * self.batt + c[1] * self.passo, c[2] * g, nota_c, taglia, ms, extra[1]))
                continue
            pats = P["pattern16"] if isinstance(P["pattern16"], list) else [P["pattern16"]]
            for k, b in enumerate(range(P["da"], P["a"])):
                pat = P["ultima"] if (b == P["a"] - 1 and P.get("ultima")) else pats[k % len(pats)]
                for s, v in passi(pat):
                    eventi.append((b * self.batt + s * self.passo, v * g, nota0, taglia, *extra))
        eventi.sort(key=lambda e: e[0])
        self.colpi[T["id"]] = [e[0] for e in eventi if not e[5]]
        cache = {}
        for j, (t, v, nota, taglia, max_s, fine) in enumerate(eventi):
            st = (nota - S["midi"]) if (nota is not None and S.get("midi") is not None) else 0.0
            if st not in cache:
                cache[st] = intona(base, st)
            x = cache[st]
            if fine:
                t = t - x.shape[1] / SR
            fino = eventi[j + 1][0] if (taglia and j + 1 < len(eventi)) else None
            if max_s:
                fino = min(fino, t + max_s) if fino is not None else t + max_s
            self.metti(T["bus"], x, max(0.0, t), g0 * v, pan, fino=fino)

    def sidechain(self, SC):
        t = sorted(x for k in SC["da"] for x in self.colpi.get(k, []))
        if not t:
            return
        g = np.zeros(self.n)
        rel = SC.get("rilascio_ms", 140) / 1000
        prof = 1 - (1 - 10 ** (SC["db"] / 20)) * np.exp(-np.arange(int(rel * 4 * SR)) / (rel * SR))
        att = int(0.002 * SR)
        g[:] = 1
        for x in t:
            i = int(x * SR)
            seg = prof[: self.n - i]
            g[i:i + len(seg)] = np.minimum(g[i:i + len(seg)], seg)
            if i - att > 0:
                g[i - att:i] = np.minimum(g[i - att:i], np.linspace(1, prof[0], att))
        for b in SC["su"]:
            if b in self.bus:
                self.bus[b] *= g

    def nastro(self, N):
        i0 = int(round((N["battuta"] * self.batt + N.get("passo", 0) * self.passo) * SR))
        n = int(round(N.get("passi", 4) * self.passo * SR))
        n = min(n, self.n - i0)
        if n <= 0:
            return
        u = np.linspace(0, 1, n)
        rate = np.clip(1 - u ** N.get("forma", 1.6), 0, 1)
        pos = i0 + np.concatenate([[0.0], np.cumsum(rate[:-1])])
        p0 = np.floor(pos).astype(int); fr = pos - p0
        fade = np.ones(n); f = min(n, int(0.03 * SR)); fade[-f:] = np.linspace(1, 0, f)
        for b in N.get("bus") or [k for k in self.bus if k not in ("fx", "sd")]:
            if b not in self.bus:
                continue
            x = self.bus[b]
            y = (x[:, p0] * (1 - fr) + x[:, np.minimum(p0 + 1, self.n - 1)] * fr) * fade
            x[:, i0:i0 + n] = hp_np(y, 28)


def lufs(x):
    r = subprocess.run([ffmpeg(), "-hide_banner", "-nostats", "-f", "f32le", "-ar", str(SR), "-ac", "2", "-i", "-", "-af", "ebur128=peak=true",
                        "-f", "null", "-"], input=np.ascontiguousarray(x.T, dtype=np.float32).tobytes(), capture_output=True)
    s = r.stderr.decode(); s = s[s.rfind("Summary"):]
    I = re.search(r"I:\s+(-?[\d.]+|-inf) LUFS", s).group(1); P = re.search(r"Peak:\s+(-?[\d.]+|-inf) dBFS", s).group(1)
    return (float(I) if I != "-inf" else -99.0), (float(P) if P != "-inf" else -99.0)


def _airwindows(effect):
    from pedalboard import load_plugin

    from roccia_music.engine.juce_state import airwindows
    p = load_plugin(str(find_plugin("Airwindows Consolidated")))
    airwindows(p, effect)
    return p


def processa_bus(nome, x, cfg):
    from pedalboard import HighpassFilter, LowpassFilter, Pedalboard, load_plugin
    c = cfg.get(nome, {})
    if c.get("hp"):
        x = HighpassFilter(c["hp"])(x.astype(np.float32), SR).astype(np.float64)
    if c.get("lp"):
        x = LowpassFilter(c["lp"])(x.astype(np.float32), SR).astype(np.float64)
    if c.get("riverbero"):
        from pedalboard import Reverb
        rv = c["riverbero"]
        pad = np.zeros((2, int(4 * SR)))
        y = HighpassFilter(rv.get("hp", 250))(np.concatenate([x, pad], 1).astype(np.float32), SR)
        y = Reverb(room_size=rv.get("stanza", 0.85), damping=rv.get("smorza", 0.4), wet_level=1.0, dry_level=0.0, width=rv.get("largo", 0.9))(y, SR)
        x = x + rv.get("wet", 0.25) * y.astype(np.float64)[:, :x.shape[1]]
    if c.get("eq"):
        from pedalboard import PeakFilter
        x = Pedalboard([PeakFilter(cutoff_frequency_hz=f, gain_db=g, q=q) for f, g, q in c["eq"]])(x.astype(np.float32), SR).astype(np.float64)
    if c.get("satura") and c["satura"] > 1:
        r0 = np.sqrt(np.mean(x ** 2)) + 1e-12
        x = np.tanh(c["satura"] * x) / c["satura"]
        x *= r0 / (np.sqrt(np.mean(x ** 2)) + 1e-12)
    try:
        if c.get("densita"):
            p = _airwindows("Density2"); p.density = c["densita"]
            x = p(x.astype(np.float32), SR).astype(np.float64)
        if c.get("ott"):
            p = load_plugin(str(find_plugin("OTT"))); p.depth = float(c["ott"])
            x = p(x.astype(np.float32), SR).astype(np.float64)
    except Exception:
        pass
    if c.get("largo"):
        L = c["largo"]; M_, S_ = (x[0] + x[1]) / 2, (x[0] - x[1]) / 2
        Sh = HighpassFilter(L.get("sopra", 1500))(np.stack([S_, S_]).astype(np.float32), SR)[0].astype(np.float64)
        S_ = S_ + (10 ** (L.get("db", 3) / 20) - 1) * Sh
        x = np.stack([M_ + S_, M_ - S_])
    if c.get("mono_sotto"):
        m = x.mean(0)
        lo = LowpassFilter(c["mono_sotto"])(np.stack([m, m]).astype(np.float32), SR).astype(np.float64)
        x = x - LowpassFilter(c["mono_sotto"])(x.astype(np.float32), SR).astype(np.float64) + lo
    return x


def master(x, M):
    from pedalboard import HighpassFilter
    x = HighpassFilter(25)(x.astype(np.float32), SR).astype(np.float64)
    if M.get("colla"):
        from pedalboard import Compressor
        C = M["colla"]
        x = Compressor(threshold_db=C.get("soglia_db", -12), ratio=C.get("rapporto", 2), attack_ms=C.get("attacco_ms", 30),
                       release_ms=C.get("rilascio_ms", 120))(x.astype(np.float32), SR).astype(np.float64)
    try:
        p = _airwindows("Console7Buss"); p.master = 0.9
        x = p(x.astype(np.float32), SR).astype(np.float64)
    except Exception:
        pass
    obiettivo, tetto = M.get("lufs", -7.5), M.get("tetto_db", -1.0)
    L0, _ = lufs(x)
    g = obiettivo - L0
    lim = 10 ** ((tetto - 0.3) / 20)
    for _ in range(6):
        filt = (f"volume={g:.2f}dB,aresample=192000,asoftclip=type=tanh:threshold=1:output=1,"
                f"alimiter=limit={lim:.4f}:attack=1:release=40:level=0:asc=1,aresample=48000")
        r = subprocess.run([ffmpeg(), "-v", "error", "-f", "f32le", "-ar", str(SR), "-ac", "2", "-i", "-", "-af", filt, "-f", "f32le", "-"],
                           input=np.ascontiguousarray(x.T, dtype=np.float32).tobytes(), capture_output=True, check=True)
        y = np.frombuffer(r.stdout, np.float32).reshape(-1, 2).T.astype(np.float64)[:, :x.shape[1]]
        L2, P2 = lufs(y)
        if abs(L2 - obiettivo) < 0.3 or g > 30:
            break
        g += (obiettivo - L2) * 1.1
    if P2 > tetto:
        y = y * 10 ** ((tetto - P2) / 20)
    return y


def render(A, root):
    """Returns (pre_master_mix, mastered_mix) exactly as the original main() computed them."""
    M = Monta(A, root)
    for T in A["tracce"]:
        M.traccia(T)
    if A.get("sidechain"):
        M.sidechain(A["sidechain"])
    for N in A.get("nastro", []):
        M.nastro(N)
    for nome in list(M.bus):
        M.bus[nome] = processa_bus(nome, M.bus[nome], A.get("bus", {}))
    mix = sum(M.bus.values())
    fine = int(A["battute"] * M.batt * SR + 1.5 * SR)
    mix = mix[:, :fine]
    mix[:, -int(1.5 * SR):] *= np.linspace(1, 0, int(1.5 * SR)) ** 2
    return mix.copy(), master(mix, A.get("master", {}))

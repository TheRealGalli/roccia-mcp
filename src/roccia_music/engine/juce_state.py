"""Read/write the XML state of JUCE plugins inside a VST3 raw_state blob (used to pick an effect inside
Airwindows Consolidated, e.g. "Density2" or "Console7Buss"). Port of the original engine's helper."""
from __future__ import annotations

import re

_ALPHABET = ".ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+"


def _b64_dec(s: str) -> bytes:
    n, _, data = s.partition(".")
    n = int(n)
    out = bytearray(n)
    for i, ch in enumerate(data):
        v = _ALPHABET.index(ch)
        for b in range(6):
            bit = i * 6 + b
            if bit >= n * 8:
                break
            if v >> b & 1:
                out[bit // 8] |= 1 << (bit % 8)
    return bytes(out)


def _b64_enc(d: bytes) -> str:
    nbit = len(d) * 8
    out = []
    for i in range((nbit + 5) // 6):
        v = 0
        for b in range(6):
            bit = i * 6 + b
            if bit < nbit and d[bit // 8] >> (bit % 8) & 1:
                v |= 1 << b
        out.append(_ALPHABET[v])
    return f"{len(d)}." + "".join(out)


def _read(raw: bytes) -> bytes:
    m = re.search(rb"<IComponent>(.*?)</IComponent>", raw, re.S)
    return _b64_dec(m.group(1).decode())


def _write(raw: bytes, blob: bytes) -> bytes:
    m = re.search(rb"<IComponent>(.*?)</IComponent>", raw, re.S)
    new = raw[:m.start(1)] + _b64_enc(blob).encode() + raw[m.end(1):]
    xml_len = len(new) - 8   # VST3 header: "VC2!" + 4-byte little-endian length
    return new[:4] + xml_len.to_bytes(4, "little") + new[8:]


def airwindows(plugin, effect: str, values: tuple[float, ...] = ()):
    """Select `effect` inside Airwindows Consolidated and optionally set its parameters (0..1)."""
    raw = plugin.raw_state
    blob = _read(raw)
    i0 = blob.index(b"<?xml")
    i1 = blob.index(b"/>", i0) + 2
    xml = blob[i0:i1].decode()
    xml = re.sub(r'currentProcessorName="[^"]*"', f'currentProcessorName="{effect}"', xml)
    for k, v in enumerate(values):
        xml = re.sub(rf'awp_{k}="[^"]*"', f'awp_{k}="{float(v)}"', xml)
    rest = blob[i1:]
    new_xml = xml.encode()
    body = new_xml + rest
    length = len(new_xml) + rest.index(b"\x00") + 1 if b"\x00" in rest else len(body)
    plugin.raw_state = _write(raw, blob[:4] + length.to_bytes(4, "little") + body)
    return plugin

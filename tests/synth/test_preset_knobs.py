"""Asynchronous patches must be read back before automation is authored."""
from __future__ import annotations

import struct
from types import SimpleNamespace
from unittest.mock import patch

from roccia_music.synth import host


def test_applied_surge_controller_is_synced_before_overrides():
    class Fake:
        def __init__(self):
            self.parameters = {"a_filter_1_cutoff": SimpleNamespace(raw_value=0.)}

        def __call__(self, *args, **kwargs):
            self.current = .3513

        @property
        def raw_state(self):
            return self.current

        @raw_state.setter
        def raw_state(self, value):
            self.parameters["a_filter_1_cutoff"].raw_value = value

    layer = {"engine": "surge", "patch": "test.fxp"}
    b = b"CcnK" + bytes(4) + b"FPCh" + bytes(44) + struct.pack(">I", 4) + b"data"
    with (patch.object(host, "_quiet_load", return_value=Fake()),
          patch.object(host, "find_surge_patch", return_value=SimpleNamespace(read_bytes=lambda: b)),
          patch.object(host, "set_state")):
        for overrides, expected in (({}, .3513), ({"a_filter_1_cutoff": .7}, .7)):
            p = host.load_layer(dict(layer, raw=overrides), sync_controller=True)
            assert host.knobs(p, "surge")["knobs"][0]["now"] == expected

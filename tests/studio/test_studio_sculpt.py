"""Roccia Studio effects on the wave (contract §10.7): request parsing, the cut, the chain. Tiny arrays only (no render,
no plugin): `reverse` and `saturate` are a slice and a tanh."""
import os
import sys
import tempfile
from pathlib import Path

_SRC = Path(__file__).resolve().parents[2] / "src"
if str(_SRC) not in sys.path:
    sys.path.insert(0, str(_SRC))

os.environ["ROCCIA_STUDIO_CONFIG_DIR"] = tempfile.mkdtemp(prefix="roccia-studio-cfg-")
os.environ.pop("ROCCIA_STUDIO_DIR", None)

import numpy as np  # noqa: E402

from roccia_music.studio import sculpt as SC  # noqa: E402


def raises(fn, *a):
    try:
        fn(*a)
    except SC.SculptError as e:
        return str(e)
    raise AssertionError(f"no error for {a!r}")


def test_parse_chain():
    assert SC.parse_chain({"effetto": "reverse"}) == [{"effetto": "reverse", "parametri": {}}]
    assert SC.parse_chain({"effetto": "saturate", "parametri": {"drive": 2}}) == [{"effetto": "saturate", "parametri": {"drive": 2}}]
    c = SC.parse_chain({"catena": [{"effetto": "reverse"}, {"effetto": "saturate", "parametri": {"drive": 1.5}}],
                        "effetto": "ignored-when-catena"})
    assert [s["effetto"] for s in c] == ["reverse", "saturate"]
    assert SC.parse_chain({}) == [] and SC.parse_chain({"catena": []}) == []
    assert "sconosciuto" in raises(SC.parse_chain, {"effetto": "nope"})
    raises(SC.parse_chain, {"effetto": "../x"})
    raises(SC.parse_chain, {"catena": "reverse"})
    raises(SC.parse_chain, {"catena": [{"effetto": "reverse", "parametri": [1]}]})
    raises(SC.parse_chain, {"catena": [{"effetto": "reverse"}] * (SC.MAX_STEPS + 1)})


def test_parse_cut():
    assert SC.parse_cut(None) is None
    assert SC.parse_cut({"inizio_s": 1, "fine_s": 2.5}) == {"inizio_s": 1.0, "fine_s": 2.5}
    assert SC.parse_cut({"fine_s": 2}) == {"inizio_s": 0.0, "fine_s": 2.0}
    assert SC.parse_cut({"inizio_s": 3}) == {"inizio_s": 3.0, "fine_s": None}
    for bad in [{"inizio_s": 2, "fine_s": 1}, {"inizio_s": -1}, {"inizio_s": "1"}, {"inizio_s": True}, [0, 1],
                {"fine_s": float("nan")}]:
        raises(SC.parse_cut, bad)


def test_cut_and_chain():
    sr = 1000
    x = np.vstack([np.arange(1000, dtype=float) / 1000, np.arange(1000, dtype=float) / 1000])
    y = SC.cut(x, {"inizio_s": 0.25, "fine_s": 0.75}, sr)
    assert y.shape == (2, 500)
    assert np.allclose(y[:, 10:-10], x[:, 260:740])                   # untouched between the 2 ms edge fades
    assert y[0, 0] == 0.0 and y[0, -1] < x[0, 749]                    # faded in and out at the cut
    assert SC.cut(x, None, sr) is x
    whole = SC.cut(x, {"inizio_s": 0.0, "fine_s": 5.0}, sr)           # no cut inside: no fades
    assert np.array_equal(whole, x)
    try:
        SC.cut(x, {"inizio_s": 2.0, "fine_s": None}, sr)
        raise AssertionError("cut after the end accepted")
    except Exception as e:
        assert "after the end" in str(e)
    r, bpm = SC.run_chain(x, [{"effetto": "reverse", "parametri": {}}], 100)
    assert np.array_equal(r, x[:, ::-1]) and bpm == 100
    from roccia_music.core import dsp
    r2, _ = SC.run_chain(x, [{"effetto": "reverse", "parametri": {}}, {"effetto": "saturate", "parametri": {"drive": 1.5}}], None)
    assert np.allclose(r2, dsp.saturate(x[:, ::-1], 1.5))


if __name__ == "__main__":
    import traceback
    tests = [(n, f) for n, f in list(globals().items()) if n.startswith("test_") and callable(f)]
    failed = []
    for name, fn in tests:
        try:
            fn()
            print(f"ok    {name}")
        except Exception:
            failed.append(name)
            print(f"FAIL  {name}")
            traceback.print_exc()
    print(f"\n{len(tests) - len(failed)} passed, {len(failed)} failed")
    sys.exit(1 if failed else 0)

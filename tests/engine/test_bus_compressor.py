"""One stereo-linked compressor per summed bus, including the browser path."""
import shutil
import subprocess
from pathlib import Path

import numpy as np
import pytest

from roccia_music.core.audio import SR
from roccia_music.engine import arrangement as A
from roccia_music.engine.buses import compress_sum, process_bus


def test_sum_is_linked_and_distinct_from_distributed_compression():
    single = np.tile([[.08], [-.02]], (1, SR))
    cfg = {"compressor": {"threshold_db": -20, "ratio": 2}}
    solo, _ = process_bus("music", single, cfg)
    np.testing.assert_array_equal(single, solo)
    together, warnings = process_bus("music", single + single, cfg)
    assert not warnings
    assert together[0, -1] == pytest.approx((.16 * .1)**.5)
    assert together[0, -1] < (solo + solo)[0, -1]
    np.testing.assert_allclose(together[1], -.25 * together[0])
    assert process_bus("music", single, {})[0] is single
    assert compress_sum(single, {"ratio": 1}) is single


def test_validate_bus_compressor():
    arr = A.load(A.example())
    for buses in (arr["buses"], arr["slowed"]["buses"]):
        bus = buses.setdefault("music", {})
        for cfg in [None, False, [], {"attack": 12}, {"ratio": True}, {"release_ms": 0},
                    {"threshold_db": float("nan")}, {"attack_ms": .1}, {"ratio": 21}]:
            bus["compressor"] = cfg
            assert any(".compressor" in e for e in A.validate(arr)["errors"])
        bus["compressor"] = {}
        assert not any(".compressor" in e for e in A.validate(arr)["errors"])


def test_same_curve_in_browser_across_render_chunks_and_partial_blocks():
    node = shutil.which("node")
    if not node or int(subprocess.check_output([node, "-p", "process.versions.node.split('.')[0]"])) < 22:
        pytest.skip("Node 22+ is required to compare browser DSP")
    script = """
        import {SumDetector, busSettings} from './src/roccia_music/studio/web/js/bus-compressor.js';
        const bytes=[];
        for await (const chunk of process.stdin) bytes.push(chunk);
        const b=Buffer.concat(bytes);
        const x=new Float64Array(b.buffer,b.byteOffset,b.byteLength/8);
        const n=x.length/2, d=new SumDetector(Number(process.argv[1]),busSettings({}));
        for(let i=0;i<n;i+=128) {
          const left=x.subarray(i,Math.min(i+128,n)), right=x.subarray(n+i,n+i+128);
          d.run(left,right,left,right);
        }
        process.stdout.write(b);
    """
    x = np.random.default_rng(42).normal(0, .3, (2, 5*SR + 7))
    x[:, SR:2*SR] *= .05
    out = subprocess.check_output([node, "--input-type=module", "-e", script, str(SR)],
                                  cwd=Path(__file__).resolve().parents[2], input=x.tobytes())
    np.testing.assert_allclose(np.frombuffer(out).reshape(x.shape), compress_sum(x, {}), atol=1e-12)

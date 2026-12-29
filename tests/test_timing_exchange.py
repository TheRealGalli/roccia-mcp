"""Cross-language sample rounding and bounded AV serialization."""
import json
import os
import subprocess
import tempfile
import unittest
from pathlib import Path
from unittest.mock import patch

import numpy as np

from roccia_music.core.audio import SR
from roccia_music.core.control_clock import pack_curve
from roccia_music.core.errors import RocciaError
from roccia_music.studio import av_score
from roccia_music.studio.control_score import hit_timestamp

from .example_contact_clock import FPS, SAMPLES, START, STOP


class TimingExchange(unittest.TestCase):
    def test_rounding_consensus(self):
        # Exact ties, their neighbours and times rounded onto a tie, up to 10 hours.
        seconds = [(base + i + .5) / SR + delta for base in (0, 6576, 22576, 35999 * SR)
                   for i in range(96) for delta in (-.4e-9, 0., .4e-9)]
        stamps = [hit_timestamp(t) for t in seconds]
        expected = [round(t * SR) for t in seconds]
        self.assertEqual([round(s * SR) for s in stamps], expected)
        self.assertEqual([hit_timestamp(s) for s in stamps], stamps)
        self.assertLessEqual(max(abs(s-t) for s, t in zip(stamps, seconds, strict=True)), 1.01e-9)
        result = subprocess.run(["node", "-e", """
            const t=JSON.parse(require('node:fs').readFileSync(0,'utf8'));
            console.log(JSON.stringify(t.map(x=>Math.round(x*48000))));
        """], input=json.dumps(stamps), text=True, capture_output=True, timeout=10, check=True)
        self.assertEqual(json.loads(result.stdout), expected)

    def test_block_output_matches_plain_json(self):
        for size in (1, 16383, 16384, 32767, 32768):
            points = np.linspace(0, 1, size)
            for digits in (5, 6):
                def timing(compact, points=points, digits=digits):
                    curve = pack_curve(points, 60, digits, summary_only=False, compact=compact)
                    return {"title": 'a"b / è 🥁', "hits": {"kick": [[.5, 1.]]},
                            "signals": {"test": curve, "other": curve}, "source": {"id": 1}}
                plain = av_score._encode(timing(False))
                self.assertEqual(av_score._encode_timing(timing(True)), plain)
        with patch.object(av_score, "LIMIT", 16), self.assertRaises(RocciaError):
            av_score._encode_timing(timing(True))

    def test_binding_only_still_checks_full_document_and_digest(self):
        with tempfile.TemporaryDirectory() as root:
            path = Path(root) / "probe.json"
            path.write_text('{"source":{"version":"v1"},"signals":[0.0,1.0,1e-5]}')
            original, digest = av_score._read(path)
            self.assertEqual(av_score._read(path, binding_only=True), (original["source"], digest))
            path.write_text(path.read_text().replace("1e-5", "1e-6"))
            self.assertNotEqual(av_score._read(path, binding_only=True)[1], digest)
            path.write_text(path.read_text()[:-1])
            with self.assertRaises(json.JSONDecodeError):
                av_score._read(path, binding_only=True)

    def test_reject_changed_score_during_encoding_and_reuse(self):
        from .example_av_signals import fixture

        with tempfile.TemporaryDirectory() as root, patch.dict(os.environ, VISIONS_HOME=root):
            project, visual = fixture(Path(root))
            saved = project / "arrangements/v1.json"
            original = saved.read_bytes()
            encode = av_score._encode_timing

            def export():
                return av_score.studio_av_score(str(project), "v1", "visual", action="export", controls="score")

            def change(timing):
                payload = encode(timing)
                saved.write_bytes(original + b" ")
                return payload

            for existing in (False, True):
                if existing:
                    export()
                with patch.object(av_score, "_encode_timing", change), self.assertRaises(RocciaError):
                    export()
                self.assertEqual(len(list((visual / "assets").iterdir())), int(existing))
                saved.write_bytes(original)

    @unittest.skipUnless(os.environ.get("ROCCIA_VISION_DIR"), "Optional isolated Vision reader")
    def test_real_reader_recovers_distinct_samples_and_preserves_coincidences(self):
        from .test_control_interop import ControlInterop

        reader = ControlInterop()
        reader.setUp()
        self.addCleanup(reader.doCleanups)
        arr = json.loads(reader.original)
        samples = sorted([*SAMPLES, 6976.5, 22576.5])
        arr["tracks"][0]["parts"][0]["hits"] = [[0, n/6000, 1] for n in samples]
        reader.source.write_text(json.dumps(arr))
        selected = reader.studio("export", controls="score", signals=["scorePulse"])
        want = [(i, round(n), round(n)-START) for i, n in enumerate(samples) if START <= n < STOP]
        for fps in FPS:
            name = f"contacts{fps}"
            init = reader.vision_call("init", name=name, actor="qa", role="director", expectedRevision=0,
                                      version="v7", timing=selected["timing"], start=.137, duration=.5,
                                      fps=fps, sampleRate=SR)
            self.assertEqual(init["timingSha256"], selected["sha256"])
            rows = reader.vision_call("timeline", name=name, kind="hit")["rows"]
            self.assertEqual([(h["index"], h["songSample"], h["sample"]) for h in rows], want)

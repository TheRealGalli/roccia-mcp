"""Small checks for sample preparation and playback-ready MCP results."""
import tempfile
import unittest
from pathlib import Path
from unittest.mock import patch

import numpy as np

from roccia_music.sounds import index, search, user
from scripts import build_scene_bank as bank


class TestSceneBank(unittest.TestCase):
    def test_voice_and_open_hat(self):
        for note in ['C4', 'Fs5', 'As4']:
            self.assertEqual(user.guess_category(f'S/S_oh_mf_{note}.flac')[0], 'choir')
        self.assertEqual(user.guess_category('kit/oh_12.wav')[2], 'hat_open')

    def test_proof(self):
        row = dict(id='bell', licence='CC-BY-4.0', credit='Credit', music_use='attribution',
                   source_url='https://example.org/bell', redistributable=True)
        self.assertTrue(bank.verified(row, 'CC BY 4.0'))
        self.assertFalse(bank.verified(row, 'CC0'))
        self.assertFalse(bank.verified(dict(row, credit=''), 'CC BY 4.0'))

    def test_stereo_link_and_leading_silence(self):
        rate = 44100
        x = np.sin(np.arange(rate)*2*np.pi*440/rate)
        x[:rate//4] = 0
        src = np.stack([x, -.5*x], axis=1)
        original = src.copy()
        pcm, info = bank.prepare(src, rate, 'choir')
        self.assertTrue(np.array_equal(original, src))
        self.assertTrue(rate*.24 < info['trim_frames'] < rate*.25)
        self.assertLessEqual(np.abs(pcm).max(), 22300)
        self.assertLessEqual(np.max(abs(pcm[:,1]+pcm[:,0]*.5)), 1)
        self.assertEqual(abs(pcm[[0,-1]]).max(), 0)
        self.assertAlmostEqual(bank.measure.integrated_lufs(pcm.T/32768,rate), -18, places=1)

    def test_mcp_skips_absent_files_before_limit(self):
        with tempfile.TemporaryDirectory() as d:
            base = Path(d)
            db = str(base / 'index.sqlite')
            index.create(db, {})
            index.add(db, [dict(id=f'v{i:03}', path=f'{i}.flac', kind='oneshot', category='choir',
                                description='Voce', licence='CC0-1.0') for i in range(125)])
            (base / '124.flac').touch()
            entry = dict(db=db,files_dir=d,kind='pack',name='example')
            with patch.object(index, 'installed_indexes', return_value=[entry]):
                for query in ('voce', None):
                    found = search.search_ex(query, category='choir', limit=1, available_only=True)
                    self.assertEqual([x['ref'] for x in found['results']],['pack:example/v124'])

    def test_exact_words_across_banks_before_broader_matches(self):
        with tempfile.TemporaryDirectory() as d:
            banks = []
            for name in ['coro', 'coro lungo']:
                db = str(Path(d) / (name+'.sqlite'))
                index.create(db, {})
                (Path(d) / (name+'.flac')).touch()
                index.add(db, [dict(id=name, path=name+'.flac', kind='oneshot', category='choir',
                                    description=name, licence='CC0-1.0')])
                banks.append(dict(db=db,files_dir=d,kind='pack',name=name))
            with patch.object(index, 'installed_indexes', return_value=banks):
                hits = search.search_ex('coro lungo', available_only=True)['results']
                self.assertEqual([x['description'] for x in hits], ['coro lungo'])
                self.assertEqual(len(search.search_ex('coro ampio', available_only=True)['results']), 2)

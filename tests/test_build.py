import json
from hashlib import sha256
from pathlib import Path
from tempfile import TemporaryDirectory
import unittest
from zipfile import ZipFile, ZipInfo

from scripts.build import AUDIO, BASE, ENTRIES, ROOT, compose, verify


class BuildTests(unittest.TestCase):
    def setUp(self):
        tmp = TemporaryDirectory()
        self.addCleanup(tmp.cleanup)
        self.root = Path(tmp.name)
        self.module = self.root / 'a.zip'
        with ZipFile(self.module, 'w') as archive:
            for name in (*ENTRIES, '.studio/locale', 'motore/libreria.json', 'motore/src/roccia_music/server.py'):
                archive.writestr(AUDIO + name, b'')
            archive.writestr(AUDIO + 'motore/pyproject.toml', 'version = "1.0"')

    def test_identity(self):
        output = self.root / 'starter.zip'
        with ZipFile(self.module) as source:
            compose(source, output, '1.0')
            with ZipFile(output) as package:
                self.assertEqual(len(package.namelist()), len(source.namelist()) + 5)
                for f in source.namelist():
                    self.assertEqual(source.read(f), package.read(BASE + f))
                manifest = json.loads(package.read(BASE + 'roccia.json'))
                self.assertEqual(manifest['modules'], {'audio': {'root': 'Roccia Audio', 'version': '1.0'}})

    def test_reject_corrupt_or_different_release(self):
        data = self.module.read_bytes()
        lock = {'sha256': sha256(data).hexdigest(), 'bytes': len(data)}
        verify(self.module, lock)
        with ZipFile(self.module) as source, self.assertRaises(ValueError):
            compose(source, self.root / 'out.zip', '2.0')
        self.module.write_bytes(data[:-1] + b'x')
        with self.assertRaises(ValueError):
            verify(self.module, lock)

    def test_inaccessible_directory(self):
        with ZipFile(self.module, 'a') as archive:
            folder = ZipInfo(AUDIO + 'motore/')
            folder.external_attr = 0o600 << 16
            archive.writestr(folder, b'')
        with ZipFile(self.module) as source, self.assertRaisesRegex(ValueError, 'Inaccessible'):
            compose(source, self.root / 'out.zip', '1.0')

    def test_private_module_excluded(self):
        catalog = json.loads((ROOT / 'catalog.json').read_bytes())
        self.assertNotIn('url', catalog['modules']['vision'])
        with ZipFile(self.module, 'a') as archive:
            archive.writestr('Roccia Vision/private', b'')
        with ZipFile(self.module) as source, self.assertRaises(ValueError):
            compose(source, self.root / 'out.zip', '1.0')

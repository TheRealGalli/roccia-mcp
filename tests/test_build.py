import json
from hashlib import sha256
from pathlib import Path
from tempfile import TemporaryDirectory
import unittest
from unittest.mock import patch
from zipfile import ZipFile, ZipInfo

from scripts.build import AUDIO, BASE, ENTRIES, ROOT, WEB, check_vision, compose, site, verify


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

    def vision_module(self):
        path = self.root / 'vision.zip'
        with ZipFile(path, 'w') as archive:
            for name in ('AGENTS.md', 'engine/project.js', 'guides/start.md', 'package-lock.json'):
                archive.writestr('Roccia Vision/' + name, b'data')
            archive.writestr('Roccia Vision/package.json', '{"name":"roccia-visions","version":"1.0.0"}')
            server = ZipInfo('Roccia Vision/mcp/server.js')
            server.external_attr = 0o100755 << 16
            archive.writestr(server, b'server')
        return path

    def test_paired_workspace(self):
        source = self.vision_module()
        output = self.root / 'paired.zip'
        with ZipFile(self.module) as audio, ZipFile(source) as vision:
            compose(audio, output, '1.0', vision=vision, visual='1.0.0')
            with ZipFile(output) as package:
                modules = json.loads(package.read(BASE + 'roccia.json'))['modules']
                self.assertEqual(modules['audio']['version'], '1.0')
                self.assertEqual(modules['vision'], {'root': 'Roccia Vision', 'version': '1.0.0'})
                for archive in (audio, vision):
                    for name in archive.namelist():
                        self.assertEqual(package.read(BASE + name), archive.read(name))
                server = package.getinfo(BASE + 'Roccia Vision/mcp/server.js')
                self.assertEqual(server.external_attr >> 16, 0o100755)

    def test_wrong_vision_version_or_hash(self):
        source = self.vision_module()
        with ZipFile(self.module) as audio, ZipFile(source) as vision, self.assertRaisesRegex(ValueError, 'version'):
            compose(audio, self.root / 'bad.zip', '1.0', vision=vision, visual='1.0.1')
        with self.assertRaisesRegex(ValueError, 'Vision archive'):
            verify(source, {'bytes': source.stat().st_size, 'sha256': '0' * 64}, 'Vision')

    def test_vision_cannot_overwrite_other_files(self):
        for name in ('../Roccia Audio/test', 'AGENTS.MD', 'link', 'hidden\\file'):
            with self.subTest(name=name):
                source = self.vision_module()
                with ZipFile(source, 'a') as archive:
                    item = ZipInfo('Roccia Vision/' + name)
                    if name == 'link':
                        item.external_attr = 0o120777 << 16
                    archive.writestr(item, b'unexpected')
                with ZipFile(self.module) as audio, ZipFile(source) as vision, self.assertRaises(ValueError):
                    compose(audio, self.root / 'bad.zip', '1.0', vision=vision, visual='1.0.0')

    def test_identity(self):
        output = self.root / 'starter.zip'
        with ZipFile(self.module) as source:
            compose(source, output, '1.0')
            with ZipFile(output) as package:
                self.assertEqual(len(package.namelist()), len(source.namelist()) + 6)
                slot = BASE + 'Roccia Vision/'
                self.assertEqual([n for n in package.namelist() if n.startswith(slot)], [slot])
                self.assertTrue(package.getinfo(slot).is_dir())
                self.assertEqual(package.getinfo(slot).external_attr >> 16, 0o40755)
                self.assertEqual(package.read(slot), b'')
                package.extractall(self.root / 'extracted')
                self.assertEqual(list((self.root / 'extracted' / slot).iterdir()), [])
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

    def test_cover_and_downloads_are_site_only(self):
        catalog = (ROOT / 'catalog.json').read_bytes()
        version = json.loads(catalog)['modules']['audio']['version']
        with ZipFile(self.module, 'a') as archive:
            archive.writestr(WEB + 'index.html', f'<head><meta name="roccia-version" content="{version}">')
            for name in ('NOTICE', 'LICENSE'):
                archive.writestr(AUDIO + 'motore/' + name, b'')
        with ZipFile(self.module) as source:
            # The private review tree contains no portal assets. Simulate the site inputs.
            simulated = self.root / 'fixture'
            (simulated / 'site').mkdir(parents=True)
            releases = json.loads(catalog)['modules']
            links = ''.join(f'<a href="{entry["url"]}"></a>' for entry in releases.values())
            (simulated / 'site/modules.html').write_text(links)
            (simulated / 'site/roccia-mcp.jpg').write_bytes(b'\xff\xd8fixture')
            with patch('scripts.build.ROOT', simulated):
                site(source, self.root, catalog)
            compose(source, self.root / 'out.zip', '1.0')
        self.assertEqual((self.root / 'catalog.json').read_bytes(), catalog)
        cover = (self.root / 'roccia-mcp.jpg').read_bytes()
        self.assertTrue(cover.startswith(b'\xff\xd8'))
        self.assertEqual(cover, (simulated / 'site/roccia-mcp.jpg').read_bytes())
        with ZipFile(self.root / 'out.zip') as archive:
            self.assertNotIn(BASE + 'roccia-mcp.jpg', archive.namelist())
            self.assertNotIn(BASE + 'catalog.json', archive.namelist())

    def test_no_audio_path_can_fill_vision(self):
        with ZipFile(self.module, 'a') as archive:
            archive.writestr(AUDIO + '../Roccia Vision/hidden', b'x')
        with ZipFile(self.module) as source, self.assertRaises(ValueError):
            compose(source, self.root / 'out.zip', '1.0')

    def test_vision_distributed_separately(self):
        with ZipFile(self.module, 'a') as archive:
            archive.writestr('Roccia Vision/private', b'')
        with ZipFile(self.module) as source, self.assertRaises(ValueError):
            compose(source, self.root / 'out.zip', '1.0')

    def test_vision_release_links(self):
        private = {'root': 'Roccia Vision', 'access': 'private', 'interface': 'mcp'}
        repo = 'https://github.com/TheRealGalli/RocciaVision'
        url = repo + '/releases/download/v1.2.3/RocciaVision.zip'
        page = f'<a href="{url}">Vision</a>'
        public = {**private, 'access': 'public', 'repository': repo, 'version': '1.2.3',
                  'url': url, 'sha256': '0' * 64, 'commit': '1' * 40, 'bytes': 42}
        check_vision(private, '')
        check_vision(public, page)
        for entry, html in ((private, page), ({**private, 'url': url}, ''), (public, ''),
                            ({**public, 'sha256': ''}, page), ({**public, 'version': '1.2.4'}, page)):
            with self.subTest(entry=entry, html=html), self.assertRaises(ValueError):
                check_vision(entry, html)

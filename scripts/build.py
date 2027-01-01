"""Build the portal in a fresh staging directory, using only the pinned public Audio release."""
from hashlib import sha256
import argparse
import json
from pathlib import Path
import re
from tempfile import TemporaryDirectory
from zipfile import ZIP_DEFLATED, ZipFile, ZipInfo

ROOT = Path(__file__).resolve().parents[1]
BASE, AUDIO = 'Roccia MCP/', 'Roccia Audio/'
VISION = 'Roccia Vision/'
WEB = AUDIO + 'motore/src/roccia_music/studio/web/'
ENTRIES = ('AGENTS.md', 'CLAUDE.md', 'LEGGIMI.md', 'Roccia MCP.html')
POLICY = """<head>
<meta name="description" content="Roccia MCP · Crea beat con Roccia Audio e video e modelli 3D con Roccia Vision. Due moduli gratuiti per la tua AI, in locale sul tuo computer.">
<meta property="og:type" content="website">
<meta property="og:title" content="Roccia MCP · Audio + Vision">
<meta property="og:description" content="Make beats with Roccia Audio and create videos and 3D models with Roccia Vision. Two free modules that run locally on your computer.">
<meta property="og:image" content="https://rocciamcp.com/roccia-mcp.jpg">
<meta name="twitter:card" content="summary_large_image">
<meta name="twitter:image" content="https://rocciamcp.com/roccia-mcp.jpg">
<meta property="og:url" content="https://rocciamcp.com/">
<meta name="roccia-portal" content="local-folder">
<meta http-equiv="Content-Security-Policy" content="default-src 'self'; style-src 'self' 'unsafe-inline';
 img-src 'self' data: blob:; media-src 'self' data: blob:; worker-src 'self' blob:;
 connect-src 'self'; base-uri 'none'; form-action 'none'">"""


def verify(archive, lock):
    digest = sha256()
    size = 0
    with archive.open('rb') as stream:
        for chunk in iter(lambda: stream.read(1024 * 1024), b''):
            digest.update(chunk)
            size += len(chunk)
    if size != lock['bytes'] or digest.hexdigest() != lock['sha256']:
        raise ValueError('Audio archive differs from catalog.json')


def metadata(version):
    doc = {'schema': 'roccia.workspace/1', 'modules': {'audio': {'root': AUDIO[:-1], 'version': version}}}
    return (json.dumps(doc, indent=2) + '\n').encode()


def check_vision(entry, page=None):
    """Vision has a separate distribution. Never read or bundle a local copy."""
    if entry.get('root') != 'Roccia Vision' or entry.get('interface') != 'mcp':
        raise ValueError('Unexpected Vision module')
    if entry.get('access') == 'private':
        if set(entry) != {'root', 'interface', 'access'} or 'RocciaVision.zip' in (page or ''):
            raise ValueError('Private Vision must not advertise a download')
        return
    version = entry.get('version', '')
    repo = 'https://github.com/TheRealGalli/RocciaVision'
    if (entry.get('access') != 'public' or entry.get('repository') != repo
            or not isinstance(version, str) or not re.fullmatch(r'\d+\.\d+\.\d+', version)
            or not isinstance(entry.get('commit'), str) or not re.fullmatch('[a-f0-9]{40}', entry.get('commit', ''))
            or not isinstance(entry.get('sha256'), str) or not re.fullmatch('[a-f0-9]{64}', entry.get('sha256', ''))
            or type(entry.get('bytes')) is not int or entry['bytes'] <= 0):
        raise ValueError('Missing or invalid public Vision release metadata')
    url = f'{repo}/releases/download/v{version}/RocciaVision.zip'
    if entry.get('url') != url or (page is not None and f'href="{url}"' not in page):
        raise ValueError('Stale Vision download on the modules page or in the catalog')


def compose(audio, output, version):
    files = {f: (ROOT / 'workspace' / f).read_bytes() for f in ENTRIES}
    files['roccia.json'] = metadata(version)
    names = audio.namelist()
    if len(set(names)) != len(names) or any(not f.startswith(AUDIO) for f in names):
        raise ValueError('Expected exactly one Audio module')
    if any('\\' in name or ':' in name or any(
            not part or part.endswith(('.', ' ')) for part in name.removesuffix('/').split('/')
    ) for name in names):
        raise ValueError('Invalid Audio path')
    project = audio.read(AUDIO + 'motore/pyproject.toml').decode()
    if f'version = "{version}"' not in project.splitlines():
        raise ValueError('Wrong Audio version')
    for f in (*ENTRIES, '.studio/locale', 'motore/src/roccia_music/server.py', 'motore/libreria.json'):
        audio.getinfo(AUDIO + f)
    with ZipFile(output, 'x') as out:
        for name, data in files.items():
            entry = ZipInfo(BASE + name)
            entry.external_attr = 0o100644 << 16
            out.writestr(entry, data, compress_type=ZIP_DEFLATED)
        # A ZIP directory needs both searchable Unix permissions and the DOS directory bit.
        slot = ZipInfo(BASE + VISION)
        slot.create_system = 3
        slot.external_attr = (0o40755 << 16) | 0x10
        out.writestr(slot, b'')
        for item in audio.infolist():
            entry = ZipInfo(BASE + item.filename)
            if item.is_dir() and (item.external_attr >> 16) & 0o700 != 0o700:
                raise ValueError('Inaccessible module folder ' + item.filename)
            entry.create_system = item.create_system
            entry.external_attr = item.external_attr
            out.writestr(entry, audio.read(item), compress_type=item.compress_type)
    with ZipFile(output) as out:
        if len(out.namelist()) != len(files) + len(names) + 1 or output.stat().st_size >= 100 * 1024**2:
            raise ValueError('Unexpected package size')
        vision = [item for item in out.infolist() if item.filename.startswith(BASE + VISION)]
        if len(vision) != 1 or not vision[0].is_dir() or vision[0].file_size:
            raise ValueError('Expected an empty Vision directory')
        for f, data in files.items():
            if out.read(BASE + f) != data:
                raise ValueError('Changed workspace file ' + f)
        for f in names:
            if out.read(BASE + f) != audio.read(f):
                raise ValueError('Changed module file ' + f)


def studio(dest):
    """Apply the workspace layer only to the hosted site, never to the Audio ZIP."""
    base = ROOT / 'site/studio'
    modules = dest / 'js'
    if not base.exists() and not modules.exists():  # Minimal packaging fixture.
        return
    for name in ('demo-picker', 'demo-media', 'demo-engine', 'review-cloud', 'review-rvp', 'review-scan', 'review-lab',
                 'planet-story', 'review-home', 'review', 'review-note', 'regia', 'live-review', 'previews', 'vision-bin', 'archive-store', 'archive-view'):
        (modules / (name + '.js')).write_bytes((base / (name + '.js')).read_bytes())
    css = dest / 'review.css'
    css.write_bytes(css.read_bytes() + b'\n' + (base / 'archive.css').read_bytes()
                    + b'\n' + (base / 'planet-story.css').read_bytes()
                    + b'\n' + (base / 'gallery.css').read_bytes()
                    + b'\n' + (base / 'demo-picker.css').read_bytes()
                    + b'\n' + (base / 'demo-engine.css').read_bytes())

    def hook(name, old, new):
        path = modules / (name + '.js')
        source = path.read_text(encoding='utf-8')
        if source.count(old) != 1:
            raise ValueError(f'Check Studio integration in {name}')
        path.write_text(source.replace(old, new), encoding='utf-8')

    hook('folder', 'review.bar(list,voiceButton()) : voiceButton()', "review.bar(list) : ''")
    hook('folder', "connected&&!canReturn&&screen==='brani'?voiceButton():''", "''")
    hook('folder', 'unified?[...music,...visual.projects]:music',
         'unified?[...music,...visual.projects].sort((a,b)=>(b.visual?.updated/1000||b.modificato||0)-(a.visual?.updated/1000||a.modificato||0)):music')
    hook('intro', 'Riprendi un brano o segui la tua AI mentre lavora.', 'Riprendi un progetto o segui la tua AI mentre lavora.')
    hook('intro', 'Resume a track or watch your AI work live.', 'Resume a project or watch your AI work live.')
    # Both versions come from the pinned Audio package. Keep the listening demo intact.
    for module in ('portal', 'showcase'):
        hook(module, 'DAL BEAT AL MASTER', 'AUDIO + VISION')
        hook(module, 'FROM BEAT TO MASTER', 'AUDIO + VISION')
    # Audio 0.15.4 includes the previous byline in both landing pages.
    for module in ('intro', 'showcase'):
        hook(module, 'Il nuovo King del Rap presenta', 'Il nuovo King presenta')
        hook(module, 'The new King of Rap presents', 'The new King presents')
    hook('intro', 'L’AI compone in codice sul tuo computer. Segui le note in diretta, cambia gli strumenti e registra la voce.',
         'Crea beat con Roccia Audio, video e modelli 3D con Roccia Vision. Due moduli gratuiti. La tua AI scrive il codice, il tuo computer lo esegue in locale.')
    hook('intro', 'AI writes music in code on your computer. Watch the notes appear live, swap instruments and record your vocals.',
         'Make beats with Roccia Audio and create videos and 3D models with Roccia Vision. Both modules are free. Your AI writes the code and your computer runs it locally.')
    hook('showcase', 'Un beat, quattro costellazioni.', 'Roccia Audio + Roccia Vision.')
    hook('showcase', 'One beat, four constellations.', 'Roccia Audio + Roccia Vision.')
    hook('showcase', 'Con Roccia MCP componi insieme alla tua AI. Scorri per passare dalla techno al metal senza perdere il tempo. Tocca il pianeta per mettere in pausa.',
         'Crea beat, video e modelli 3D con la tua AI. I due moduli gratuiti di Roccia MCP eseguono il codice in locale sul tuo computer.')
    hook('showcase', 'Make music with your AI in Roccia MCP. Scroll from techno to metal without missing a beat. Tap the planet to pause.',
         'Create beats, videos and 3D models with your AI. Both Roccia MCP modules are free and run code locally on your computer.')
    # The pinned release bundles its React player. Match each boundary once,
    # failing closed on an upstream rebuild. Share its index, clock and React.
    def block(name, start, stop, replacement):
        source = (modules / (name + '.js')).read_text(encoding='utf-8')
        if source.count(start) != 1 or source.count(stop) != 1:
            raise ValueError(f'Check Studio block in {name}: {start}')
        hook(name, source[source.index(start):source.index(stop, source.index(start))], replacement)

    for name in ('showcase', 'portal'):
        path = modules / (name + '.js')
        imports = 'overview, planetStory, storyScroll, finale, repositoryURL' if name == 'showcase' else 'overview'
        path.write_text("import {" + imports + "} from './planet-story.js';\n" + path.read_text())
        block(name, '    <p><b>01 ', '    <button class="pieno">', '    ${overview}\n')
    hook('portal', "  if(copySetup) panel.querySelector('.king-install').onclick=()=>{panel.close();copySetup();};", '')
    hook('showcase', 'a&&(e.querySelector(".king-install").onclick=()=>{e.close(),a()}),', '')
    hook('showcase', 'ca=N/sl,f.current=Math.min(1,Math.max(0,ca));',
         'ca=N/sl,f.current=Math.min(1,Math.max(0,ca));if(!l)storyScroll(ht,f.current);')
    stage = 'className:"sc-stage",ref:m,"data-state":a,"data-index":n},'
    hook('showcase', stage, stage + 'l?null:planetStory(A.default,n),')
    block('showcase', 'A.default.createElement("div",{className:"sc-cover"},A.default.createElement("h2"',
          'A.default.createElement("div",{className:"sc-line sc-rule"},A.default.createElement("span",null,"Open source")',
          'finale(A.default),')
    hook('showcase', 'href:Qh}', 'href:repositoryURL}')
    hook('showcase', 'Vai all\\u2019installazione', 'Vai a GitHub')
    hook('showcase', 'Go to setup', 'Go to GitHub')

    # A single public entry point. Keep the existing workspace picker.
    hook('folder', "import { canCreate, downloadFolder } from './download.js';", '')
    block('folder', 'const download=', 'const repository=',
          """const download=`<a class="king-mcp" href="${github}" target="_blank" rel="noopener noreferrer">${t('Apri su GitHub ↗','Open on GitHub ↗')}</a>`;
""")
    block('folder', '    const help=`${connected?', '    <div class="king-next">', '    const help=`')
    block('folder', '      ${canCreate() && !connected', '      <span role="alert" class="arancio">', '')
    block('folder', "      case 'scarica': {", "      case 'close':", '')
    hook('portal', 'https://github.com/TheRealGalli/roccia-mcp/tree/main', 'https://github.com/TheRealGalli/roccia-mcp')
    hook('review-diff', 'function plain(value, length, basename = false)', 'export function plain(value, length, basename = false)')
    hook('folder', "import('./demo-host.js')", "import('./demo-picker.js')")
    hook('folder', "count.textContent=terms.length||review.filtered() ? total+'/'+list.length : String(list.length).padStart(2,'0');",
         "count.textContent=review.count(total,list.length,terms.length);")
    hook('folder', 'note.hidden=!terms.length && (total>0||!list.length);',
         'note.hidden=(!total&&review.loading())||(!terms.length&&(total>0||!list.length));')
    hook('review-index', 'const kind = fileKind(name, parts[0])',
         "const kind = path === 'studio-lab.json' ? 'lab' : fileKind(name, parts[0])")
    reader = modules / 'review-index.js'
    original, sep, body = reader.read_text(encoding='utf-8').partition('export async function scan(vision, { only } = {}) {')
    if not sep or 'export ' in body or 'return rows.sort(' not in body:
        raise ValueError('Check Vision scanner')
    reader.write_text(original + """import {scanProjects} from './review-scan.js'
export function scan(vision, options) {
  return scanProjects(vision, options, { readProject, entries, child, permission, temporary, compare, PROJECT, LIMITS })
}
""", encoding='utf-8')
    hook('review-index', "import { projectLinks }", "import {liveReview} from './live-review.js'\nimport { projectLinks }")
    hook('review-index', 'return { id, links, title: title || id, kind, updated: files[0]?.modified ?? 0, files, directory }',
         'return liveReview({ id, links, title: title || id, kind, updated: files[0]?.modified ?? 0, files, directory }, budget)')
    hook('review-index', "'models', 'images', 'revisions'", "'models', 'images', 'revisions', 'film', 'cinema', 'Solidi', 'studio'")
    hook('app', "(variant?'V'+variant.id:(S.state.version || '').toUpperCase())",
         "(variant?'V'+variant.id+' · '+S.state.version+'.json':(S.state.version || '').toUpperCase())")
    hook('app', 'async function afterFolder() {', """async function afterFolder() {
  const {attach}=await import('./archive-store.js');
  const backend=api(), workspace=backend?.reviewDirectory;
  if(!workspace||backend.demo)attach(null);
  else {
    const {roots}=await import('./review-roots.js');
    const nested=await roots(workspace).catch(()=>null);
    const paired=nested?.vision?null:await backend.pairedVision?.(workspace).catch(()=>null);
    if(api()===backend&&backend.reviewDirectory===workspace)attach(workspace,paired);
  }""")
    hook('privacy', '<p><b>La tua musica</b>',
         '<p><b>Cestino Vision</b>I file che selezioni e confermi vengono spostati in .studio/cestino-vision nella cartella Vision. Occupano spazio fino alla rimozione dal disco.</p><p><b>Archivio automatico</b>Con la cartella aperta Studio conserva revisioni locali dei dati di progetto, inclusi testo e codice, in .studio/archivio-live. Rimangono dopo la rimozione del progetto. Per rimuoverle chiudi Studio e gestisci questa cartella sul computer.</p><p><b>La tua musica</b>')
    hook('privacy', '<p><b>Your music</b>',
         '<p><b>Vision trash</b>Files you select and confirm move to .studio/cestino-vision in your Vision folder. They use space until removed from disk.</p><p><b>Automatic archive</b>While the workspace is open Studio keeps local project data revisions, including text and code, under .studio/archivio-live. They survive project removal. To remove copies, close Studio and manage that folder on your computer.</p><p><b>Your music</b>')

    # Keep one module identity per release, including imports from the demo frame.
    # A query on the HTML alone does not invalidate cached ES module dependencies.
    names = {'entry', 'app', 'demo-host', 'demo-picker', 'demo-media', 'demo-engine', 'folder', 'privacy', 'portal', 'intro', 'showcase', 'planet-story',
             'archive-store', 'archive-view', 'vision-bin', 'live-review', 'previews', 'regia'}
    names.update(path.stem for path in modules.glob('review*.js'))
    digest = sha256(css.read_bytes())
    for name in sorted(names):
        digest.update((modules / (name + '.js')).read_bytes())
    version = '?v=' + digest.hexdigest()[:14]
    imports = re.compile(r"""(['"])(\./([a-z0-9-]+)\.js)\1""")

    def mark(match):
        if match[3] not in names:
            return match[0]
        return match[1] + match[2] + version + match[1]

    for path in modules.glob('*.js'):
        source = path.read_text(encoding='utf-8')
        changed = imports.sub(mark, source)
        if changed != source:
            path.write_text(changed, encoding='utf-8')
    index = dest / 'index.html'
    html = index.read_text(encoding='utf-8')
    for asset in ('js/entry.js', 'review.css'):
        if html.count('"' + asset + '"') != 1:
            raise ValueError('Check Studio asset ' + asset)
        html = html.replace('"' + asset + '"', '"' + asset + version + '"')
    index.write_text(html, encoding='utf-8')


def site(audio, dest, catalog):
    releases = json.loads(catalog)['modules']
    lock = releases['audio']
    page = audio.read(WEB + 'index.html').decode()
    if '<head>' not in page or f'name="roccia-version" content="{lock["version"]}"' not in page:
        raise ValueError('Studio page version mismatch')
    (dest / 'index.html').write_text(page.replace('<head>', POLICY, 1), encoding='utf-8')
    for f in audio.namelist():
        if not f.startswith(WEB):
            continue
        name = f[len(WEB):]
        if re.fullmatch(r'roccia\.png|fonts/OFL\.md|fonts/[\w.-]+\.woff2|[\w.-]+\.css|js/[\w.-]+\.js|demo/supercastle-[1-4]\.mp3', name):
            (dest / name).parent.mkdir(exist_ok=True)
            (dest / name).write_bytes(audio.read(f))
    studio(dest)
    for f in ('NOTICE', 'LICENSE'):
        (dest / (f + '.txt')).write_bytes(audio.read(AUDIO + 'motore/' + f))
    modules = (ROOT / 'site/modules.html').read_text(encoding='utf-8')
    if lock['url'] not in modules:
        raise ValueError('Stale Audio download on the modules page')
    check_vision(releases['vision'], modules)
    (dest / 'modules.html').write_text(modules, encoding='utf-8')
    (dest / 'roccia-mcp.jpg').write_bytes((ROOT / 'site/roccia-mcp.jpg').read_bytes())
    (dest / '.nojekyll').touch()
    (dest / 'CNAME').write_bytes(b'rocciamcp.com')
    (dest / 'catalog.json').write_bytes(catalog)


def build(archive, destination, *, starter_only=False):
    catalog = (ROOT / 'catalog.json').read_bytes()
    lock = json.loads(catalog)['modules']['audio']
    verify(archive, lock)
    if destination.exists():
        raise FileExistsError('Use a new staging directory')
    destination.parent.mkdir(exist_ok=True, parents=True)
    with TemporaryDirectory(dir=destination.parent) as tmp, ZipFile(archive) as audio:
        folder = Path(tmp) / 'site'
        folder.mkdir()
        if not starter_only:
            site(audio, folder, catalog)
        package = folder / 'Roccia MCP.zip'
        compose(audio, package, lock['version'])
        digest = sha256(package.read_bytes()).hexdigest()
        (folder / 'SHA256SUMS.txt').write_text(f'{digest}  Roccia MCP.zip\n', encoding='ascii')
        folder.rename(destination)
        print(digest, destination / package.name)


if __name__ == '__main__':
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('archive', type=Path)
    parser.add_argument('destination', type=Path)
    parser.add_argument('--starter-only', action='store_true', help='Build only the workspace ZIP and checksum.')
    args = parser.parse_args()
    build(args.archive, args.destination, starter_only=args.starter_only)

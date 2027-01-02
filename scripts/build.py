"""Build the portal in a fresh staging directory, using the pinned public module releases."""
from contextlib import ExitStack
from hashlib import sha256
import stat
import unicodedata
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


def verify(archive, lock, module="Audio"):
    digest = sha256()
    size = 0
    with archive.open('rb') as stream:
        for chunk in iter(lambda: stream.read(1024 * 1024), b''):
            digest.update(chunk)
            size += len(chunk)
    if size != lock['bytes'] or digest.hexdigest() != lock['sha256']:
        raise ValueError(f'{module} archive differs from catalog.json')


def metadata(version, visual=None):
    doc = {'schema': 'roccia.workspace/1', 'modules': {'audio': {'root': AUDIO[:-1], 'version': version}}}
    if visual:
        doc['modules']['vision'] = {'root': VISION[:-1], 'version': visual}
    return (json.dumps(doc, indent=2) + '\n').encode()


def check_vision(entry, page=None):
    """Accept only the published upstream release named in the catalog."""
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


def vision_entries(package, version):
    """Validate the official ZIP without extracting or executing it."""
    seen = set()
    for item in package.infolist():
        name = item.orig_filename
        kind = stat.S_IFMT(item.external_attr >> 16)
        key = unicodedata.normalize("NFC", name.removesuffix("/")).casefold()
        if (not name.startswith(VISION) or name != item.filename or key in seen
                or "\\" in name or ":" in name or any(
                    not p or p.endswith((".", " ")) for p in key.split("/"))
                or kind not in (0, stat.S_IFDIR if item.is_dir() else stat.S_IFREG)
                or item.is_dir() and item.file_size):
            raise ValueError("Invalid Vision entry " + name)
        seen.add(key)
    for name in ("AGENTS.md", "mcp/server.js", "engine/project.js", "guides/start.md", "package-lock.json"):
        package.getinfo(VISION + name)
    pkg = json.loads(package.read(VISION + 'package.json'))
    if pkg.get('name') != 'roccia-visions' or pkg.get('version') != version:
        raise ValueError("Wrong Vision version")
    return [item for item in package.infolist() if item.filename != VISION]


def compose(audio, output, version, *, vision=None, visual=None):
    if (vision is None) != (visual is None):
        raise ValueError("Vision requires a paired archive and version")
    extra = vision_entries(vision, visual) if vision is not None else []
    files = {f: (ROOT / 'workspace' / f).read_bytes() for f in ENTRIES}
    files['roccia.json'] = metadata(version, visual)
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
        for item in extra:
            entry = ZipInfo(BASE + item.filename)
            entry.create_system = 3
            executable = bool(item.external_attr >> 16 & 0o111)
            entry.external_attr = ((0o40755 << 16) | 0x10 if item.is_dir()
                                   else (0o100755 if executable else 0o100644) << 16)
            out.writestr(entry, vision.read(item), compress_type=item.compress_type)
        for item in audio.infolist():
            entry = ZipInfo(BASE + item.filename)
            if item.is_dir() and (item.external_attr >> 16) & 0o700 != 0o700:
                raise ValueError('Inaccessible module folder ' + item.filename)
            entry.create_system = item.create_system
            entry.external_attr = item.external_attr
            out.writestr(entry, audio.read(item), compress_type=item.compress_type)
    with ZipFile(output) as out:
        if len(out.namelist()) != len(files) + len(names) + len(extra) + 1 or output.stat().st_size >= 100 * 1024**2:
            raise ValueError('Unexpected package size')
        if not out.getinfo(BASE + VISION).is_dir():
            raise ValueError('Missing Vision folder')
        for item in extra:
            if out.read(BASE + item.filename) != vision.read(item):
                raise ValueError('Changed Vision file ' + item.filename)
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
    for name in ('demo-picker', 'demo-guide', 'demo-media', 'review-cloud-quality', 'review-cloud', 'review-rvp', 'review-scan', 'review-titles',
                 'planet-story', 'review-home', 'review', 'review-note', 'regia', 'live-review', 'previews', 'vision-grid', 'vision-bin', 'archive-store', 'archive-view'):
        (modules / (name + '.js')).write_bytes((base / (name + '.js')).read_bytes())
    # Only reviewed RE01 derivatives are distributed by the portal.
    samples = {
        're01-06.mp4': '7a75507fd046ed3ffad8321e0273aefc746b95a8f9102a227eaf4b637bd52a47',
        're01-11.jpg': '09c46d07e51044d49825ea1b3f27d0772edd39e38f89058b2b2d628c8b78fbef',
        're01-12.jpg': 'c479d2a2a48e88ecfe6ee45419ce0b2eaaf33a087a529768bf6f089779059d5b',
        're01-13.jpg': 'cd147d61fbeddbab7b23250b9130f3028de2d6f4900b26872f78fa8572bbfd78',
        're01-setting.webp': '5c9c6653a7db13ef3163e1091eb784724ec732f000bd0a67ec62a47962b35cc8',
        're01.jpg': '6a04ffc0ca816dfcb75152fd5f91c3b5d78e74053cc9f92b17f6eb0883ca5506',
        're01.mp4': 'ed278cf09b792fffa21ed2bff66ad2dac8b6b281150bda621f5c397326dfe67e',
        're01.rvp': '8b27dd8cacd8c12bc9a971add0f4a985acdd3ea3e59a03872544d3e4b85c2d93',
    }
    for name, checksum in samples.items():
        data = (ROOT / 'site/demo' / name).read_bytes()
        if sha256(data).hexdigest() != checksum:
            raise ValueError('Check presentation sample ' + name)
        (dest / 'demo').mkdir(exist_ok=True)
        (dest / 'demo' / name).write_bytes(data)
    css = dest / 'review.css'
    css.write_bytes(css.read_bytes() + b'\n' + (base / 'archive.css').read_bytes()
                    + b'\n' + (base / 'planet-story.css').read_bytes()
                    + b'\n' + (base / 'gallery.css').read_bytes()
                    + b'\n' + (base / 'demo-picker.css').read_bytes())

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
    # Keep the demo isolated from the real session across resize, exit and reload.
    hook('entry', "if (document.querySelector('.studio-demo-host')) return;",
         "if (document.querySelector('.studio-demo-host,.rc-picker')) return;")
    hook('entry', "if (mobile!==showPreview()) return;",
         "if (mobile!==showPreview() || document.querySelector('.rc-picker')) return;")
    hook('entry', "if (!local && !device && !preview) size.addEventListener('change',change);",
         """const launch=document.querySelector('.rc-start');
  async function update(){
    try {
      await change();
      if (!presenting) await (await session)?.ready;
      launch?.remove();
    } catch (error) {
      console.error('Roccia MCP',error);
      if(!launch)return;
      launch.classList.add('rc-failed');
      launch.querySelector('strong').textContent=t('Apertura non riuscita','Could not open Studio');
      document.body.append(launch);
    }
  }
  if (!local && !device && !preview) size.addEventListener('change',update);""")
    hook('entry', "window.addEventListener('studio-demo-closed',change);\n  change();",
         "window.addEventListener('studio-demo-closed',update);\n  update();")
    block('app', 'if (HAS_DOM && !globalThis.__ROCCIA_NO_BOOT__)', 'export default { boot, actions, shutdown }',
          'export const ready = HAS_DOM && !globalThis.__ROCCIA_NO_BOOT__ ? boot() : null;\n\n')
    block('app', '  let a;\n  try {\n    a = temporaryApi || await connect();', '  S.services.api = a;',
          '  const a = temporaryApi || await connect();\n')
    hook('app', "    console.error('[app] schermata cartella', err);", "    throw err;")
    hook('demo-host', '    cancel.onclick=()=>finish();', '    host.onclose=cancel.onclick=()=>finish();')
    # Refresh the project rows without replaying the entrance on each watcher event.
    hook('folder', 'import {reviewHome}', 'import {reviewHome,projectList}')
    block('folder', '    el.innerHTML = `${siteHeader}<div class="king${tour?', '        if(p.visual) return review.row',
          '    const rows=list.map((p) => {\n')
    hook('folder', """      }).join('')}</div>
      ${archived.length?`<details""", """      });
    const archive=archived.length?`<details""")
    hook('folder', 'let manual=false;', 'let manual=false, projectView;')
    hook('folder', 'stopArt=()=>{clearInterval(timer);stop();};',
         'stopArt=()=>{clearInterval(timer);stop();projectView=null;};')
    block('folder', "      </details>`:''}\n    </div>", '    el.scrollTop=scroll;\n  }', """      </details>`:'';
    projectView=projectList(el,projectView,{
      variant:tour?'tour':unified?'workspace':'audio',
      shell:()=>`${siteHeader}<div class="king${tour?' king-tour':' king-recent'}">${intro(cta,heading,'',{tour,recent,unified})}
        <div class="av-lista"></div></div>`,
      actions:cta,heading,filters:unified?review.bar(list):'',archive,
      rows,keys:list.map(p=>p.p),bind:bindProjectRows,mount:mountArt
    });
    if(unified) review.bind(list);
    if(searchable) bindSearch(list,selection);
""")
    hook('folder', '    stopArt?.();\n    el.scrollTop=0;', "    if(name!=='brani'||screen!=='brani')stopArt?.();\n    el.scrollTop=0;")
    hook('intro', 'ms-last<42 || document.hidden', "ms-last<42 || document.hidden || document.querySelector('dialog[open]')")
    hook('folder', 'if (manual || document.hidden', 'if (manual || openingTour || document.hidden')
    hook('folder', "if (actions.refreshStatus) await actions.refreshStatus();",
         "if (!openingTour && actions.refreshStatus) await actions.refreshStatus();")
    hook('folder', "active:()=>screen==='brani'&&!el.hidden", "active:()=>screen==='brani'&&!el.hidden&&!openingTour")
    hook('folder', "      const linked=review.related(path);", '')
    block('folder', '        ${linked.length?', '        <div class="av-lista">\n          ${project.live', '')
    hook('folder', "for(const b of el.querySelectorAll('[data-visual-link]'))b.onclick=()=>review.open(linked[Number(b.dataset.visualLink)].key);",
         "review.bindRelated(el.querySelector('.av-nome-progetto'),path);")
    hook('folder', "Prova un altro titolo o genere.','No matches. Try another title or genre.",
         "Prova un altro titolo, tipo o file.','No matches. Try another title, type or file.")
    hook('folder', '        openingTour=true;', '        const attempt=openingTour=new AbortController();')
    hook('folder', """        const token=request;
        try {
          const { openDemo }=await import('./demo-picker.js');
          if (token===request && !el.hidden && !el.inert) {""",
         """        const token=request;
        const loading=attempt;
        const clear=()=>{loading.abort();b.removeAttribute('aria-busy')};
        window.addEventListener('keydown',e=>{if(e.key==='Escape'){clear();openingTour=false;review.resume()}},{capture:true,signal:loading.signal});
        try {
          const { openDemo }=await import('./demo-picker.js');
          if (!loading.signal.aborted && token===request && !el.hidden && !el.inert && !document.querySelector('dialog[open]')) {
            clear();""")
    hook('folder', """          b.removeAttribute('aria-busy');
          openingTour=false;""", """          if(openingTour===attempt){clear();openingTour=false;review.resume()}""")
    hook('folder', "          actions.toast(t('Demo non disponibile. '", "          if(openingTour===attempt)actions.toast(t('Demo non disponibile. '")
    hook('folder', "count.textContent=terms.length||review.filtered() ? total+'/'+list.length : String(list.length).padStart(2,'0');",
         "count.textContent=review.count(total,list.length,terms.length);")
    hook('folder', 'note.hidden=!terms.length && (total>0||!list.length);',
         'note.hidden=(!total&&review.loading())||(!terms.length&&(total>0||!list.length));')
    # Keep numerical reports in the source tree for the separate archive scan.
    hook('review-index', 'const kind = fileKind(name, parts[0])',
         "if (path === 'studio-lab.json') continue\n        const kind = fileKind(name, parts[0])")
    hook('review-index', 'async function walk(dir, parts) {', 'async function walk(dir, parts, mediaOnly = false) {')
    hook('review-index', 'if (visited.has(path)) continue',
         'if (visited.has(path) || !reviewEntry(handle, parts, name)) continue')
    hook('review-index', 'if (descend(parts, name)) await walk(handle, [...parts, name])',
         'await walk(handle, [...parts, name], mediaOnly || !descend(parts, name))')
    hook('review-index', 'const kind = fileKind(name, parts[0])',
         '''const kind = path === 'studio-archive.json' ? 'other' : mediaOnly ? mediaKind(name, fileKind)
          : fileKind(name, parts[0]) || (parts[0] === 'versions' && mediaKind(name, fileKind))''')
    hook('review-index', 'if (!parts.length && /', "if (!parts.length && name !== 'studio-archive.json' && /")
    reader = modules / 'review-index.js'
    original, sep, body = reader.read_text(encoding='utf-8').partition('export async function scan(vision, { only } = {}) {')
    if not sep or 'export ' in body or 'return rows.sort(' not in body:
        raise ValueError('Check Vision scanner')
    reader.write_text(original + """import {scanProjects, reviewEntry, mediaKind} from './review-scan.js'
import {applyTitles} from './review-titles.js'
export function scan(vision, options) {
  return scanProjects(vision, options, { readProject, entries, child, permission, temporary, compare, PROJECT, LIMITS })
}
""", encoding='utf-8')
    hook('review-index', "import { projectLinks }", "import {liveReview} from './live-review.js'\nimport { projectLinks }")
    hook('review-index', 'return { id, links, title: title || id, kind, updated: files[0]?.modified ?? 0, files, directory }',
         'return applyTitles(await liveReview({ id, links, title: title || id, kind, updated: files[0]?.modified ?? 0, files, directory }))')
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
         '<p><b>Cestino Vision</b>I file che selezioni e confermi vengono spostati in .studio/cestino-vision nella cartella Vision. Occupano spazio fino alla rimozione dal disco.</p><p><b>Archivio automatico</b>Con la cartella aperta Studio conserva revisioni locali dei dati di progetto, inclusi testo e codice, e i percorsi dei media in .studio/archivio-live. Rimangono dopo la rimozione del progetto. Per rimuoverle chiudi Studio e gestisci questa cartella sul computer.</p><p><b>La tua musica</b>')
    hook('privacy', '<p><b>Your music</b>',
         '<p><b>Vision trash</b>Files you select and confirm move to .studio/cestino-vision in your Vision folder. They use space until removed from disk.</p><p><b>Automatic archive</b>While the workspace is open Studio keeps local project data revisions, including text, code and media paths, under .studio/archivio-live. They survive project removal. To remove copies, close Studio and manage that folder on your computer.</p><p><b>Your music</b>')

    # Keep one module identity per release, including imports from the demo frame.
    # A query on the HTML alone does not invalidate cached ES module dependencies.
    names = {'entry', 'app', 'demo-host', 'demo-picker', 'demo-guide', 'demo-media', 'folder', 'privacy', 'portal', 'intro', 'showcase', 'planet-story',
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
    html = html.replace('<body>', """<body>
  <div class="rc-start" role="status"><strong>Roccia MCP</strong>
    <a href=""><span lang="it">Ricarica</span><span lang="en">Reload</span> ↻</a>
  </div>""", 1)
    html = html.replace('</head>', f"""<link rel="modulepreload" href="js/entry.js{version}">
<link rel="modulepreload" media="(min-width:1024px) and (hover:hover)" href="js/demo-picker.js{version}" fetchpriority="low">
</head>""", 1)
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


def build(archive, destination, *, starter_only=False, vision_archive=None):
    catalog = (ROOT / 'catalog.json').read_bytes()
    modules = json.loads(catalog)['modules']
    lock = modules['audio']
    verify(archive, lock)
    visual = modules.get('vision')
    if visual:
        check_vision(visual)
    if visual and visual['access'] == 'public':
        if vision_archive is None:
            raise ValueError('Supply --vision with the pinned public Vision ZIP')
        verify(vision_archive, visual, 'Vision')
    elif vision_archive is not None:
        raise ValueError('No public Vision release in catalog')
    if destination.exists():
        raise FileExistsError('Use a new staging directory')
    destination.parent.mkdir(exist_ok=True, parents=True)
    with TemporaryDirectory(dir=destination.parent) as tmp, ZipFile(archive) as audio:
        folder = Path(tmp) / 'site'
        folder.mkdir()
        if not starter_only:
            site(audio, folder, catalog)
        package = folder / 'Roccia MCP.zip'
        with ExitStack() as stack:
            options = {}
            if vision_archive is not None:
                options = dict(vision=stack.enter_context(ZipFile(vision_archive)), visual=visual['version'])
            compose(audio, package, lock['version'], **options)
        digest = sha256(package.read_bytes()).hexdigest()
        (folder / 'SHA256SUMS.txt').write_text(f'{digest}  Roccia MCP.zip\n', encoding='ascii')
        folder.rename(destination)
        print(digest, destination / package.name)


if __name__ == '__main__':
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('archive', type=Path)
    parser.add_argument('destination', type=Path)
    parser.add_argument('--vision', type=Path, help='Pinned public RocciaVision.zip')
    parser.add_argument('--starter-only', action='store_true', help='Build only the workspace ZIP and checksum.')
    args = parser.parse_args()
    build(args.archive, args.destination, starter_only=args.starter_only, vision_archive=args.vision)

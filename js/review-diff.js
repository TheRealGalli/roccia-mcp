// Le etichette sono locali. Nessun nome o valore testuale del documento entra nel riepilogo.
const groups = {
  shots: ['shots', 'shot'],
  acts: ['acts', 'act'],
  models: ['model', 'models', 'modelId', 'model_id', 'modelPath', 'model_path', 'asset', 'assets', 'mesh', 'meshes'],
  camera: ['camera', 'cameras', 'cameraPath', 'camera_path', 'cameraMoves', 'camera_moves'],
  duration: ['duration', 'durationSec', 'durationSeconds', 'duration_s', 'duration_sec', 'duration_seconds', 'seconds', 'durationMs', 'duration_ms', 'durationFrames', 'duration_frames']
};
const kinds = new Map(Object.entries(groups).flatMap(([kind, keys]) => keys.map(k => [k, kind])));
const object = value => value !== null && typeof value === 'object';
const record = value => object(value) && !Array.isArray(value);
const own = (value, key) => Object.getOwnPropertyDescriptor(value, key);
const limit = 256;

export function describe(before, after, italian = true) {
  const t = (it, en) => italian ? it : en;
  if (!record(before) || !record(after)) {
    return [t('Confronto in attesa di due documenti validi.', 'Waiting for two valid documents to compare.')];
  }
  const changes = new Map();
  let budget = 5000, partial = false, structural = false, other = false;

  function mark(kind, a, b) {
    if (!kind) return;
    if (!changes.has(kind)) changes.set(kind, {});
    const info = changes.get(kind);
    if (Array.isArray(a) && Array.isArray(b) && a.length !== b.length && !info.count) {
      info.count = [a.length, b.length];
    }
  }

  // Si confrontano proprietà dati, senza invocare accessori o serializzatori.
  function visit(a, b, depth, scope, direct) {
    if (--budget < 0 || depth > 16) { partial = true; return false; }
    if (a === b) return false;
    if (!object(a) || !object(b) || Array.isArray(a) !== Array.isArray(b)) {
      if (typeof a !== typeof b || a === null || b === null || object(a) || object(b)) structural = true;
      if (!scope) other = true;
      return true;
    }
    const array = Array.isArray(a);
    const keys = new Set();
    if (array) {
      const n = Math.max(a.length, b.length);
      if (n > limit) partial = true;
      for (let i = 0; i < Math.min(n, limit); i++) keys.add(i);
    } else {
      for (const obj of [a, b]) {
        for (const k in obj) {
          if (!Object.hasOwn(obj, k)) continue;
          if (keys.size >= limit && !keys.has(k)) { partial = true; break; }
          keys.add(k);
        }
      }
    }
    let different = array && a.length !== b.length;
    if (different) structural = true;
    for (const key of keys) {
      if (budget <= 0) { partial = true; break; }
      const left = own(a, key), right = own(b, key);
      if ((left && !Object.hasOwn(left, 'value')) || (right && !Object.hasOwn(right, 'value'))) {
        partial = true;
        continue;
      }
      const kind = kinds.get(key);
      const x = left?.value, y = right?.value;
      if (!left || !right) {
        structural = true;
        budget--;
      } else if (!visit(x, y, depth + 1, kind || scope, kind)) continue;
      different = true;
      mark(kind, x, y);
      if (kind === 'duration' && depth === 0 && [x, y].every(n => Number.isFinite(n) && n >= 0 && n < 1e9)) {
        const unit = /ms$/i.test(key) ? ' ms' : /frames$/i.test(key) ? t(' fotogrammi', ' frames') : ' s';
        const values = [x, y].map(n => italian ? String(n).replace('.', ',') : String(n));
        changes.get(kind).duration = values.join(' → ') + unit;
      }
      if (array && (direct === 'shots' || direct === 'acts')) {
        mark(scope);
        const info = changes.get(scope);
        info.first ??= key + 1;
      }
    }
    return different;
  }

  visit(before, after, 0, null);
  const lines = [];
  for (const [kind, label] of [
    ['shots', t('Inquadrature', 'Shots')], ['acts', t('Atti', 'Acts')],
    ['models', t('Modelli', 'Models')], ['camera', t('Camera', 'Camera')],
    ['duration', t('Durata', 'Duration')]
  ]) {
    const info = changes.get(kind);
    if (!info) continue;
    const detail = info.duration || (info.count ? info.count.join(' → ') :
      info.first ? t('prima differenza alla posizione ', 'first change at position ') + info.first :
      t('variazione', 'changed'));
    lines.push(label + ' · ' + detail);
  }
  if (structural) lines.push(t('Struttura modificata.', 'Structure changed.'));
  if (other && !structural) lines.push(t('Altri parametri modificati.', 'Other settings changed.'));
  if (partial) lines.push(t('Confronto parziale. Controlla i documenti originali.', 'Partial comparison. Check the original documents.'));
  return lines;
}

// Il testo di revisione è destinato alla lettura e alla copia manuale.
export function plain(value, length, basename = false) {
  if (typeof value === 'number' && Number.isFinite(value)) return String(value);
  if (typeof value !== 'string' || value.length > 4096) return '';
  if (/[:][\\/]{2}|[?&][^ ]+=/.test(value)) return '';
  const text = (basename ? value.split(/[\\/]/).pop() : value).trim().replace(/\s+/gu, ' ');
  if (!text || text === '.' || text === '..' || /[^\p{L}\p{M}\p{N} .,!?…:’'“”"()_+#%–—-]/u.test(text)) return '';
  if (/(?:password|passwd|secret|token|api[ _-]?key|bearer|private[ _-]?key|sk-|ghp_|AKIA|[a-z0-9_-]{36,}|\b(?:eval|function|alert|javascript|document|window|console)\b)/i.test(text)) return '';
  return text.length > length ? text.slice(0, length - 1) + '…' : text;
}

export function feedback(input = {}, italian = true) {
  const t = (it, en) => italian ? it : en;
  const read = key => record(input) ? own(input, key)?.value : undefined;
  const project = plain(read('project'), 80, true);
  const references = [];
  for (const [key, label] of [['version', t('versione', 'version')], ['file', 'file'], ['scene', t('scena', 'scene')], ['part', t('parte', 'part')], ['pose', t('espressione', 'expression')], ['frame', t('fotogramma', 'frame')]]) {
    const value = plain(read(key), 90, key === 'file');
    if (value) references.push(label + ' ' + value);
  }
  const note = plain(read('note'), 400);
  const target = project ? ' «' + project + '»' : '';
  const ref = references.length ? ' (' + references.join(', ') + ')' : '';
  const task = note ? t(' seguendo questa nota', ' according to this note') + ' «' + note + '»' : '';
  return t('Intervieni sul progetto Vision', 'Update the Vision project') + target + ref + task +
    t(' e conserva tutte le revisioni precedenti.', ' and preserve all previous revisions.');
}

import { catalogPoint, makeSearch, musicalQuery } from './cerca-stelle.js';
import { generatedAlias, generatedTerms, personalRef } from './nomi-suoni.js';
export { generatedAlias, generatedTerms, personalRef };

// An upload such as "kick" is catalogued as drums/kick in a pack.
// Keep fine drum names for matching, regardless of the parent collection.
function family(sound) {
  const role = sound.role || sound.subcategory || sound.category;
  if (/^(hi_?hat|hat)(_|$)/.test(role)) return 'hat';
  if (/^kick(_|$)/.test(role)) return 'kick';
  return role;
}

// The catalog holds only relative audio paths. Decode a file only when the user needs it.
export function localLibrary(data) {
  const sounds = data?.schema === 'roccia.library/1' ? data.suoni : [];
  const byRef = new Map(), categories = new Map(), linked = [];
  for (const point of sounds) {
    byRef.set(point.ref, point);
    if (point.ref.startsWith('pack:')) {
      const alias = 'starter:' + point.ref.split('/').slice(1).join('/');
      if (!byRef.has(alias)) byRef.set(alias, point);
      if (Array.isArray(point.aliases) && point.ref.startsWith('pack:live/')) linked.push(point);
    }
    const cat = point.category;
    if (!categories.has(cat)) categories.set(cat, new Map());
    const roles = categories.get(cat);
    const role = point.role || point.subcategory || '';
    roles.set(role, (roles.get(role) || 0) + 1);
  }
  // Legacy Core references come last so they cannot shadow an installed sound.
  for (const point of linked) {
    for (const ref of point.aliases) {
      if (typeof ref !== 'string' || !ref.startsWith('pack:core/') || byRef.has(ref)) continue;
      byRef.set(ref, point);
      const starter = 'starter:' + ref.slice('pack:core/'.length);
      if (!byRef.has(starter)) byRef.set(starter, point);
    }
  }
  // The engine also accepts indexed user refs. Both spellings refer to the
  // same star and tuning, whichever spelling a score was saved with.
  for (const point of sounds) {
    const alias = generatedAlias(point);
    if (alias && !byRef.has(alias)) byRef.set(alias, point);
  }
  const lookup = ref => byRef.get(ref) || byRef.get(ref.replace(/^pack:(?:roccia-sounds-|roccia-)?([^/]+?)(?:-v\d+)?\//, 'pack:$1/'));
  // The bank is replaced on a catalog change. Keep read-only projections
  // per bank, so revisiting the library never recopies the entire catalog.
  const projected = new WeakMap(), neighbours = new Map();
  function visible(sound) {
    if (!projected.has(sound)) {
      const {file, bands, ...point} = sound;
      projected.set(sound, catalogPoint(point));
      projected.set(point, point);
    }
    return projected.get(sound);
  }
  let searchMusic;
  function find(q = {}) {
    if (typeof q === 'string') q = { q };
    const words = (q.q || '').trim().toLowerCase().split(/\s+/).filter(Boolean);
    const musical = words.length && musicalQuery(q.q);
    if (musical) searchMusic ??= makeSearch(sounds.map(visible));
    const pool = musical ? searchMusic(q.q) : sounds;
    const hits = pool.filter(s => {
      if (q.personali && !personalRef.test(s.ref)) return false;
      if ((q.categoria && q.categoria !== s.category) || (q.ruolo && q.ruolo !== s.role && q.ruolo !== s.subcategory)
          || (q.tipo && q.tipo !== s.kind) || (q.genere && !s.genre_tags?.includes(q.genere))) return false;
      if (!words.length || musical) return true;
      const desc = [s.ref, s.aliases, s.name, s.category, s.role, s.subcategory, s.description,
        s.genre_tags, s.preset, generatedTerms(s)].join(' ').toLowerCase();
      return words.every(w => desc.includes(w));
    });
    if (words.length && !musical) {
      const term = q.q.trim().toLowerCase();
      const rank = s => s.name?.toLowerCase() === term ? 0 : 1;
      hits.sort((a,b) => rank(a) - rank(b));
    }
    return hits;
  }
  function similar(ref, n = 12) {
    const key = ref + '|' + n;
    if (neighbours.has(key)) return neighbours.get(key);
    const a = lookup(ref);
    if (!a) return { ref, simili: [] };
    const role = family(a);
    const ranked = [];
    for (const b of sounds) {
      if (b === a) continue;
      const sameRole = (a.upload || b.upload) && role && family(b) === role;
      const same = b.category === a.category || !!sameRole;
      const other = !sameRole && (a.role !== b.role || a.subcategory !== b.subcategory);
      let color = 1;
      if (Array.isArray(a.bands) && a.bands.length === 7 && Array.isArray(b.bands) && b.bands.length === 7) {
        let sum = 0;
        for (let i=0; i<7; i++) sum += (a.bands[i] - b.bands[i]) ** 2;
        if (Number.isFinite(sum)) color = sum / (144 * 7);
      }
      const duration = Math.log2((a.duration_s || 1) / (b.duration_s || 1)) / 2;
      ranked.push({ b, same, distanza: Math.sqrt(color + duration ** 2) + (other ? .5 : 0) });
    }
    ranked.sort((x,y) => y.same - x.same || x.distanza - y.distanza);
    const result = { ref, simili: ranked.slice(0, n).map(({b, distanza}) => ({...visible(b), distanza})) };
    if (n > 0 && n <= 32) {
      if (neighbours.size >= 32) neighbours.delete(neighbours.keys().next().value);
      neighbours.set(key, result);
    }
    return result;
  }
  return {
    size: sounds.length, lookup, similar,
    search(q = {}) {
      const rows = find(q);
      return { risultati: rows.slice(0, q.limite || 60).map(visible), totale: rows.length };
    },
    map(q = {}) {
      const rows = find(q);
      return { punti: rows.slice(0, q.limite || 400).map(visible), totale: rows.length };
    },
    categories() {
      return { categorie: [...categories].sort(([a],[b]) => a.localeCompare(b)).map(([categoria, roles]) => ({
        categoria, n: [...roles.values()].reduce((a,b) => a+b, 0),
        ruoli: [...roles].map(([ruolo,n]) => ({ ruolo,n })).sort((a,b) => b.n - a.n),
      })) };
    },
  };
}

export function melodicCategory(category) {
  return ['bass', 'keys', 'guitar', 'strings', 'brass', 'woodwinds', 'world',
    'synth', 'pad', 'vocal', 'choir'].includes(category);
}

export const personalIndex = 'suoni-miei/loops/indice.json';
export function mergeLibrary(base, extra) {
  const personal = new Map();
  if (extra?.schema === 'roccia.library/1' && Array.isArray(extra.suoni)) {
    for (const s of extra.suoni) {
      if (personalRef.test(s?.ref) && s.file === s.ref.slice(6) && s.category && s.licence && !personal.has(s.file))
        personal.set(s.file, s);
    }
  }
  // A regenerated bundled index may already include generated sounds.
  // The personal index owns the latest role, pitch, recipe and measurements.
  const bundled = (base?.suoni || []).filter(s => !personal.has(s.file));
  return localLibrary({ schema: 'roccia.library/1', suoni: [...personal.values(), ...bundled] });
}

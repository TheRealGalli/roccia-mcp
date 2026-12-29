// Local index of the constellation metadata. Nothing here resolves a path or decodes audio.
import { displayName, generatedTerms, noteTerm, packName, personal, roleWord, shortName, sourceName } from './nomi-suoni.js';
import language from './termini-suoni.js';

// Whole words only: "archi" isn't marching, and hats aren't "that".
const concepts = new Map();
for (const group of language.groups) {
  const words = group.split(' ');
  for (const word of words) concepts.set(word,words[0]);
}

const filler = new Set(language.filler.split(' '));
const families = new Set(language.families.split(' '));
const opposite = new Map(Object.entries(language.opposites));
const vowels = new Set(['a','e','i','o','u']);
const concept = word => concepts.get(word) || word;
const {shape} = language;

export function hasFamily(text) {
  return clean(text).split(' ').some(word => families.has(concept(word)));
}

// Keep literal refs, titles, ordinary single English tags and their existing
// catalog order. Opt in to the constellation's search for musical phrases.
export function musicalQuery(text) {
  if (/[:/\\]|^\S+[._-]\S+$/.test(text.trim())) return false;
  const words = clean(text).split(' ');
  return words.some(w => families.has(concept(w))) &&
    words.some(w => concept(w) !== w || filler.has(w) || Object.hasOwn(shape,w) ||
      w === 'short' || w === 'long' || w === 'warm' || noteTerm(w) != null);
}

function clean(text) {
  if (!text) return '';
  return String(text).normalize('NFD').replace(/[\u0300-\u036f]/g,'').toLowerCase()
    .replace(/\b([dr])\s*&\s*b\b/g,'$1nb')
    .replace(/♯/g,'#').replace(/♭/g,'b').replace(/[^\p{L}\p{N}#]+/gu,' ').trim()
    .replace(/\b(hi hat|gran cassa|lo fi|hip hop|boom bap|synth wave|middle eastern|reggae ton|hard style)\b/g, m => m.replace(' ',''))
    .replace(/\bdrum (?:and |n )?bass\b/g,'dnb').replace(/\br (?:and |n )?b\b/g,'rnb')
    .replace(/\b(afro|tech|deep)house\b/g,'$1 house').replace(/\btrapdrill\b/g,'trap drill')
    .replace(/\b(?:anni |years )([789]0)\b/g,'$1s').replace(/\bbattito (?:di )?mani\b/g,'clap');
}

const animalCalls = [
  ['cat',['meow','purr']], ['dog',['bark']], ['bird',[]], ['wolf',[]], ['horse',[]], ['lion',[]],
];

// Only the folder bank's read-only projections are shared between the
// constellation and searchSounds. Renames get their own uncached row.
const shared = new WeakMap();
export function catalogPoint(point) {
  shared.set(point,null);
  return point;
}

function index(item, names) {
  const ref = item.ref || '';
  const cached = shared.get(item);
  const custom = names?.get(ref);
  if (cached && (!custom || custom === cached.original)) return cached;
  const original = displayName(item);
  const label = clean(sourceName(item));
  const titles = [...new Set([names?.get(ref), item.alias, item.aliases, item.displayName, item.name, original, shortName(ref)]
    .filter(Boolean).map(clean).concat(label))];
  const title = ' ' + titles.join(' ') + ' ';
  // Some older samples live in an unrelated drum directory. Prefer the
  // corrected family above the path when searching for a choir register.
  const path = personal(ref) || (item.category === 'choir' && ref.includes('/epic-choir-s-oh-'))
    ? shortName(ref) : ref;
  const tags = [item.category,item.role,item.subcategory].filter(Boolean);
  const tagsText = clean([...tags,...tags.map(roleWord),item.kind,item.engine,packName(ref),generatedTerms(item),
    item.upload || personal(ref) ? 'upload' : '',item.genre_tags,item.genre,item.mood_tags,item.tags,item.keywords].join(' '));
  // The final field on pack descriptions often contains attribution
  // (e.g. "The Black Dog"), not an acoustic property.
  const description = String(item.description || '').split(' · ');
  if (ref.startsWith('pack:') && description.length>2) description.pop();
  const details = clean([path,...description,item.preset,item.root_note].join(' '));
  const words = new Map();
  // First insertion wins, so a descriptor cannot outweigh a name.
  for (const [source,score] of [[title,32],[tagsText,26],[details,18]]) {
    for (const word of source.split(' ')) {
      if (!word) continue;
      const key = concept(word);
      if (!words.has(key)) words.set(key,score);
    }
  }
  // Keep upright piano and double bass drums out of contrabbasso.
  if (item.category !== 'drums' && words.has('bass') && !words.has('doublebass') &&
      (words.has('upright') || /\bdouble bass\b/.test(title+details))) words.set('doublebass',26);
  // Only expand towards a related object, never towards its entire family.
  // A named synth patch remains a weaker match for a literal animal sound.
  for (const [object, calls] of animalCalls) {
    if (calls.some(call => words.has(call)) && !words.has(object)) words.set(object,34);
    if (!words.has(object)) continue;
    if (item.category==='drums' && !calls.some(call=>words.has(call)) &&
        /^(hat|hi_hat|hihat)/.test(item.role || '')) {
      words.delete(object);
      continue;
    }
    if (!words.has('animal')) words.set('animal',14);
    if (calls.length && !calls.some(call=>words.has(call))) words.set(calls[0],8);
  }
  const pitch = Number.isFinite(item.root_midi) ? Math.round(item.root_midi) : noteTerm(clean(item.root_note));
  const row = {item,original,primary:clean(custom || item.name),titles,title,words,pitch,label:' '+label+' ',text:title+tagsText+' '+details+' '};
  if (cached === null && (!custom || custom === original)) shared.set(item,row);
  return row;
}

// Only infer properties measured for this sound. A bright point can be a
// candidate for "più aria", but brightness cannot establish that it's a shout.
function measured({item:{x,y,duration_s:duration},words}, key) {
  if (Number.isFinite(x)) {
    if (key === 'air' && x >= shape.air && !words.has('dark')) return 4 + 8*x;
    if (key === 'bright' && x >= shape.bright && !words.has('dark')) return 4 + 8*x;
    if ((key === 'dark' || key === 'warm') && x <= shape.dark && !words.has('bright')) return 4 + 8*(1-x);
  }
  const seconds = Number.isFinite(duration) && duration > 0;
  if (key === 'short' && !words.has('long') && (seconds ? duration <= shape.shortSeconds : Number.isFinite(y) && y < .25))
    return 12 - (seconds ? duration*10 : y*16);
  if (key === 'long' && !words.has('short') && (seconds ? duration >= shape.longSeconds : Number.isFinite(y) && y > .75))
    return 4 + (seconds ? Math.min(duration,8) : y*8);
  return 0;
}

function termsFor(query) {
  const raw = query.replace(/\b(?:rumore|effetto|verso) (?:di |del |della |dell )/g,'').split(' ');
  const choir = raw.some(w => concept(w)==='choir');
  const terms = raw.filter((word,i) => (!filler.has(word) && !(word==='in' &&
    (noteTerm(raw[i+1]) != null || concept(raw[i+1])==='felt'))) ||
    (choir && i > 0 && vowels.has(word)) || (i > 0 && i === raw.length-1 && word === 'a'));
  const keys = [];
  for (const word of terms) {
    const key = concept(word);
    if ((keys.at(-1) === 'meno' || keys.at(-1) === 'less') && opposite.has(key)) {
      keys[keys.length-1] = opposite.get(key);
    } else keys.push(key);
  }
  // "effetto urlo" describes a sound. It does not require the FX category.
  const meaningful = keys.length > 1 ? keys.filter(k =>
    (k !== 'fx' || raw.includes('fx')) && !(k === 'noise' && /^rumor[ei] (?:di|de)/.test(query))) : keys;
  return [...new Set(meaningful.length ? meaningful : raw)].map(key => ({
    key, pitch:noteTerm(key), vowel:choir && vowels.has(key),
    prefix:!concepts.has(key) && key.length >= 2 ? ' '+key : null,
  }));
}

function relevance(row, query, terms) {
  // A star's own name wins even if a different patch had this title at source.
  if (query === row.primary) return Number.MAX_SAFE_INTEGER;
  let score = 0;
  for (const {key,pitch,vowel,prefix} of terms) {
    if (pitch != null && row.pitch != null) {
      if (row.pitch !== pitch) return 0;
      score += 26;
      continue;
    }
    if (vowel && !row.label.includes(' '+key+' ')) return 0;
    if (key === 'pitched' && row.pitch != null) {
      score += 26;
      continue;
    }
    const direct = row.words.get(key);
    if (direct) score += direct;
    else if (prefix && row.text.includes(prefix)) score += row.title.includes(prefix) ? 16 : 12;
    else {
      const byShape = measured(row,key);
      if (!byShape) return 0;
      score += byShape;
    }
  }
  // A synth's patch name can also contain "scream". For a generic
  // request, put recorded voices first, favouring a tunable accent.
  if (terms.some(t=>t.key==='shout')) {
    if (row.item.category==='vocal') score += row.pitch != null ? 28 : 16;
    else if (terms.some(t=>t.key==='pitched') && !terms.some(t=>t.key==='synth')) return 0;
  }
  if (terms.some(t=>t.key==='cat' || t.key==='dog') &&
      (row.words.has('meow') && row.words.get('meow')>8 || row.words.get('bark')>8)) score+=48;
  if (row.titles.includes(query)) score += 100;
  else if (row.title.includes(' '+query)) score += 40;
  return score;
}

// Correct a single slip only when the literal query has no hits. Restrict
// corrections to unambiguous vocabulary, never filenames, notes or numbers.
function correction(word) {
  if (word.length<5 || concepts.has(word) || !/^[a-z]+$/.test(word)) return word;
  let found=null;
  for (const [other,key] of concepts) {
    if (other.length<5 || Math.abs(other.length-word.length)>1 || other[0]!==word[0]) continue;
    let i=1;
    while (i<word.length && word[i]===other[i]) i++;
    if (word.length===other.length) {
      if (word.slice(i+1)!==other.slice(i+1) &&
          !(word[i]===other[i+1] && word[i+1]===other[i] && word.slice(i+2)===other.slice(i+2))) continue;
    } else if (word.length>other.length ? word.slice(i+1)!==other.slice(i) : word.slice(i)!==other.slice(i+1)) continue;
    if (found && found!==key) return word;
    found=key;
  }
  return found || word;
}

/** Build once per catalog or rename. Supports an iterable and the optional
 * ref → local display name map used by the library. Results retain identity. */
export function makeSearch(items, names) {
  const all = Array.from(items);
  const rows = [];
  function fill(end) {
    while (rows.length < end) rows.push(index(all[rows.length],names));
  }
  // Warm small chunks between paints. Typing before this completes still
  // searches the full catalog, and clearing the input never reorders it.
  if (all.length > 256 && typeof requestIdleCallback === 'function') {
    requestIdleCallback(function warm() {
      fill(Math.min(all.length,rows.length+128));
      if (rows.length < all.length) requestIdleCallback(warm);
    });
  }
  function search(query) {
    if (!query) return all.slice();
    fill(all.length);
    const terms = termsFor(query);
    const hits = [];
    for (const row of rows) {
      const score = relevance(row,query,terms);
      if (score) hits.push({item:row.item,score});
    }
    return hits.sort((a,b)=>b.score-a.score).map(hit=>hit.item);
  }
  return text => {
    const query=clean(text);
    const matches=search(query);
    if (matches.length) return matches;
    const corrected=query.split(' ').map(correction).join(' ');
    return corrected===query ? matches : search(corrected);
  };
}

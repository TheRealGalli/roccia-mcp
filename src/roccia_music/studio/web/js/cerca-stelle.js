// Local index of the constellation metadata. Nothing here resolves a path or decodes audio.
import { displayName, noteTerm, packName, personal, roleWord, shortName } from './costellazione-geo.js';
import { generatedTerms } from './libreria-locale.js';

// Whole words only: "archi" isn't marching, and hats aren't "that".
const concepts = new Map();
for (const group of [
  'kick kicks cassa casse grancassa bassdrum bd', 'snare snares rullante rullanti',
  'hat hats hihat charleston hh', 'cymbal cymbals piatto piatti', 'clap claps palmas battimani',
  'drums batteria batterie', 'perc percussion percussione percussioni', 'shaker sonagli maracas',
  'bass basses basso bassi', 'synth synths sintetizzatore sintetizzatori',
  'keys keyboard keyboards tastiera tastiere', 'piano pianoforte pianoforti', 'organ organo',
  'strings string arco archi', 'guitar guitars chitarra chitarre', 'violin violino violini',
  'cello violoncello violoncelli', 'brass ottone ottoni', 'winds woodwinds woodwind fiati fiato',
  'flute flauto flauti', 'trumpet tromba trombe', 'bell bells campana campane', 'pad pads tappeto tappeti',
  'arp arpeggio arpeggi', 'lead leads', 'pluck plucks pizzicato pizzicati', 'chord chords accordo accordi',
  'vocal vocals voice voices vox voce voci vocale vocali vowel vowels', 'choir choirs coro cori corale',
  'phrase phrases frase frasi', 'formant formante formanti', 'pitched intonato intonata',
  'shout shouts scream screams shouty screaming yell yelling urlo urla urli grido gridi grida gridato urlato',
  'whisper sussurro sussurri sussurrato sussurrata', 'trill trillo trilli', 'slide portamento',
  'gliss glissando', 'harmonic armonico armonici', 'roll rullata rullate',
  'fx sfx effect effects effetto effetti', 'impact impacts impatto impatti botto botta esplosione boom',
  'riser risers rise rising salita sale crescendo build', 'downlifter falling discesa scende',
  'whoosh swoosh swish sibilo', 'reverse reversed rovescio inverso inversa contrario',
  'reverb riverbero riverberi riverberato riverberata', 'echo eco delay ritardo',
  'noise rumore rumori foley', 'ambience ambient ambiente ambienti atmosfera atmosferico atmosphere atmosferica atmosfere',
  'fast faster veloce veloci rapido rapida', 'slow slower lento lenta lenti lente rallentato rallentata',
  'wind vento', 'footsteps footstep passi', 'applause applausi applauso', 'crowd folla pubblico', 'rain pioggia', 'storm temporale', 'thunder tuono tuoni', 'water acqua',
  'air airy aria arioso ariosa ariosi ariose breath breathy respiro soffio soffiato soffiata',
  'bright brighter brilliant brillante brillanti luminoso luminosa chiaro chiara luce shimmer',
  'dark darker scuro scura scuri scure cupo cupa', 'warm warmer warmth caldo calda caldi calde calore',
  'deep deeper profondo profonda profondi profonde profondita', 'fat grasso grassa pieno piena grosso grossa',
  'short shorter breve brevi corto corta corti corte', 'long longer lungo lunga lunghi lunghe',
  'hard harder duro dura duri dure aggressivo aggressiva cattivo cattiva',
  'soft softer dolce delicato delicata morbido morbida morbidi morbide',
  'punch punchy incisivo incisiva potente potenti', 'tight dry secco secca secchi secche asciutto asciutta',
  'dirty distorted distortion distorto distorta distorsione sporco sporca', 'clean pulito pulita',
  'saturated saturation saturo satura saturazione', 'metal metallico metallica metallic',
  'wood wooden legno', 'analog analogue analogico analogica', 'acoustic acustico acustica',
  'electronic elettronico elettronica', 'vintage retro', 'closed chiuso chiusa', 'open aperto aperta',
  'upload uploads importato importati caricati caricato miei mio personal personali',
  'preset presets', 'loop loops',
  'cat cats kitten kittens kitty gatto gatti gatta gatte gattino gattina gattini felino felini',
  'meow meows miau miaou miaow miao miagolio miagolii miagola miagolare miagolato meowing',
  'purr purring fusa', 'dog dogs puppy cane cani cagnolino', 'bark barking abbaio abbaiare abbaia bau',
  'bird birds uccello uccelli uccellini cinguettio chirp chirping', 'wolf lupo ululato howl',
  'horse cavallo nitrito neigh', 'lion leone', 'roar roaring ruggito', 'animal animals animale animali',
  'glass vetro vetri', 'door porta porte', 'creak cigolio scricchiolio', 'can lattina lattine',
  'cutlery posate', 'hum ronzio buzz', 'car auto macchina automobile', 'engine motore motori',
  'sea ocean mare onde waves', 'fire fuoco fiamme', 'phone telefono squillo ringtone',
  'laugh laughter risata risate ridere', 'cry crying pianto', 'whistle fischio fischi',
  'snap snaps schiocco', 'finger dita', 'heartbeat battito cuore', 'hand mani mano',
  'drum tamburo tamburi', 'cowbell campanaccio campanacci', 'tambourine tamburello tamburelli',
  'timbale timbales timbal', 'conga congas', 'bongo bongos', 'rim rimshot bordo',
  'sax saxophone sassofono saxofono', 'clarinet clarinetto', 'oboe oboi', 'harp arpa arpe',
  'horn horns corno corni', 'trombone tromboni', 'accordion fisarmonica', 'viola viole',
  'electric elettrico elettrica elettrici elettriche', 'sub subbass subbasso', 'poly polifonico polifonici',
  'melody melodies melodic melodia melodie melodico melodica', 'transition transizione passaggio',
  'texture textures trama trame', 'soundscape paesaggio',
  'sad triste tristi malinconico malinconica', 'happy allegro allegra felice', 'horror paura spaventoso terrore',
  'epic epico epica epici epiche', 'dream dreamy sogno sognante', 'space spaziale spazio',
  'reggaeton reggaetton reggeton regeton regueton', 'hiphop rap', 'boombap', 'lofi', 'dnb drumandbass',
  'rnb', 'afro afrobeats afrobeat africano africana', 'latin latino latina latini latine latinoamericano',
  'cinematic cinema cinematografico cinematografici cinematografica cinematografiche film soundtrack',
  'generated generato generata generati generate generazione', 'fracture frattura fratture', 'growl ringhio',
  'swarm sciame', 'freeze congelato congelata', 'signal segnale segnali',
  'orchestral orchestra orchestrale orchestrali',
  'middleeastern arabo araba arabi arabe mediorientale arabic', 'brazilian brasiliano brasiliana brasil',
  'techno tecno', 'house', 'trap', 'drill', 'phonk', 'pop', 'rock', 'jazz', 'funk', 'soul',
  'edm', 'tech', 'hardstyle', 'trance', 'garage', 'dubstep', 'synthwave', 'indie',
  'psychedelic psichedelica psichedelico', 'industrial industriale', 'experimental sperimentale',
]) {
  const words = group.split(' ');
  for (const word of words) concepts.set(word,words[0]);
}

const filler = new Set(('un una uno il lo la gli le i a e o ed di del della delle dello dei degli da con al alla ' +
  'nel nella per che piu molto po mi serve servono suono suoni cerco cerca voglio vorrei dammi fammi trova qualcosa ' +
  'an the of with more sound sounds give me some please genere generi stile tipo musica musicale style genre ' +
  'simile come ad dal dalla nei nelle l d fai sentire fa verso strumento strumenti').split(' '));
const opposite = new Map([['bright','dark'],['dark','bright'],['short','long'],['long','short'],
  ['hard','soft'],['soft','hard'],['dirty','clean'],['slow','fast'],['fast','slow']]);
const vowels = new Set(['a','e','i','o','u']);
const concept = word => concepts.get(word) || word;
function clean(text) {
  if (!text) return '';
  return String(text).normalize('NFD').replace(/[\u0300-\u036f]/g,'').toLowerCase()
    .replace(/\b([dr])\s*&\s*b\b/g,'$1nb')
    .replace(/♯/g,'#').replace(/♭/g,'b').replace(/[^\p{L}\p{N}#]+/gu,' ').trim()
    .replace(/\b(hi hat|lo fi|hip hop|boom bap|synth wave|middle eastern|reggae ton|hard style)\b/g, m => m.replace(' ',''))
    .replace(/\bdrum (?:and |n )?bass\b/g,'dnb').replace(/\br (?:and |n )?b\b/g,'rnb')
    .replace(/\b(afro|tech|deep)house\b/g,'$1 house').replace(/\btrapdrill\b/g,'trap drill')
    .replace(/\b(?:anni |years )([789]0)\b/g,'$1s').replace(/\bbattito (?:di )?mani\b/g,'clap');
}

const animalCalls = [
  ['cat',['meow','purr']], ['dog',['bark']], ['bird',[]], ['wolf',[]], ['horse',[]], ['lion',[]],
];

function index(item, names) {
  const ref = item.ref || '';
  const label = clean(displayName(item));
  const titles = [...new Set([names?.get(ref), item.alias, item.aliases, item.displayName, item.name, shortName(ref)]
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
  return {item,titles,title,words,pitch,label:' '+label+' ',text:title+tagsText+' '+details+' '};
}

// Only infer properties measured for this sound. A bright point can be a
// candidate for "più aria", but brightness cannot establish that it's a shout.
function measured({item:{x,y,duration_s:duration},words}, key) {
  if (Number.isFinite(x)) {
    if (key === 'air' && x >= .88 && !words.has('dark')) return 4 + 8*x;
    if (key === 'bright' && x >= .7 && !words.has('dark')) return 4 + 8*x;
    if ((key === 'dark' || key === 'warm') && x <= .25 && !words.has('bright')) return 4 + 8*(1-x);
  }
  const seconds = Number.isFinite(duration) && duration > 0;
  if (key === 'short' && !words.has('long') && (seconds ? duration <= .45 : Number.isFinite(y) && y < .25))
    return 12 - (seconds ? duration*10 : y*16);
  if (key === 'long' && !words.has('short') && (seconds ? duration >= 2.5 : Number.isFinite(y) && y > .75))
    return 4 + (seconds ? Math.min(duration,8) : y*8);
  return 0;
}

function termsFor(query) {
  const raw = query.replace(/\b(?:rumore|effetto|verso) (?:di |del |della |dell )/g,'').split(' ');
  const choir = raw.some(w => concept(w)==='choir');
  const terms = raw.filter((word,i) => !filler.has(word) ||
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

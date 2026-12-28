// Pure labels and aliases used by both local catalog search and the constellation.
const ROLE_WORD = {
  kick: 'CASSA', snare: 'RULLANTE', clap: 'CLAP', hat: 'HI-HAT', hat_closed: 'HI-HAT', hat_open: 'HI-HAT APERTO',
  '808': '808', bass: 'BASSO', perc: 'PERCUSSIONI', shaker: 'SHAKER', tom: 'TOM', cymbal: 'PIATTI', rim: 'RIM',
  riser: 'RISER', impact: 'IMPATTO', vocal: 'VOCE', fx: 'EFFETTI', pad: 'PAD', lead: 'LEAD', synth: 'SYNTH',
  drums: 'BATTERIA', loop: 'LOOP', ir: 'RIVERBERI', world: 'MONDO', foley: 'RUMORI', texture: 'TEXTURE',
  woodwinds: 'FIATI', choir: 'CORO', piano: 'PIANOFORTE', organ: 'ORGANO', bell: 'CAMPANA',
  melody: 'MELODIA', timbale: 'TIMBALES', cowbell: 'CAMPANACCIO', hand_drum: 'TAMBURO',
  ambience: 'AMBIENTI', keys: 'TASTIERE', strings: 'ARCHI', brass: 'OTTONI', woodwind: 'FIATI', guitar: 'CHITARRE',
};

/** The Italian word for a role or category ("kick" → "CASSA"), else the text in uppercase. */
export function roleWord(role) {
  if (!role) return '';
  const k = String(role).toLowerCase();
  if (ROLE_WORD[k]) return ROLE_WORD[k];
  const parts = k.split(/[_/ -]+/).filter(Boolean);
  if (parts.length > 1 && ROLE_WORD[parts[0]]) return `${ROLE_WORD[parts[0]]} ${parts.slice(1).join(' ').toUpperCase()}`;
  return String(role).toUpperCase();
}

/** "pack:core/drums/kick/hardtekk-01" → "hardtekk-01". */
export function shortName(ref) {
  const s = String(ref || '');
  const last = s.split('/').pop() || s;
  if (s.startsWith('pack:presets/')) return last.replace(/-[a-f0-9]{12}$/, '').replaceAll('-', ' ');
  return last.replace(/^(pack|starter|user):/, '').replace(/\.(wav|aif|aiff|flac|mp3|ogg)$/i, '');
}

export function personal(ref) {
  return String(ref || '').startsWith('../../suoni-miei/loops/');
}

// Keep meaningful variant, instrument and note information. Simplifying the
// label never affects the catalog identity, the sampler path or attribution.
const vocabulary = new Map(Object.entries({
  kick:'cassa', snare:'rullante', bd:'cassa', drum:'tamburo', bass:'basso',
  hatopen:'hi-hat aperto', hatclosed:'hi-hat chiuso', hihat:'hi-hat', cowbell:'campanaccio',
  vox:'voce', vocal:'voce', choir:'coro', strings:'archi', organ:'organo', brass:'ottoni',
  guitar:'chitarra', cellos:'violoncelli', bell:'campana', bells:'campane', trumpet:'tromba',
  keys:'tastiere', noise:'rumore', impact:'impatto', cymbal:'piatto', cymbals:'piatti',
  short:'breve', long:'lungo', dark:'scuro', bright:'brillante', hard:'duro', soft:'morbido',
  tight:'secco', clean:'pulito', saturated:'saturo', deep:'profondo', steel:'acciaio',
  reverse:'inverso', dirty:'sporco', warm:'caldo', punch:'incisivo', hollow:'cavo',
  muted:'smorzato', open:'aperto', closed:'chiuso', roll:'rullata', trill:'trillo',
  breathy:'soffiato', phrase:'frase', shout:'grido', harmonic:'armonico', gliss:'glissando',
  up:'su', down:'giù', slow:'lento', fast:'veloce', logdrum:'log drum',
  hardstylekick:'cassa hardstyle', rawstylekick:'cassa rawstyle', to:'→',
  marching:'da parata', vowel:'vocale', slowed:'rallentato', tenor:'tenore', baritone:'baritono',
  rumble:'rombo', from:'da', loud:'forte', hit:'colpo', synth:'synth', xylo:'xilofono',
  layered:'a strati', real:'acustico', hat:'hi-hat', toms:'tom', cym:'piatto',
}));
const vowels = {ah:'A', eh:'E', ee:'I', oh:'O', oo:'U'};
const feminine = new Set(['cassa','voce','chitarra','campana','tromba','frase']);
const adjectives = new Set('lungo scuro duro morbido secco pulito saturo profondo inverso sporco caldo incisivo cavo smorzato aperto chiuso soffiato lento acustico rallentato'.split(' '));
function readable(ref) {
  const name = shortName(ref);
  if (!/^(pack|starter):/.test(ref) || ref.startsWith('pack:presets/') || !/[-_]/.test(name)) return name;
  const raw = name.toLowerCase()
    .replace(/^(?:roccia-originals-roccia|roccia-synth-fx|roccia|erhu-dizi-techniques|vcsl-bells-kalimba-balafon|vcsl-winds-reeds|vsco2-brass-winds-timpani|vocal-chops-local-orks-vox-(?:chop|ork)|synth-jupiter4-hits|karoryfer-frankensnare|renoise-forum-cc0|retro-drum-kit|vcsl|discordgm)-/, '')
    .replace(/^(marching-kick|[a-z]+)-\1-/, '$1-')
    .replace(/-[a-f0-9]{8,12}$/, '');
  const source = raw.replace(/^(xpander|cs30l|jp4|sh2|monopoly)-(kick|snare)(.*)$/, '$2$3-$1')
    .replace(/^marching-kick-/, 'kick-marching-');
  const words = source.split(/[_-]+/).filter(Boolean).map(word => {
    if (source.startsWith('choir-') && Object.hasOwn(vowels, word)) return vowels[word];
    if (/^[a-g][bs]?\d$/.test(word)) return word[0].toUpperCase() + word.slice(1).replace('s', '♯');
    if (/^(?:[a-g]|jp4|sh2|cs30l|jx|jd)$/.test(word)) return word.toUpperCase();
    return vocabulary.get(word) ?? word;
  });
  const isFeminine = feminine.has(words[0]);
  if (ref.startsWith('pack:crate/vocal/vox-chop-choir') && words[0] === 'coro') words.splice(1, 0, 'breve');
  const label = words.map(word => isFeminine && adjectives.has(word) ? word.slice(0,-1) + 'a' : word).join(' ');
  return label ? label[0].toUpperCase() + label.slice(1) : name;
}

export function displayName(sound, custom) {
  return custom?.get(sound?.ref) || sound?.name || sourceName(sound);
}

export function sourceName(sound) {
  const ref = sound?.ref;
  const label = ref?.startsWith('pack:presets/') || ref?.startsWith('pack:scene/') || (sound?.category === 'choir' && ref?.includes('/epic-choir-s-oh-'));
  const name = label ? sound.description?.split(' · ')[0] : personal(ref) && String(sound.description || '').trim();
  return name || readable(ref);
}

// Parse only complete note + octave tokens. 'La' or 'Mi' alone is a
// common word, and an instrument's root can be a fractional MIDI value.
export function noteTerm(term) {
  const match = /^(do|re|mi|fa|sol|la|si|[a-g])([#♯b♭]?)([0-9])$/.exec(term);
  if (!match) return null;
  const pc = {do:0,re:2,mi:4,fa:5,sol:7,la:9,si:11,c:0,d:2,e:4,f:5,g:7,a:9,b:11}[match[1]];
  return (Number(match[3])+1)*12 + pc + (match[2] ? '#♯'.includes(match[2]) ? 1 : -1 : 0);
}

/** Where a sound comes from: the pack name, "starter", the user folder, or "brano" for the project's own files. */
export function packName(ref) {
  if (personal(ref)) return 'I miei';
  const s = String(ref || '');
  if (s.startsWith('pack:presets/surge/')) return 'Surge XT';
  if (s.startsWith('pack:presets/dexed/')) return 'Dexed';
  if (s.startsWith('pack:')) return s.slice(5).split('/')[0];
  if (s.startsWith('starter:')) return 'starter';
  if (s.startsWith('user:')) return s.slice(5).split('/')[0];
  return 'brano';
}

export const personalRef = /^\.\.\/\.\.\/suoni-miei\/loops\/[a-z0-9][a-z0-9_-]*\.wav$/;

export function generatedAlias(sound) {
  if (sound.generated !== true || !personalRef.test(sound.ref)) return null;
  const ref = sound.mcp_ref;
  return typeof ref === 'string' && /^user:cinema-[0-9a-f]{16}\//.test(ref) &&
    ref.slice(ref.indexOf('/')+1) === sound.ref.split('/').pop() ? ref : null;
}

export function generatedTerms(sound) {
  if (sound.generated !== true) return '';
  const recipe = sound.recipe;
  return ['generated', 'generato', recipe?.kind, recipe?.seed, generatedAlias(sound),
    recipe?.schema === 'roccia.cinematic/1' ? 'cinematic V7' : ''].join(' ');
}

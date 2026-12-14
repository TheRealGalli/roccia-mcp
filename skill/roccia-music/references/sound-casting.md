# Sound casting: choosing sounds without ears

You choose every sound yourself. The user listens to the finished track, not to lists of candidates: long castings
(minutes of drum hits or sound-design takes) waste their time and were explicitly rejected. A casting ends with ONE
sound per role and a two-line reason.

## 1. The loop for one role

1. **Define the target** in words and numbers: role, key/note, length, character ("dusty boom bap snare, hard
   hitting, 90s record"), and what it must NOT be ("gated 80s snare", "cheap toy").
2. **Gather 5-15 candidates** from several routes:
   - pack and user sounds: `sounds_search(role=..., category=..., genre=..., near_note=..., licence="free")`;
   - real instruments: `instruments_list(...)`, then `instrument_render(...)` on a short phrase (an instrument of an
     optional part that is not installed carries `install`, e.g. `sounds_install("keys")`: ask the user first);
   - synths: `synth_recipes(role=..., genre=...)`, then `synth_render(...)`; the built-in voices of
     `synth_voice(...)` need no plugin (acid303, logdrum, padsynth, wavetable, resonator, phisem);
   - built sounds: `drum_make(...)` (layers, tune, gate, drive, crest; `{"voice": "hardtekk_kick"}` layers are
     modelled drum voices), `sound_design(...)`, `fx_apply(...)`;
   - sampled from material: `sample_chop(...)` (a break or loop into a slice kit), `sample_resample(...)` (any sound
     into a playable instrument).
3. **Measure** each with `sound_analyze(...)`: pitch and tuning (cents), envelope (attack, t20, t60), crest, bands,
   width, loudness. Drop anything out of the numeric ranges below or out of tune by more than ~20 cents (or retune it).
4. **Listen with CLAP**: `sound_listen(files, describe=[positive, negative1, negative2], references=[...])`.
   - Text vs audio: good for "is it a choir / a flute / a guitar", and for catching "cheap 80s synth", "toy",
     "harsh noise". Use contrasting negatives; compare margins, not absolute scores.
   - Audio vs audio: the most reliable use. Is this kick "of the family" of good kicks (`references=` with
     known-good sounds from the pack)? Are the kit's sounds coherent with each other? Same-role similarity is
     typically 0.3-0.8, different roles 0.15-0.27.
   - Limits: CLAP cannot separate close genres (it may score phonk and Brazilian funk the same), and its descriptions of
     whole tracks are weak. Never use generic "aesthetic quality" scores: they do not punish broken audio.
5. **Try it in context** when the choice is close: a 4-8 bar loop with bass and drums, measured with `measure_mix`.
   A sound that wins alone can lose in the mix (masking, wrong band).
6. **Pick ONE**, write why (two numbers and one CLAP margin), note its licence, move on.

## 2. Numeric targets by role (starting points)

| Role | Pitch | Envelope | Other |
|---|---|---|---|
| Hard kick (tekk/hardstyle) | tail on the tonic (or the chord root) | attack <= 2 ms, -20 dB at 130-550 ms | click 1-4 kHz 3-8 ms, crest 5-8 dB, saturated tail |
| Round kick (trap, boom bap, synthwave) | 45-60 Hz body | -20 dB ~90 ms, -40 dB ~330 ms | little click, sidechain source |
| 808 | tonic, 45-110 Hz fundamental | tail falls in ~150-200 ms (bounce) | harmonics only above ~95 Hz, mono |
| Snare/clap | body 180-300 Hz | -20 dB within 90-110 ms | noise 1-4 kHz; synthwave presence 4-7 kHz |
| Hats | - | closed 30-100 ms | 5-14 kHz, off-beat accents; brightness sets the 2k+ band |
| Percussion | tuned if tonal | -20 dB within 60 ms | 1-4 kHz, light clip |
| Melodic one-shot (bell, pluck) | in key | attack <= 2 ms, -20 dB ~250 ms | no reverb inside the sample |
| Main sound | in key, tuned per note | depends; presentation note may ring | must win clearly against "cheap/toy" descriptions |
| Pads, strings, choir | in key | long | high-pass 100-150 Hz, keep 250-400 Hz under control |

## 3. Main sound casting (the one that matters most)

- Brainstorm 3-5 ideas tied to the theme (an instrument played unusually, a real sound tuned and played as an
  instrument, a synth with a strong gesture). Prefer real or physically modelled sources transformed with care.
- Build the candidates as **short phrases in context** (2-4 bars over bass and kick), not single notes.
- Score them: CLAP margin on the target description vs "cheap 80s synth", band placement (it must own 500 Hz-4 kHz
  in its moments), how it reads at low volume.
- If the user wants to be involved, this is the ONLY moment for a short audition: two or three 5-second clips,
  played in context. Otherwise pick and deliver the track.

## 4. Kits

- `drum_kit_build(spec, out_dir)` builds a coherent kit from layers. Coherence comes from one shared final chain.
- Layering: body from one source, click from another, room from a short reverb; tune the body to the key.
- Check the whole kit with `sound_listen` (audio vs audio) for coherence, and in a 4-bar loop with `measure_mix`
  (bands of the drums alone vs the genre's drop).

## 5. What to write down

For every chosen sound: role, file/ref, licence and credit, root note and tuning, the two numbers and the CLAP margin
that decided it. This goes into the delivery note ("sources and licences") and protects the release.

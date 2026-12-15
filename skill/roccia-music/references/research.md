# Research: studying references and finding free sounds

## 1. Studying a reference track (legally)

A reference teaches tempo, form, patterns, balance and loudness. **Its audio never goes into the music**: no samples,
no loops, no stems, no chops. Use it for analysis and comparison only.

### 1.1 Getting the audio
- Prefer a file the user already has. If the user wants you to fetch one from a video or streaming page, they
  decide and they do it (or explicitly ask you to); keep it outside the project folder (a temporary/cache folder),
  and delete it when the analysis is done if the user prefers.
- Keep only numbers and notes from it in the project.

### 1.2 Analysis steps
1. `reference_analyze(path, separate=False)`: tempo, key, form (sections in bars), per-section loudness, bands and
   bounce, drum patterns. `separate=True` also gives stems (drums, bass, vocals, other) with Demucs, to measure each
   part on its own (heavy: several minutes; start it with `job_start`).
2. **Tempo and slowed versions**: measure the tempo on the kick onsets of the drop, not on the intro (a pulsing bass
   can fool tempo trackers). Read the tuning offset in cents: a track detuned by -20..-35 cents (or a key two
   semitones below the original) is probably a slowed version; estimate the factor (pitch ratio = factor).
3. **Form per bar**: energy per bar in bands (sub < 80 Hz, 80-200, 200-800, 800-3k, > 3 kHz). Section changes show
   as jumps of the sub (drops), missing kick (builds/breaks), filtered highs (breaks). Count bars from the first
   downbeat. Write a table: bars, section, what happens.
4. **Patterns in 16 steps**: fold the onsets of each band over the bar (align the grid to the kick's click, not to
   its tail). Write `x...x...x..x..x.`-style patterns per element, plus the variants at phrase bars 1, 5, 8.
5. **Bass notes per bar**: the strongest low note per bar (from the bass stem if separated). Write the progression.
6. **Drop balance**: the seven bands and the bounce of each drop (`measure_compare(...)` against your mix later).
7. **Loudness**: integrated, per section, LRA. Some scenes master to -4/-6 LUFS with hard clipping: do not copy that;
   keep our target (-9/-10 LUFS) and compare balance, not loudness.
8. **The main sound**: where it appears (bars), how long, how it is introduced, what plays under it.
9. **Sounds**: describe the kick (pitch, length, click), snare (body Hz, brightness, reverb), bass (glide, octave),
   and anything special. `sound_analyze(...)` on short excerpts of the stems gives pitch and envelope.

### 1.3 Output: the reference sheet
- Base data table (BPM, key, tuning, duration, loudness).
- Form table bar by bar.
- Patterns, bass progression, drop bands and bounce.
- **"What we take"**: 5-8 lines (e.g. "8-bar blocks; build without kick ending with a 16th kick roll and a one-beat
  stop; off-beat hats; bar 8 of every phrase is an event"). And "what we change" (e.g. space for rap in the verses).

## 2. Finding free sounds

The free pack covers most needs (`sounds_search(..., licence="free")`). When it does not, search online, carefully.

### 2.1 Licence classes

| Licence | Use in released music | Redistribute the file | What to do |
|---|---|---|---|
| CC0, public domain | yes | yes | use; record the source anyway |
| CC BY 3.0/4.0 | yes, **with credit** | yes, with credit | record the exact credit line |
| CC BY-SA | yes, but derivatives may have to be share-alike | yes, same licence | avoid for music; keep as separate files if used |
| Royalty-free "use in music, do not redistribute" | yes | **no** | register as a user sample with `redistributable=false`; never put in a shared pack |
| CC BY-NC, "personal use only", "free for non-commercial", unknown | no for releases | no | do not use |

### 2.2 Verifying a licence
- Read the licence **on the official page of each file**, not on a mirror, a forum or a search snippet. Licences
  vary per file on Freesound, Wikimedia Commons and agency sites.
- "Government site" does not always mean public domain: many clips on agency pages come from third parties.
- Some "free" packs are free to use but forbid redistribution, or require credit in a specific form: record it.
- Content-ID risk: raw free sounds used as-is can be claimed by someone who registered them. Transform them, keep a
  log (source URL, author, licence, date) so a claim can be disputed.
- Register what you use with `user_samples_add(path, licence, music_use, author=..., credit=..., redistributable=...)`
  so `licence_audit(...)` can check the arrangement before export.

### 2.3 Good free sources (verify each file anyway)
- Orchestral and acoustic multisamples: VSCO 2 Community Edition (CC0), Versilian Community Sample Library (VCSL, CC0),
  Salamander Grand Piano (CC BY 3.0), jRhodes3d electric piano (CC BY 4.0), Karoryfer free instruments such as the
  Emilyguitar guitar and the Hadzi-Fia voice (CC0). Most are already in the free pack.
- Field recordings and FX: Freesound with the CC0 filter (check each file), Wikimedia Commons (per-file licence; many
  public domain), NASA audio (generally no copyright in the US), US National Park Service sound galleries (public
  domain when recorded by the NPS; check the credit).
- Impulse responses: synthetic IRs (no licence issue, any length) first; recorded CC BY 4.0 libraries (for example
  OpenAIR spaces, per-space credit line) for character.
- Do not use: chat/forum sample kits, renders of commercial ROMplers, magazine "free" packs that forbid
  redistribution, IR packs that forbid redistribution, anything ripped from records, games or videos.

## 3. Research on a theme (no reference)

- Turn the theme into sound: materials (metal, water, stone, wood, glass, electricity), actions (grip, whip, bounce,
  short-circuit, pendulum), places (cathedral, cave, harbour, forge). Each becomes a texture, a gesture or a space.
- Tune every noise to the key (measure its pitch, retune with `fx_apply(..., "tune_to", ...)`, or pass unpitched
  noise through a resonator/comb tuned to the tonic and fifth). A tuned "film" sound becomes music.
- Put gestures on the grid: a riser or a reverse must END exactly on the downbeat (`align_end` in the arrangement).

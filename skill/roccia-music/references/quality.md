# Production quality checks

Judge the result against the musical brief, the selected version and the intended playback context. Use the
genre template as a reference. An instrument list, density warning or target deviation alone never justifies
an edit. Respect the user's chosen sound, manual work, locks, master profile and delivery constraints.

## 1. Compare a change fairly

1. Identify the section and the problem. Keep the requested base intact. Mark the elements that already work.
2. Check a representative phrase, the busiest passage and its transition. Include pickups and release tails.
   Use `studio_rows` with `notes=true` to check the selected bars. Use `studio_compare` for two saved scores.
3. Preview the base and proposed edit with the same playback chain. For a questionable layer also try a temporary
   mute. If the role is needed, compare a replacement in the same slot. Never delete an original take for a test.
4. For available audio, align the passages and match playback loudness. If one passage measures 2 LU louder,
   attenuate its monitoring gain by about 2 dB for comparison. Leave the saved mix untouched. Compare the
   foreground, groove, depth and transition. Check quiet playback and mono where possible.
5. Keep the change only when it serves its stated purpose without compromising a protected decision.
   If a simpler arrangement works equally well, keep it. If evidence is limited, report what needs listening.

A score reveals timing and intended overlaps. Audio reveals how those notes, samples, effects and tails interact.
Use the appropriate evidence. Never claim an audition based on metadata or similarity scores. Render only when
the user asks for the final file. A Studio preview may omit native processing.

## 2. Arrangement and focus

- Identify what carries each section. A pulse, texture, voice, motif or combination can lead. Check what
  supports it, what answers it and what can rest. Protect vocal consonants and melodic space.
- Review actual simultaneous events. Many alternating parts can leave space. A few sustained parts can obscure
  each other. Check the harmony across chord changes, including sampled chords and pitched delays.
- For a repeated idea, compare changes in articulation, inversion, accent, register or duration. If repetition
  drives the style, preserve it. Let a musical need determine whether another voice enters.
- Check the opening, changes of section, stops and ending against the form. Silence may create contrast.
  Verify accidental gaps, clicks, cut tails and loop seams. A transition can work by removing an element.
- For an ensemble or layered timbre, check the combined gesture. Determine what each layer contributes
  at its actual gain. Shared attacks can reinforce a beat or obscure it. Compare in context.

## 3. Groove and bounce

Establish the pulse, half-time or double-time interpretation and subdivision. Check the strongest accents,
syncopation, velocity contours, pickups and note lengths. Preserve intentional pushes, delays and performed
swing. Check for quantisation or additional swing applied to an already swung source.

| Musical setting | What to check in the phrase |
|---|---|
| House or techno | Steady kick, placement of offbeats, bass release and the return of the next downbeat |
| Hardtekk or hardstyle | Tonal kick tail, offbeat bass and any overlap between successive low attacks |
| Trap or drill | Half-time backbeat, space around the vocal, 808 slides and where the low note releases |
| Boom bap or jungle | Played break, ghost notes and accent hierarchy before adding a second percussion pattern |
| Amapiano or Afrobeats | Interlocking percussion, low syncopations and the spaces between answers |
| Orchestral, ambient or picture-led music | Phrase contour, sustained harmony, cue timing and decay across cuts |

In `measure_mix`, bounce is the median across beats of the peak-to-valley difference in the 30–110 Hz
mono RMS envelope, sampled in 10 ms windows. This measures low-band dynamics. It cannot determine swing,
rhythmic interest or whether a performance feels right. Check the tempo and enough complete beats first.
A sustained bass can lower this value. Sparse hits or deep gating can raise it. A passage with little bass
offers weak evidence either way. Compare similar sections using the relevant genre's `targets.bounce`.
For a weak attack, check the note length, onset and tail before changing gain or adding ducking. Check its
recovery at the next accent. Preserve intentional overlaps.

## 4. Source and mix clarity

- Check tuning and articulation at the played pitches. For a sampled chord, identify its built-in intervals.
  Playing it as several simultaneous voices may produce unintended harmony. Test a single trigger or a
  pitched single-note source. See `guide(topic='sound-casting')`.
- Check timing against the audible onset. Leading silence, a slow sample attack or a long release can shift
  the perceived beat even with correct score timing. Inspect dry and processed versions separately.
- For a weak or harsh phrase, isolate the competing pair, mute one in the mix and inspect the same passage.
  Try an edit to note placement, length, voicing, source or level before EQ. For resonances, check whether
  the problem follows the note or stays at one frequency. Avoid blanket filters.
- For layered lows, check attack polarity, pitch motion and cancellation in mono across multiple hits.
  A timing adjustment that helps one pitch can hurt another. Try one clear bass foundation before doubling.
- For space, account for room tone in the source, send levels and delay or reverb tails. Shorten a return or
  automate it between phrases if it covers the next entry. Keep width where it survives mono playback.

## 5. Measurement and delivery

For a suspected clash, check the exact phrase before changing the arrangement. Use
`studio_diagnose(project_dir=…, version="live", bars=[start,end], tracks=[focus_id], without=[layer_id])`.
Use a saved vN or a matching live revision. Bars start at zero and exclude the end. Choose 0.4–8 seconds.
If the focus is silent, find its actual entry first. Compare the backing in the focus bands during active
50 ms frames. Negative `backing_change_db` means less competing energy after muting. Check `listen_bar`,
try a local trim or different articulation, and verify an unaffected section. Use matched gains for listening.
The default probe omits inserts, sends, buses, sidechain, tape stops and mastering. If processing can affect
the decision, repeat the same bars with `post_bus=true` before editing. Compare `focus_over_backing_db` with
`focus_over_backing_after_db`. Removing a trigger may raise both the lead and the backing. Check
`focus_change_db` and `muted_triggers`. A tail without direct notes is not a new entry.
This is a pre-master estimate with four seconds of prior context where available. Long tails, dynamics and
saturation can differ from a full pass. If a processor is unsupported, describe the limitation. Never bypass it
in the score to obtain a result. Use the complete render for final checks. Leave artistic choices to the user.

Use `studio_inspect` and `studio_diagnose` for the exact saved version before mastering. Check source
availability, printed edits, monitor settings and native plugins. Preserve the requested delivery profile.

For an available WAV, pass real section ranges to `measure_mix`. Read both measurements and flags.

- **Bands.** Energy relative to total in 20–45, 45–70, 70–110, 110–200, 200–500, 500–2000 and 2000–20000 Hz.
  Check the bass register and key when a band differs. A gap may be intentional space for a voice.
  Overlapping spectra alone cannot prove masking.
- **Dynamics.** Compare per-bar levels with the intended opening and transitions. Check whether the loudest
  hits are losing definition through limiting. Review integrated LUFS and true peak against the selected
  profile. Check the actual encoded file for overs. Roccia genre templates commonly use a −1 dBTP ceiling.
- **Stereo.** Review correlation, side energy below 150 Hz and mono fold-down loss together. Investigate the
  affected source. Phone simulations model filtered playback and cannot certify device quality.
- **Comparison.** With `measure_compare`, give `mix_section` in bars and `reference_section_s` in seconds.
  Compare equivalent passages. The comparison uses one BPM for both. When tempos differ, measure each
  passage with its own BPM before interpreting bounce.

For a requested slowed version, use a separate render and the correct `speed_factor`. Check the changed
pitch, low-end spacing, timing and ending again. Validate the final version, licences, credits, files and
reports. Summarise the main change, evidence, intentional trade-offs and what still needs the user's ears.

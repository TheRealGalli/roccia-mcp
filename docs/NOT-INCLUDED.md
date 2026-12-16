# Not included (add it yourself)

These sounds and resources were useful while developing the method but are **not** shipped, because their licence does
not allow redistribution, their provenance is unclear, or they are not ours to give away. Roccia Music works without
them. If you own them or download them yourself, register the folder with `user_samples_add` and declare its licence:
they will be used in your tracks like any other sound, they are never copied into a pack, and the licence audit tells
you before an export whether a track may be published with them.

| What | Why it is not included | How to add it yourself |
|---|---|---|
| Drum kits, sample packs and project files shared in chat / forum / Discord communities (hardtekk, montagem, uptempo, phonk kits: kicks, claps, bounce kicks, vocal chops, 808s) | no redistribution licence, unknown provenance | register your own kit folder with `user_samples_add` (licence as the kit states it; "unknown" keeps it draft-only) |
| Sounds taken from commercial ROMpler or synth-library renders (e.g. Trillium), and FX built on top of them | the library licence forbids redistributing its samples | render with your own licensed copy and register the folder; or use the free synth recipes and the pack's own kicks and lasers |
| Samples extracted from commercial songs (e.g. a bell or a hook from a released track) | copyrighted recordings | never usable in released music unless you clear them; use a free bell / synth recipe instead |
| Sounds made as deliberate imitations of a specific commercial sound | legally ours, but too close to someone else's signature sound | re-create your own variant with the synth recipes |
| Store previews and demo clips (Loopmasters and similar) | previews, not licensed sounds | reference listening only; never in the music |
| Sample-magazine "free" packs (e.g. SampleRadar / MusicRadar) | free to use in music, not to redistribute | download from the publisher, register the folder |
| Sonatina Symphonic Orchestra / Virtual Playing Orchestra choir sections | redistribution licence and original provenance unclear | download from the original page if you accept its licence; register it; the Hadzi-Fia voice (in the pack) is the free alternative |
| Voxengo impulse responses (IMreverbs), and audio whose reverb tail was made with them | the IRs may not be redistributed; to keep the pack clean we also left out our own renders processed through them | download the IRs from voxengo.com and register them as `ir`; the pack uses synthetic IRs and free IRs instead |
| Other OpenAIR impulse responses (University of York) | the pack ships 13 IRs from 10 spaces whose CC BY 4.0 notice we checked one by one; OpenAIR lets each contributor pick the licence, so the rest were not taken | download them from the OpenAIR site, check each space's licence, register them as `ir` with the credit line |
| SCC Taiko Drums (Floe port) | declared CC BY-SA 4.0, but the samples it was built from have no licence we could verify | download it from its official page if you accept that; register it with `user_samples_add` |
| Dexed / DX7 cartridges of unclear origin (e.g. the large "SynprezFM" collections found online, beyond the 32 cartridges built into Dexed), and audio rendered with them | voice banks with unknown authorship | load cartridges you own into Dexed; recipes reference only voices we authored or the cartridges built into Dexed itself (they come with Dexed in the plugin part of the package) |
| OTT (Xfer Records) and TDR Nova (Tokyo Dawn Records) | free but closed source: their licences do not allow redistribution (the five open-source plugins, Surge XT, Dexed, Odin2, CHOW Tape Model and Airwindows Consolidated, ARE included, see docs/install.md) | nothing needs them: Roccia's own multiband replaces OTT; if you want them, install them from the makers' sites (`plugins_install(["OTT"])` opens the maker's installer) |
| Operating-system text-to-speech voices | covered by the OS vendor's licence | record or synthesise your own voice, or use the CC0 voice-over one-shots in the pack |
| Recordings with an unclear or conflicting licence (e.g. a space-mission radio recording whose page says both CC BY and "all rights reserved"; files whose author is only "assumed") | in doubt, we leave it out | if you can clear it, register it with its licence |
| Any source the sound hunt could not verify (licence chain not verifiable, licence page unreachable, "personal use only", non-commercial, CC Sampling Plus, GPL samples) | does not meet the project's licence rules | check it yourself; register it with its real licence |
| Our own unreleased tracks: full-length stems and melodic loops / phrases | album material, not reusable sounds | not available; the method and the recipes re-create similar parts from the free instruments |
| Reference songs and their separated stems | copyrighted | give your own file to `reference_analyze` (analysis only, never in the music) |

Where a genre template originally used one of these, it names a free substitute from the pack (for example our
synthesised hardtekk kick and 808, real snares and claps from free libraries, the Hadzi-Fia voice instead of the
Sonatina choir, real anvils / brake drums / thunder recordings instead of commercial impact packs).

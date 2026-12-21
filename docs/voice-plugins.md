# Vocal processing in Roccia MCP V6

Claude can use the same inserts on a saved vocal lane, a backing instrument or the final mix.
The original takes stay in the project. Each approved production gets a new arrangement and render.
In Vibe Producer listen to **Render** for the processed version. The browser's live monitor excludes these offline inserts.

## Check the local setup

1. Ask for `vocal_plugins()`. The list reports file or package discovery. A successful render verifies the processor.
2. Ask for `vocal_plugins(name="ZL Equalizer 2")` for the six-band example and the accepted controls.
3. Call `vocal_produce` with the actual arrangement and lane IDs. Review the proposed changes, then repeat
   the same call with `save=true` and the returned `preview_id`. If the take or version changed, preview again.
4. Call `render` using the returned `render_args`. Check the master and the aligned pre-master stems.
   Run `vocal_meter` on the mix WAV for an independent loudness check. Give the user a matched listening comparison.

```json
{
  "arrangement_path": "progetti/demo/arrangements/v1.json",
  "voice_ids": ["voce"],
  "backing_ids": ["music"],
  "chains": {
    "voce": [
      {"effect":"highpass","params":{"hz":75}},
      {"effect":"plugin","params":{"name":"ZL Equalizer 2","bands":[
        {"hz":95,"db":-1},{"hz":270,"db":-1.5},{"hz":700,"db":0},{"hz":2100,"db":1},
        {"hz":5500,"db":0,"target_db":-3,"threshold_db":-30},{"hz":11500,"db":0.8}
      ]}},
      {"effect":"plugin","params":{"name":"ZL Compressor","ratio":2.5,"attack_ms":12}},
      {"effect":"plugin","params":{"name":"DeBess"}},
      {"effect":"plugin","params":{"name":"DragonflyPlateReverb","wet_level":8}}
    ],
    "music": [{"effect":"eq","params":{"hz":2100,"db":-1}}]
  },
  "master":"streaming",
  "master_inserts":[{"effect":"plugin","params":{"name":"ZL Compressor","ratio":1.5,"threshold_db":-14}}]
}
```

The example is a listening test. Adjust after measuring the recording. Explicit chains append to any existing
chain and replace the automatic suggestion for that lane. Read [the detailed guide](../skill/roccia-music/references/vocals.md)
for comping, effects by section, pitch and automation. Each additional VST3 runs in a fresh local child process.
A missing or incompatible active insert stops the render. Bypass it explicitly to compare versions.

## Install the additional processors

The five core plugins are still installed by the ordinary Roccia installer. They include Airwindows
Consolidated for DeBess, ADT and Density2 and CHOWTapeModel for tape saturation. Signalsmith Stretch
uses the existing python-stretch dependency. The other binaries are fetched separately from upstream.
They are outside this repository. Set ROCCIA_MUSIC_HOME to the same folder used by the server.

On Apple Silicon, run these from the checkout using the MCP Python environment. The first command previews
the download list. The second extracts only VST3 bundles from verified archives into the local voice-vst3
directory without running package installers or replacing existing bundles.

```sh
python scripts/voice_plugins_mac.py
python scripts/voice_plugins_mac.py --apply
python -m pip install --only-binary=:all: pyebur128==0.1.1
python -m pip install --only-binary=:all: --no-deps pyrnnoise==0.4.3
```

The RNNoise adapter loads only the native library in that wheel. It uses 48 kHz frames and compensates for
the tested build's two-frame delay. The separate Python CLI and its audio and plotting dependencies are unused.
If a wheel is unavailable for your platform, keep that processor bypassed. For other operating systems use
the maker's matching VST3 build in the usual plugin directory or set ROCCIA_MUSIC_VST3. Check native
availability and render a short passage first. Controls and latency can differ across versions.

| Source and tested version | Use |
|---|---|
| [ZL Equalizer 2, 1.4.2](https://github.com/ZL-Audio/ZLEqualizer/releases/tag/1.4.2) | Up to 24 static or dynamic peak bands |
| [ZL Compressor 0.6.1](https://github.com/ZL-Audio/ZLCompressor/releases/tag/0.6.1) | Dynamics on voice, backing or master |
| [Quackapella 0.1.0](https://github.com/DuckDSP/quackapella/releases/tag/v0.1.0) | Retuning, formants, harmonies and creative effects |
| [Dragonfly 3.2.10](https://github.com/michaelwillis/dragonfly-reverb/releases/tag/3.2.10) | Plate, hall, room and early reflections |
| [ChowMatrix 1.3.0](https://github.com/Chowdhury-DSP/ChowMatrix/releases/tag/v1.3.0) | Tempo-based delays, diffusion and feedback |
| [BYOD 1.3.0](https://github.com/Chowdhury-DSP/BYOD/releases/tag/v1.3.0) | Drive, factory programs and parallel blend |
| [pyrnnoise 0.4.3](https://pypi.org/project/pyrnnoise/0.4.3/) | RNNoise native noise reduction |
| [pyebur128 0.1.1](https://pypi.org/project/pyebur128/0.1.1/) | Integrated LUFS, true peak and loudness range |

"""Sound design (work package B). Ports of sounddesign_v12.py (tape stop, stutter, riser, downlifter, sub drop,
impact, drone, granular, echo throw), acqua.py (underwater), the synthetic plate/gated reverbs of the drum factory.

Two kinds of functions:
  * processors: (x: (2, n), **params) -> (2, n')         e.g. tape_stop, stutter, underwater, convolution_reverb
  * generators: (bpm, bars, note=..., source=None, **params) -> (2, n)   e.g. riser, downlifter, impact, sub_drop
All deterministic (fixed seeds), 48 kHz. Nothing here may depend on a non-free sample: generators build from noise,
oscillators, or a `source` the caller passes (any sound from the index).
"""

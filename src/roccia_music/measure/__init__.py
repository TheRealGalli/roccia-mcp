"""Objective measurements (work package A). Everything works on files or (2, n) arrays at 48 kHz.

Default band edges for "band balance" (dB of each band relative to total energy, mono sum):
    20-45, 45-70, 70-110, 110-200, 200-500, 500-2k, 2k-20k Hz
Typical drop targets from our tracks: about [-7, -5, -7, -10, -11, -10, -13] (genre templates refine this).
"Bounce": median per-beat (peak - valley) of the 30-110 Hz envelope (10 ms RMS windows). Target 16-25 dB.
"""
BANDS = [(20, 45), (45, 70), (70, 110), (110, 200), (200, 500), (500, 2000), (2000, 20000)]

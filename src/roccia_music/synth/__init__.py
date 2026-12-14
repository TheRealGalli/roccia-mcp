"""Plugin-hosted synth recipes (work package B). Port of synth_gta6.py, generalised and cross-platform.

A recipe = layers (Surge XT patch / Dexed voice / Odin2 params), each with transpose, gain, velocity scale and its
own fx chain, plus a final fx chain. Recipes are DATA: synth/recipes/*.json (shipped, CC0, ours) and
<data_dir>/recipes/*.json (user-saved).
"""

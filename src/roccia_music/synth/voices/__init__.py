"""Pure-numpy synth voices (no plugins needed). Each voice is a module with a `render(...)` function returning
float64 stereo (2, n) at core.audio.SR, plus a PRESETS dict.

- acid303: TB-303 style acid bass/lead (saw/square, 303 ladder, accent, slide). Port of Open303 (MIT).
"""

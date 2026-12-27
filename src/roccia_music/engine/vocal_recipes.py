"""Editable voice insert recipes. Discovery and parameter checks never open a project or instantiate a plugin."""
from __future__ import annotations

from copy import deepcopy

from ..core.errors import RocciaError
from . import inserts, voice_plugins

_BPM = 120
_ORDER = ("tone", "character", "space")


def _fx(effect, **params):
    return {"effect": effect, "params": params}


def _swap(number, name, **params):
    return {"number": number, "processor": name, "step": _fx("plugin", name=name, **params)}


def _recipe(role, genres, character, listen_for, tone, body, space, swap):
    return dict(role=role, genres=genres, character=character, listen_for=listen_for,
                blocks={"tone": tone, "character": [body], "space": [space]}, native_swap=swap)


# Keep the three slots disjoint. Swapping one slot for the same slot of any other
# recipe still fits the four-stage limit for an isolated Studio listening trial.
_RECIPES = {
    "intimate_lead": _recipe(
        "lead", ["acoustic", "singer-songwriter", "indie folk"], "Close, even phrases in a small room",
        "Keep breaths natural. Reduce leveling if the room comes forward between words.",
        [_fx("highpass", hz=65), _fx("deess", hz=6100, threshold_db=-27, max_db=2.5)],
        _fx("vocal_level", target_db=-21, max_gain_db=2.5, floor_db=-46, smooth_ms=240),
        _fx("reverb", room=.19, wet=.045, damping=.76, hp=260),
        _swap(2, "DeBess", intense=.21, sharp=.45, depth=.25)),
    "trap_bright": _recipe(
        "lead", ["trap", "drill", "melodic rap"], "Crisp consonants and a quiet dotted echo",
        "Check sharp S sounds and the repeat against the next line. No key or tuning is assumed.",
        [_fx("eq", hz=8200, db=1.6, q=.72), _fx("deess", hz=5400, threshold_db=-30, max_db=4.5)],
        _fx("compressor", threshold_db=-20, ratio=3, attack_ms=8, release_ms=78),
        _fx("delay", beats=.75, feedback=.19, mix=.085),
        _swap(3, "ZL Compressor", threshold_db=-20, ratio=3, attack_ms=8, release_ms=78, knee_db=5)),
    "pop_forward": _recipe(
        "lead", ["pop", "dance pop", "reggaeton"], "Clear midrange with a short, bright room",
        "Check vowels on loud notes. Reduce the presence boost before compressing harder.",
        [_fx("highpass", hz=78), _fx("eq", hz=2650, db=1.2, q=.95)],
        _fx("compressor", threshold_db=-19, ratio=2.4, attack_ms=17, release_ms=110),
        _fx("reverb", room=.36, wet=.075, damping=.43, hp=320),
        _swap(4, "DragonflyPlateReverb", dry_level=100, wet_level=7, decay_s=1.05, predelay_ms=24)),
    "phone_adlib": _recipe(
        "adlib", ["hip hop", "trap", "dancehall"], "Band-limited call and response with a short echo",
        "Use on a separate response or selected words. Leave enough low midrange for intelligibility.",
        [_fx("highpass", hz=370), _fx("lowpass", hz=3450)],
        {**_fx("saturate", drive=2.1), "mix": .4},
        _fx("delay", beats=.25, feedback=.13, mix=.14),
        _swap(3, "BYOD", program="Tube Screamer", in_gain=2, out_gain=-6, dry_wet=18)),
    "wide_doubles": _recipe(
        "double", ["pop", "rock", "rap"], "Spread a supporting take around a centered lead",
        "Fold to mono and check consonant timing. Use the actual double when one exists.",
        [_fx("highpass", hz=145), _fx("eq", hz=2600, db=-1.8, q=1.1)],
        _fx("vocal_double", delay_ms=23, cents=6, mix=.32),
        _fx("reverb", room=.33, wet=.08, damping=.63, hp=330),
        _swap(3, "ADT", a_level=.16, b_level=.14, a_delay=.42, b_delay=.57)),
    "ambient_backing": _recipe(
        "backing", ["dream pop", "ambient", "alternative R&B"], "Soft moving harmonies with a long diffuse tail",
        "Check the tail across chord changes. Skip space on an already reverberant recording.",
        [_fx("highpass", hz=175), _fx("lowpass", hz=7800)],
        _fx("chorus", rate_hz=.33, depth=.24, mix=.16),
        _fx("reverb", room=.83, wet=.21, damping=.56, hp=420),
        _swap(4, "DragonflyHallReverb", dry_level=100, early_level=5, late_level=16, decay_s=2.4, predelay_ms=36)),
    "synth_vocoder": _recipe(
        "fx", ["electro", "synth pop", "hyperpop"], "Fixed-pitch synth carrier blended with the spoken or sung line",
        "Set vocoder midi to a note in the song. Check consonants and lower the mix for a clearer dry center.",
        [_fx("highpass", hz=85), _fx("compressor", threshold_db=-21, ratio=2, attack_ms=10, release_ms=100)],
        {**_fx("vocoder", midi=48, bands=24, clarity=.7), "mix": .55},
        _fx("delay", beats=.5, feedback=.18, mix=.1),
        _swap(2, "ZL Compressor", threshold_db=-21, ratio=2, attack_ms=10, release_ms=100, knee_db=7)),
}


def _describe(key, detail):
    recipe = deepcopy(_RECIPES[key])
    blocks = recipe.pop("blocks")
    steps = [step for block in _ORDER for step in blocks[block]]
    swap = recipe.pop("native_swap")
    result = dict(id=key, available=True, **recipe)
    try:
        inserts.chain(steps, _BPM)
    except RocciaError as error:
        result.update(available=False, reason=str(error))
    if not detail:
        return result
    # Native choices are explicit one-for-one substitutions, never extra stages.
    index = swap["number"] - 1
    swap.update(replaces=steps[index]["effect"], available=False)
    if voice_plugins.locate(swap["processor"]) and result["available"]:
        try:
            inserts.chain([*steps[:index], swap["step"], *steps[index+1:]], _BPM)
            swap["available"] = True
        except RocciaError as error:
            swap["reason"] = str(error)
    return dict(**result, blocks=blocks, steps=deepcopy(steps), native_swap=swap)


def catalog(recipe, name=None):
    if name is not None:
        raise RocciaError("Choose either a processor name or a recipe")
    if recipe == "list":
        return dict(recipes=[_describe(key, False) for key in _RECIPES], validated_at_bpm=_BPM)
    if not isinstance(recipe, str) or recipe not in _RECIPES:
        raise RocciaError("Unknown vocal recipe. Call vocal_plugins(recipe='list') for IDs.")
    return dict(**_describe(recipe, True), validated_at_bpm=_BPM, block_order=list(_ORDER),
                combine="Pick at most one block per slot, concatenate in block_order. Omit space on a live room take. "
                        "A native_swap replaces one numbered stage of the original recipe only when available.",
                usage="Check takes, Auto, locks and existing processing first. Use available steps once on the selected dry lane. "
                      "Preview vocal_produce with voice_ids=[id], chains={id: steps}, duck=false, master='project', save=false. "
                      "Verify the chain at project tempo and listen before saving a new version. Keep the dry take.")

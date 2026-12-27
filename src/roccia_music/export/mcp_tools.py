from __future__ import annotations

from ..core.toolkit import tool_result
from . import deliver, midi


def register(server) -> None:
    @server.tool()
    def export_track(render_dir: str, export_dir: str, title: str, genre: str, bpm: float,
                     slowed_render_dir: str | None = None, wav: bool = True, stems: bool = False,
                     midi_file: bool = True, arrangement_path: str | None = None, daw_pack: bool = False,
                     individual_tracks: bool = False) -> dict:
        """Produce the final deliverables: MP3 320k (+ slowed version if rendered), optional WAV, stems, MIDI,
        CREDITS.txt. Runs the licence audit first and refuses sounds that cannot be distributed.
        daw_pack: also a DAW folder to finish the track in FL Studio or any DAW: numbered stems that all start at bar 1
        with the same length (they fall in time when dragged in), one MIDI with a track per part and the tempo, the
        mastered mix as reference, a portable REAPER .rpp with grouped stems and muted embedded MIDI tracks,
        and HOW TO OPEN.txt. Render with stems=true to include the audio buses.
        Set individual_tracks=true to also render each unmuted track with its own effects, before buses, sidechains,
        tape stops and mastering. Writes aligned stereo float WAVs, manifest.json and a separate REAPER session in
        DAW/Tracks. Use an empty or new export_dir and a fresh render of the saved arrangement. This can take time."""
        fmts = ("mp3", "wav") if wav else ("mp3",)
        return tool_result(deliver.export_track, render_dir, export_dir, title, genre, bpm,
                           slowed_render_dir=slowed_render_dir, formats=fmts, stems=stems, midi=midi_file,
                           arrangement=arrangement_path, daw_pack=daw_pack, individual_tracks=individual_tracks)

    @server.tool()
    def export_midi(arrangement_path: str, out_path: str, project_dir: str | None = None) -> dict:
        """Export an arrangement as a MIDI file (one track per arrangement track) to finish it in a DAW."""
        return tool_result(midi.arrangement_to_midi, arrangement_path, out_path, project_dir=project_dir)

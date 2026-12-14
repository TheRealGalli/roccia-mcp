"""Arrangement engine (work package A). Port of the original engine: JSON arrangement -> buses -> master.

Public API (contracts, see each module):
    arrangement.load(src, project_dir=None) -> dict
    arrangement.validate(arr, project_dir=None) -> {"errors": [...], "warnings": [...]}
    render.render(arr_or_path, out_dir, variant="normal", ...) -> report dict
    project.new_project(name, parent_dir, ...) -> dict
"""

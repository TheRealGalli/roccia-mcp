"""Session-wide test setup.

The per-folder conftests give every test a private, empty data dir (ROCCIA_MUSIC_HOME). The free plugins that come with
the package live inside the real data dir (core.paths.plugins_dir()), so pin their location first: tests marked
`plugins` then use the plugins installed on this computer, and nothing is created in the user's data dir here."""
import os
from pathlib import Path

from platformdirs import user_data_dir

os.environ.setdefault("ROCCIA_MUSIC_PLUGINS", str(Path(os.environ.get("ROCCIA_MUSIC_HOME")
                                                       or user_data_dir("roccia-music", appauthor=False)) / "plugins"))

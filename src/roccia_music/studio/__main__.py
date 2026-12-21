"""Development entry: `python -m roccia_music.studio [--folder PATH] [--port 8765] [--no-open]`
(same as `roccia-mcp studio`)."""
from __future__ import annotations

import argparse
import logging
import sys

from .config import DEFAULT_PORT
from .server import cli_main


def main(argv: list[str] | None = None) -> int:
    p = argparse.ArgumentParser(prog="python -m roccia_music.studio", description="Roccia Studio (local server)")
    p.add_argument("--folder", help="the studio folder (default: the saved one, else ~/Desktop/Roccia Studio)")
    p.add_argument("--port", type=int, default=DEFAULT_PORT, help="first port to try (the next free one if busy)")
    p.add_argument("--no-open", action="store_true", help="do not open the browser")
    p.add_argument("-v", "--verbose", action="store_true", help="log every request on stderr")
    a = p.parse_args(argv)
    logging.basicConfig(level=logging.DEBUG if a.verbose else logging.WARNING, stream=sys.stderr,
                        format="%(asctime)s %(levelname)s %(message)s")
    return cli_main(folder=a.folder, port=a.port, open_browser=not a.no_open)


if __name__ == "__main__":
    sys.exit(main())

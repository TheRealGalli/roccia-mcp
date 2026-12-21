"""GitHub Pages receives only the browser client and its notices."""
import subprocess
import sys
from pathlib import Path


def test_portal_bundle(tmp_path):
    scripts = Path(__file__).resolve().parents[2] / "scripts"
    subprocess.run([sys.executable, "-c", "import build_pages as p, sys; p.build(p.Path(sys.argv[1]))",
                    str(tmp_path / "site")], cwd=scripts, check=True)
    site = tmp_path / "site"
    assert {item.name for item in site.iterdir()} == {"index.html", "LICENSE.txt", "NOTICE.txt", ".nojekyll"}
    html = (site / "index.html").read_text(encoding="utf-8")
    assert 'name="roccia-portal"' in html
    assert "connect-src 'none'" in html
    assert 'import "loops/entry.js"' in html
    assert 'src="js/' not in html
    assert str(scripts.parent) not in html

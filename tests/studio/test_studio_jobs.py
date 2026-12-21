"""Roccia Studio job queue (contract §5 Job): one job at a time, states, errors, heavy lock. Fake job functions only:
nothing renders. The heavy lock is tested on a private lock file, never the machine's shared one."""
import os
import sys
import tempfile
import threading
import time
from pathlib import Path

_SRC = Path(__file__).resolve().parents[2] / "src"
if str(_SRC) not in sys.path:
    sys.path.insert(0, str(_SRC))

os.environ["ROCCIA_STUDIO_CONFIG_DIR"] = tempfile.mkdtemp(prefix="roccia-studio-cfg-")
os.environ.pop("ROCCIA_STUDIO_DIR", None)

from roccia_music.studio.jobs import JobQueue  # noqa: E402

KEYS = {"id", "tipo", "p", "stato", "inizio", "fine", "risultato", "errore"}


def test_fake_job_states_and_result():
    q = JobQueue()
    gate = threading.Event()

    def slow():
        gate.wait(5)
        return {"file": "parts/x.wav"}
    j = q.submit("scolpisci", "progetti/a", slow)
    assert KEYS <= set(j) and j["stato"] == "in coda" and j["tipo"] == "scolpisci" and j["p"] == "progetti/a"
    for _ in range(100):
        if q.get(j["id"])["stato"] == "in corso":
            break
        time.sleep(0.01)
    assert q.get(j["id"])["stato"] == "in corso" and q.get(j["id"])["inizio"]
    gate.set()
    q.wait(5)
    done = q.get(j["id"])
    assert done["stato"] == "fatto" and done["risultato"] == {"file": "parts/x.wav"} and done["fine"] and done["errore"] is None


def test_one_job_at_a_time_in_order():
    q = JobQueue()
    running, peak, order = [0], [0], []
    lock = threading.Lock()

    def job(n):
        def fn():
            with lock:
                running[0] += 1
                peak[0] = max(peak[0], running[0])
            time.sleep(0.03)
            order.append(n)
            with lock:
                running[0] -= 1
            return n
        return fn
    ids = [q.submit("render", "p", job(n))["id"] for n in range(5)]
    q.wait(10)
    assert peak[0] == 1 and order == [0, 1, 2, 3, 4]
    assert [j["id"] for j in q.list()] == list(reversed(ids))           # newest first


def test_failed_job_does_not_stop_the_queue():
    seen = []
    q = JobQueue(on_done=lambda job: seen.append(job["stato"]), scrub=lambda s: s.replace("/Users/someone", "~"))

    def bad():
        raise ValueError("file not found: /Users/someone/x.wav")
    a = q.submit("render", "p", bad)
    b = q.submit("render", "p", lambda: "ok")
    q.wait(5)
    ja, jb = q.get(a["id"]), q.get(b["id"])
    assert ja["stato"] == "errore" and ja["errore"] == "file not found: ~/x.wav" and ja["risultato"] is None
    assert jb["stato"] == "fatto" and jb["risultato"] == "ok"
    assert seen == ["errore", "fatto"]


def test_heavy_job_takes_the_lock():
    """heavy=True runs inside lock.heavy_job: a job waits while another holder (here: this test) has the lock."""
    old = {k: os.environ.get(k) for k in ("ROCCIA_MUSIC_NO_LOCK", "ROCCIA_MUSIC_LOCK")}
    os.environ.pop("ROCCIA_MUSIC_NO_LOCK", None)
    os.environ["ROCCIA_MUSIC_LOCK"] = os.path.join(tempfile.mkdtemp(prefix="roccia-lock-"), "heavy.lock")
    try:
        from roccia_music.lock import heavy_job
        q = JobQueue()
        ran = threading.Event()
        holder_ready, release = threading.Event(), threading.Event()

        def hold():
            with heavy_job("test-holder"):
                holder_ready.set()
                release.wait(5)
        t = threading.Thread(target=hold)
        t.start()
        holder_ready.wait(5)
        j = q.submit("render", "p", ran.set, heavy=True, label="fake")
        time.sleep(0.8)
        assert not ran.is_set() and q.get(j["id"])["stato"] == "in corso"   # waiting for the lock
        release.set()
        t.join(5)
        q.wait(5)
        assert ran.is_set() and q.get(j["id"])["stato"] == "fatto"
    finally:
        for k, v in old.items():
            if v is None:
                os.environ.pop(k, None)
            else:
                os.environ[k] = v


def test_keeps_only_recent_finished_jobs():
    q = JobQueue(keep=3)
    for i in range(6):
        q.submit("render", "p", lambda i=i: i)
        q.wait(5)
    assert len(q.list()) <= 4


if __name__ == "__main__":
    import traceback
    tests = [(n, f) for n, f in list(globals().items()) if n.startswith("test_") and callable(f)]
    failed = []
    t0 = time.time()
    for name, fn in tests:
        try:
            fn()
            print(f"ok    {name}")
        except Exception:
            failed.append(name)
            print(f"FAIL  {name}")
            traceback.print_exc()
    print(f"\n{len(tests) - len(failed)} passed, {len(failed)} failed ({time.time() - t0:.1f} s)")
    sys.exit(1 if failed else 0)

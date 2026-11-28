"""Bounded background work for optional model enrichment of interactive feeds."""

import logging
import threading
import time
from collections import OrderedDict
from collections.abc import Callable

_lock = threading.Lock()
_running: set[tuple[str, str]] = set()
_recent: OrderedDict[tuple[str, str], float] = OrderedDict()
logger = logging.getLogger(__name__)


def submit(kind: str, key: str, work: Callable[[], object]) -> bool:
    """Return whether the caller should poll for this result."""
    job = (kind, key)
    with _lock:
        if job in _running:
            return True
        if time.monotonic() < _recent.get(job, 0):
            return False
        if sum(active[0] == kind for active in _running) >= 2:
            return False
        _running.add(job)

    def run():
        try:
            work()
        except Exception:
            logger.exception("Не удалось уточнить ленту (%s)", kind)
        finally:
            with _lock:
                _running.remove(job)
                _recent[job] = time.monotonic() + 120
                _recent.move_to_end(job)
                if len(_recent) > 512:
                    _recent.popitem(last=False)

    threading.Thread(target=run, daemon=True, name=f"feed-{kind}").start()
    return True

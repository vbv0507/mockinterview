from math import ceil
from threading import Lock
import time


class InMemoryRateLimiter:
    def __init__(self, limit: int, window_seconds: int) -> None:
        self.limit = limit
        self.window_seconds = window_seconds
        self._windows: dict[str, tuple[float, int]] = {}
        self._lock = Lock()
        self._last_cleanup = 0.0

    def retry_after(self, client_ip: str, now: float | None = None) -> int:
        current_time = time.monotonic() if now is None else now

        with self._lock:
            window_start, request_count = self._windows.get(
                client_ip, (current_time, 0)
            )
            if current_time - window_start >= self.window_seconds:
                window_start, request_count = current_time, 0

            if request_count >= self.limit:
                return max(
                    1,
                    ceil(window_start + self.window_seconds - current_time),
                )

            self._windows[client_ip] = (window_start, request_count + 1)
            self._remove_expired_windows(current_time)
            return 0

    def _remove_expired_windows(self, now: float) -> None:
        if now - self._last_cleanup < self.window_seconds:
            return

        expired_ips = [
            ip
            for ip, (window_start, _) in self._windows.items()
            if now - window_start >= self.window_seconds
        ]
        for ip in expired_ips:
            del self._windows[ip]
        self._last_cleanup = now

"""Per-worker process accounting. Record platform and missing coverage explicitly."""

import os
import time


def _windows():
    import ctypes as c
    from ctypes import wintypes as w

    class Counters(c.Structure):
        _fields_ = [("size", w.DWORD), ("faults", w.DWORD)] + [
            (n, c.c_size_t)
            for n in ("peak", "current", "pp", "cp", "pn", "cn", "file", "file_peak")
        ]

    kernel = c.WinDLL("kernel32", use_last_error=True)
    kernel.CreateJobObjectW.restype = w.HANDLE
    kernel.GetCurrentProcess.restype = w.HANDLE
    proc = w.HANDLE(kernel.GetCurrentProcess())
    job = w.HANDLE(kernel.CreateJobObjectW(None, None))
    assigned = bool(job and kernel.AssignProcessToJobObject(job, proc))

    def read():
        result = {"job_cpu_ms": None, "job_peak_commit": None, "peak_rss": None}
        info = Counters()
        info.size = c.sizeof(info)
        if kernel.K32GetProcessMemoryInfo(proc, c.byref(info), info.size):
            result["peak_rss"] = info.peak
        if assigned:
            # JOBOBJECT_BASIC_ACCOUNTING_INFORMATION starts with user and kernel time.
            totals = (c.c_longlong * 6)()
            if kernel.QueryInformationJobObject(
                job, 1, c.byref(totals), c.sizeof(totals), None
            ):
                result["job_cpu_ms"] = (totals[0] + totals[1]) / 10_000
            # The last member of JOBOBJECT_EXTENDED_LIMIT_INFORMATION is
            # PeakJobMemoryUsed, including completed child parser processes.
            # Windows requires the exact extended structure size (144 or 112).
            buf = (c.c_size_t * (18 if c.sizeof(c.c_size_t) == 8 else 28))()
            length = w.DWORD()
            if kernel.QueryInformationJobObject(
                job, 9, c.byref(buf), c.sizeof(buf), c.byref(length)
            ):
                result["job_peak_commit"] = buf[
                    length.value // c.sizeof(c.c_size_t) - 1
                ]
        return result

    return read


def meter():
    started = time.perf_counter()
    system = _windows() if os.name == "nt" else None

    def measure():
        if system:
            stats = system()
        else:
            import resource
            import sys

            own = resource.getrusage(resource.RUSAGE_SELF)
            kids = resource.getrusage(resource.RUSAGE_CHILDREN)
            stats = {
                "peak_rss": own.ru_maxrss * (1 if sys.platform == "darwin" else 1024),
                "job_cpu_ms": (time.process_time() + kids.ru_utime + kids.ru_stime)
                * 1000,
                "job_peak_commit": None,
            }
        return dict(
            stats,
            worker_cpu_ms=time.process_time() * 1000,
            wall_ms=(time.perf_counter() - started) * 1000,
        )

    return measure

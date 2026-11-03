"""Own the complete Windows parser process tree, including venv redirectors.

The caller creates a suspended process, assigns it before any child can start,
then resumes its initial thread. Closing the job also terminates all descendants.
"""

import ctypes as c
import sys
import time
from ctypes import wintypes as w


def last_error():
    if sys.platform == "win32":
        return c.get_last_error()
    raise OSError("Windows process jobs are unavailable on this platform")


def kernel_library():
    if sys.platform == "win32":
        return c.WinDLL("kernel32", use_last_error=True)
    raise OSError("Windows process jobs are unavailable on this platform")


class Basic(c.Structure):
    _fields_ = [
        ("process_time", c.c_int64),
        ("job_time", c.c_int64),
        ("flags", w.DWORD),
        ("min_ws", c.c_size_t),
        ("max_ws", c.c_size_t),
        ("active", w.DWORD),
        ("affinity", c.c_size_t),
        ("priority", w.DWORD),
        ("scheduling", w.DWORD),
    ]


class IO(c.Structure):
    _fields_ = [(name, c.c_uint64) for name in ("ro", "wo", "oo", "rb", "wb", "ob")]


class Extended(c.Structure):
    _fields_ = [
        ("basic", Basic),
        ("io", IO),
        ("process_memory", c.c_size_t),
        ("job_memory", c.c_size_t),
        ("peak_process", c.c_size_t),
        ("peak_job", c.c_size_t),
    ]


class ThreadEntry(c.Structure):
    _fields_ = [
        ("size", w.DWORD),
        ("usage", w.DWORD),
        ("thread_id", w.DWORD),
        ("process_id", w.DWORD),
        ("base_priority", w.LONG),
        ("delta_priority", w.LONG),
        ("flags", w.DWORD),
    ]


class Accounting(c.Structure):
    _fields_ = [
        (name, c.c_int64) for name in ("user", "kernel", "period_user", "period_kernel")
    ] + [(name, w.DWORD) for name in ("faults", "total", "active", "terminated")]


class WindowsJob:
    def __init__(self):
        self.kernel = k = kernel_library()
        for name, args, result in (
            ("CreateJobObjectW", [c.c_void_p, w.LPCWSTR], w.HANDLE),
            (
                "SetInformationJobObject",
                [w.HANDLE, c.c_int, c.c_void_p, w.DWORD],
                w.BOOL,
            ),
            (
                "QueryInformationJobObject",
                [w.HANDLE, c.c_int, c.c_void_p, w.DWORD, c.c_void_p],
                w.BOOL,
            ),
            ("AssignProcessToJobObject", [w.HANDLE, w.HANDLE], w.BOOL),
            ("TerminateJobObject", [w.HANDLE, w.UINT], w.BOOL),
            ("CloseHandle", [w.HANDLE], w.BOOL),
            ("CreateToolhelp32Snapshot", [w.DWORD, w.DWORD], w.HANDLE),
            ("Thread32First", [w.HANDLE, c.POINTER(ThreadEntry)], w.BOOL),
            ("Thread32Next", [w.HANDLE, c.POINTER(ThreadEntry)], w.BOOL),
            ("OpenThread", [w.DWORD, w.BOOL, w.DWORD], w.HANDLE),
            ("ResumeThread", [w.HANDLE], w.DWORD),
        ):
            function = getattr(k, name)
            function.argtypes, function.restype = args, result
        self.handle = k.CreateJobObjectW(None, None)
        if not self.handle:
            raise OSError(last_error(), "Could not create parser job")
        info = Extended()
        info.basic.flags = 0x2000  # JOB_OBJECT_LIMIT_KILL_ON_JOB_CLOSE
        if not k.SetInformationJobObject(self.handle, 9, c.byref(info), c.sizeof(info)):
            self.close()
            raise OSError(last_error(), "Could not configure parser job")

    def bind_and_resume(self, process):
        k = self.kernel
        if not k.AssignProcessToJobObject(self.handle, int(process._handle)):
            raise OSError(last_error(), "Could not assign parser job")
        snapshot = k.CreateToolhelp32Snapshot(0x4, 0)  # TH32CS_SNAPTHREAD
        if snapshot == c.c_void_p(-1).value:
            raise OSError(last_error(), "Could not inspect suspended parser")
        try:
            entry = ThreadEntry()
            entry.size = c.sizeof(entry)
            available = k.Thread32First(snapshot, c.byref(entry))
            while available:
                if entry.process_id == process.pid:
                    thread = k.OpenThread(
                        0x2, False, entry.thread_id
                    )  # THREAD_SUSPEND_RESUME
                    if not thread:
                        raise OSError(last_error(), "Could not open parser thread")
                    try:
                        if k.ResumeThread(thread) == 0xFFFFFFFF:
                            raise OSError(last_error(), "Could not resume parser")
                        return
                    finally:
                        k.CloseHandle(thread)
                available = k.Thread32Next(snapshot, c.byref(entry))
            raise OSError("Suspended parser thread is missing")
        finally:
            k.CloseHandle(snapshot)

    def terminate(self):
        if self.handle and not self.kernel.TerminateJobObject(self.handle, 1):
            raise OSError(last_error(), "Could not terminate parser job")

    def wait_empty(self):
        info = Accounting()
        while True:
            if not self.kernel.QueryInformationJobObject(
                self.handle, 1, c.byref(info), c.sizeof(info), None
            ):
                raise OSError(last_error(), "Could not verify parser job exit")
            if not info.active:
                return
            time.sleep(0.005)

    def close(self):
        if self.handle:
            self.kernel.CloseHandle(self.handle)
            self.handle = None

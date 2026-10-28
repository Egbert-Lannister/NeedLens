"""Windows persistent-process comparison; no network or business database access.
Run from repository root: python scripts/benchmark-document-extraction.py
"""
import ctypes
from datetime import datetime, timezone
from ctypes import wintypes
import hashlib
import importlib.util
import json
import math
from pathlib import Path
import platform
import queue
import statistics
import subprocess
import sys
import tempfile
import threading
import time

ROOT = Path(__file__).resolve().parents[1]
CORPUS = ROOT / "docs/artifacts/extraction-corpus"


def python_worker():
    spec = importlib.util.spec_from_file_location("extract", ROOT / "sidecars/document-extract/extract.py")
    module = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(module)
    print(json.dumps({"ready": True}), flush=True)
    for line in sys.stdin:
        try:
            request = json.loads(line)
            if not isinstance(request.get("html"), str):
                raise ValueError("Expected html")
            result = module.extract(request["html"])
            print(json.dumps(result, ensure_ascii=False), flush=True)
        except Exception:
            print(json.dumps({"error": "invalid_input"}), flush=True)


class Memory(ctypes.Structure):
    _fields_ = [("cb", wintypes.DWORD), ("PageFaultCount", wintypes.DWORD)] + [
        (name, ctypes.c_size_t) for name in ["PeakWorkingSetSize", "WorkingSetSize", "QuotaPeakPagedPoolUsage", "QuotaPagedPoolUsage", "QuotaPeakNonPagedPoolUsage", "QuotaNonPagedPoolUsage", "PagefileUsage", "PeakPagefileUsage"]]


def peak_memory(pid):
    kernel = ctypes.WinDLL("kernel32", use_last_error=True)
    psapi = ctypes.WinDLL("psapi", use_last_error=True)
    kernel.OpenProcess.argtypes = [wintypes.DWORD, wintypes.BOOL, wintypes.DWORD]
    kernel.OpenProcess.restype = wintypes.HANDLE
    kernel.CloseHandle.argtypes = [wintypes.HANDLE]
    psapi.GetProcessMemoryInfo.argtypes = [wintypes.HANDLE, ctypes.POINTER(Memory), wintypes.DWORD]
    handle = kernel.OpenProcess(0x0400 | 0x0010, False, pid)
    if not handle:
        raise ctypes.WinError(ctypes.get_last_error())
    try:
        counters = Memory(); counters.cb = ctypes.sizeof(counters)
        if not psapi.GetProcessMemoryInfo(handle, ctypes.byref(counters), counters.cb):
            raise ctypes.WinError(ctypes.get_last_error())
        return {"peakWorkingSetBytes": counters.PeakWorkingSetSize, "workingSetBytes": counters.WorkingSetSize}
    finally:
        kernel.CloseHandle(handle)


def trial(command, materials):
    started = time.perf_counter()
    child = subprocess.Popen(command, stdin=subprocess.PIPE, stdout=subprocess.PIPE, encoding="utf-8", cwd=ROOT)
    responses = queue.Queue()
    def reader():
        for line in child.stdout:
            responses.put(line)
        responses.put(None)
    threading.Thread(target=reader, daemon=True).start()
    def receive():
        line = responses.get(timeout=30)
        if line is None:
            raise RuntimeError("Worker exited unexpectedly")
        return json.loads(line)
    def request(payload):
        child.stdin.write(json.dumps(payload, ensure_ascii=False) + "\n"); child.stdin.flush()
        return receive()
    try:
        assert receive() == {"ready": True}
        startup_ms = (time.perf_counter() - started) * 1000
        baseline = peak_memory(child.pid)
        expected = {}
        for _ in range(3):
            for name, html in materials:
                result = request({"html": html})
                assert isinstance(result.get("content"), str) and result["content"]
                expected[name] = hashlib.sha256(json.dumps(result, sort_keys=True, ensure_ascii=False).encode()).hexdigest()
        latencies = []
        began = time.perf_counter()
        for _ in range(20):
            for name, html in materials:
                t = time.perf_counter(); result = request({"html": html})
                latencies.append((time.perf_counter() - t) * 1000)
                assert hashlib.sha256(json.dumps(result, sort_keys=True, ensure_ascii=False).encode()).hexdigest() == expected[name]
        elapsed = time.perf_counter() - began
        memory = peak_memory(child.pid)
        assert request({"html": None}).get("error")
        assert request({"html": materials[0][1]}).get("content")
        ordered = sorted(latencies)
        return {"startupMs": startup_ms, "requests": len(latencies), "elapsedSeconds": elapsed,
                "documentsPerSecond": len(latencies) / elapsed, "medianMs": statistics.median(latencies),
                "p95Ms": ordered[math.ceil(len(ordered) * .95) - 1], "baseline": baseline,
                "afterLoad": memory, "invalidRequestRecovery": True, "outputHashes": expected}
    finally:
        child.stdin.close()
        try:
            child.wait(timeout=5)
        except subprocess.TimeoutExpired:
            child.kill(); child.wait()
        child.stdout.close()


def main():
    if sys.platform != "win32":
        raise RuntimeError("This benchmark uses Windows OS peak working-set counters")
    manifest = json.loads((CORPUS / "manifest.json").read_text(encoding="utf-8"))
    materials = []
    for entry in manifest:
        if entry.get("kind") == "derived":
            continue
        raw = (CORPUS / (entry["name"] + ".html")).read_bytes()
        assert hashlib.sha256(raw).hexdigest() == entry["sha256"]
        materials.append((entry["name"], raw.decode("utf-8")))
    with tempfile.TemporaryDirectory(prefix="extraction-benchmark-") as folder:
        module = Path(folder) / "extract.mjs"
        compiler = "const fs=require('fs'),ts=require('typescript'); fs.writeFileSync(process.argv[1],ts.transpileModule(fs.readFileSync('src/lib/discovery/html-extract.ts','utf8'),{compilerOptions:{target:ts.ScriptTarget.ES2022,module:ts.ModuleKind.ES2022}}).outputText)"
        subprocess.run(["node", "-e", compiler, str(module)], cwd=ROOT, check=True)
        worker = Path(folder) / "worker.mjs"
        worker.write_text('''import {extractFromHtml} from './extract.mjs';
import {createInterface} from 'node:readline';
console.log(JSON.stringify({ready:true}));
for await (const line of createInterface({input:process.stdin})) {
 try {const r=JSON.parse(line); if(typeof r.html!=="string") throw Error(); console.log(JSON.stringify(extractFromHtml(r.html)));}
 catch {console.log(JSON.stringify({error:"invalid_input"}));}
}
''', encoding="utf-8")
        commands = {"ts": ["node", str(worker)], "python": [sys.executable, str(Path(__file__).resolve()), "--worker"]}
        runs = {"ts": [], "python": []}
        for repetition in range(3):
            for name in (["ts", "python"] if repetition % 2 == 0 else ["python", "ts"]):
                runs[name].append(trial(commands[name], materials))
        report = {"capturedAt": datetime.now(timezone.utc).isoformat(), "platform": platform.platform(), "python": sys.version, "node": subprocess.check_output(["node", "--version"], text=True).strip(),
                  "method": "3 fresh-process trials per runtime, alternating order; 3 warmup corpus cycles then 20 measured cycles, concurrency=1. JSON-lines IPC and full output serialization included. Compilation excluded. OS peak working set includes startup/runtime; not incremental parser allocation. No HTTP, network, DB or model calls.",
                  "sourceSha256": {p: hashlib.sha256((ROOT / p).read_bytes()).hexdigest() for p in ["src/lib/discovery/html-extract.ts", "sidecars/document-extract/extract.py", "scripts/benchmark-document-extraction.py"]},
                  "manifestSha256": hashlib.sha256((CORPUS / "manifest.json").read_bytes()).hexdigest(), "materials": [n for n, _ in materials], "runs": runs}
        (CORPUS / "persistent-benchmark.json").write_text(json.dumps(report, indent=2), encoding="utf-8")
        for name, values in runs.items():
            print(name, json.dumps({"medianDocsPerSecond": statistics.median(v["documentsPerSecond"] for v in values), "peakMiB": max(v["afterLoad"]["peakWorkingSetBytes"] for v in values) / 1048576, "medianP95Ms": statistics.median(v["p95Ms"] for v in values)}))


if __name__ == "__main__":
    sys.stdin.reconfigure(encoding="utf-8"); sys.stdout.reconfigure(encoding="utf-8")
    if "--worker" in sys.argv:
        python_worker()
    else:
        main()

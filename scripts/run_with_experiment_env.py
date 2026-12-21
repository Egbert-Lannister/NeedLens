"""Load a local env file without printing secrets, then launch an experiment.

Overrides affect the child process only; the env file is never modified.
"""

import argparse
import os
import re
import subprocess
import sys
from pathlib import Path


def load_env(path):
    for number, line in enumerate(Path(path).read_text(encoding="utf-8-sig").splitlines(), 1):
        line = line.strip()
        if not line or line.startswith("#"):
            continue
        line = line.removeprefix("export ")
        key, separator, value = line.partition("=")
        key, value = key.strip(), value.strip()
        if not separator or not re.fullmatch(r"[A-Za-z_][A-Za-z0-9_]*", key):
            raise ValueError(f"Invalid environment assignment at line {number}")
        if len(value) >= 2 and value[0] == value[-1] and value[0] in "\"'":
            value = value[1:-1]
        else:
            value = value.split(" #", 1)[0].rstrip()
        os.environ.setdefault(key, value)


def main():
    parser = argparse.ArgumentParser()
    parser.add_argument("--env", type=Path, required=True)
    parser.add_argument("--model")
    parser.add_argument("--search-provider")
    parser.add_argument("script", type=Path)
    args, remaining = parser.parse_known_args()
    load_env(args.env)
    if args.model:
        prefix = "DEEPSEEK" if os.environ.get("AI_PROVIDER") == "deepseek" else "OPENAI"
        os.environ[prefix + "_MODEL"] = args.model
    if args.search_provider:
        os.environ["WEB_SEARCH_PROVIDER"] = args.search_provider
    os.environ["PYTHONIOENCODING"] = "utf-8"
    os.environ["PYTHONUTF8"] = "1"
    # Scripts can import the local application without relying on site paths.
    os.environ["PYTHONPATH"] = str(Path(__file__).resolve().parents[1])
    result = subprocess.run([sys.executable, str(args.script), *remaining], check=False)
    raise SystemExit(result.returncode)


if __name__ == "__main__":
    main()

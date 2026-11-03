import subprocess
import sys


def main():
    subprocess.run([sys.executable, "-m", "need2code.cli", "init-db"], check=True)
    subprocess.run(
        [sys.executable, "-m", "need2code.cli", "collect-static"], check=True
    )
    # No shell and no detached worker. The ASGI process remains foreground.
    from .cli import main as cli

    sys.argv = [sys.argv[0], "serve", "--host", "0.0.0.0", "--port", "8000"]
    cli()


if __name__ == "__main__":
    main()

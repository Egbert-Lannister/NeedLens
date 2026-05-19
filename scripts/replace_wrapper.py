import pathlib
TAG = "div"
root = pathlib.Path(r"WORKSPACE\Need2Code\src")
for path in root.rglob("*.tsx"):
    try:
        text = path.read_text(encoding="utf-8")
    except UnicodeDecodeError:
        text = path.read_text(encoding="utf-8-sig", errors="replace")
    if "WRAPPER" in text:
        path.write_text(text.replace("WRAPPER", TAG), encoding="utf-8")
        print("fixed", path)

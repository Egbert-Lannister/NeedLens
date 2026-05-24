import pathlib
root = pathlib.Path(r"WORKSPACE\Need2Code\src")
for p in root.rglob("*.tsx"):
    t = p.read_text(encoding="utf-8")
    if "<motion" in t or "</motion>" in t:
        t = t.replace("<motion", "<div").replace("</motion>", "</div>")
        p.write_text(t, encoding="utf-8")
        print("fixed", p)

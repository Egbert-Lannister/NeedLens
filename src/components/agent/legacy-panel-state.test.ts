/** Offline client selection regressions. No React DOM/browser or backend acceptance claim. */
import { describe, expect, it } from "vitest";
import { asLegacyRun, selectedLegacyRun, createLegacySelection, updateRunHistory } from "./legacy-panel-state";

const legacy = (id = "legacy-1") => ({ id, engine_version: 1, objective: "Synthetic legacy run", status: "completed", current_stage: "completed", result: null, error: null, steps: [] });
const history = () => [{ id: "newest-v3", engine_version: 3, objective: "Synthetic newest v3", status: "completed" }, { id: "newer-v2", engine_version: 2, objective: "Synthetic v2", status: "completed" }, legacy()];

describe("legacy-only history selection", () => {
  it("reproduces mixed history without allowing v3 without steps into the legacy panel", () => {
    const rows = history();
    expect(selectedLegacyRun(rows, "legacy-1")).toMatchObject({ id: "legacy-1", engine_version: 1, steps: [] });
    expect(selectedLegacyRun(rows, "newest-v3")).toBeNull();
    expect(selectedLegacyRun(rows, "newer-v2")).toBeNull();
    expect(asLegacyRun(rows[0])).toBeNull();
  });
  it.each([undefined, ""])("New research (%s) stays blank despite legacy and newer engine history", selectedId => {
    expect(selectedLegacyRun(history(), selectedId)).toBeNull();
    expect(selectedLegacyRun([legacy()], selectedId)).toBeNull();
  });
  it("never falls back when a selected old ID is missing, changed-engine or malformed", () => {
    expect(selectedLegacyRun(history(), "deleted")).toBeNull();
    expect(selectedLegacyRun([{ ...legacy(), engine_version: 3 }, legacy("other")], "legacy-1")).toBeNull();
    expect(selectedLegacyRun([{ id: "missing-fields" }, legacy()], "missing-fields")).toBeNull();
    for (const rows of [undefined, null, {}, "invalid"]) expect(selectedLegacyRun(rows, "legacy-1")).toBeNull();
  });
  it("supports omitted legacy engine and absent historical steps without inventing progress", () => {
    const old = { ...legacy(), engine_version: undefined, steps: undefined }, before = structuredClone(old);
    expect(asLegacyRun(old)).toMatchObject({ engine_version: 1, steps: [] });
    expect(old).toEqual(before);
  });
  it.each([2, 3, 0, -1, 99, "1", null])("rejects explicit nonlegacy version %s even if legacy-shaped steps exist", version => {
    expect(asLegacyRun({ ...legacy(), engine_version: version })).toBeNull();
  });
  it("rejects wrong-ID responses, malformed steps and missing identity before advance can use them", () => {
    expect(asLegacyRun(legacy(), "other")).toBeNull();
    for (const steps of [null, {}, "steps", [null], [{ id: "partial" }]]) expect(asLegacyRun({ ...legacy(), steps })).toBeNull();
    for (const value of [null, undefined, {}, { ...legacy(), id: "" }]) expect(asLegacyRun(value)).toBeNull();
  });
});

describe("selection and parent history synchronization", () => {
  it("rejects older reads after switching to New research, including a same-ID reopen", () => {
    const selection = createLegacySelection("legacy-1"), oldRead = selection.beginRead();
    selection.select(undefined); expect(selection.accepts(oldRead)).toBe(false);
    selection.select("legacy-1"); expect(selection.accepts(oldRead)).toBe(false);
    expect(selection.accepts(selection.beginRead())).toBe(true);
  });
  it("newest read wins while successful advance invalidates pending reads but not its operation", () => {
    const selection = createLegacySelection("legacy-1"), operation = selection.capture(), earlier = selection.beginRead(), later = selection.beginRead();
    expect(selection.accepts(earlier)).toBe(false); expect(selection.accepts(later)).toBe(true);
    selection.invalidateReads();
    expect(selection.accepts(later)).toBe(false); expect(selection.accepts(operation)).toBe(true);
  });
  it("rejects in-flight results after an unmount, rather than selecting history in another panel", () => {
    const selection = createLegacySelection("legacy-1"), operation = selection.capture(), read = selection.beginRead();
    selection.invalidate();
    expect(selection.accepts(operation)).toBe(false); expect(selection.accepts(read)).toBe(false);
  });
  it("only a valid legacy creation response updates parent history and becomes the selected run", () => {
    const previous = history(), before = structuredClone(previous), selection = createLegacySelection();
    const created = asLegacyRun({ ...legacy("created-legacy"), status: "pending" });
    expect(created).not.toBeNull();
    const next = updateRunHistory(previous, created!); selection.select(created!.id);
    expect(next[0]).toMatchObject({ id: "created-legacy", engine_version: 1, status: "pending" });
    expect(selection.id).toBe("created-legacy"); expect(previous).toEqual(before);
    const completed = { ...created!, status: "completed" };
    const final = updateRunHistory(next, completed);
    expect(final.filter(row => row.id === created!.id)).toHaveLength(1); expect(final[0].status).toBe("completed");
    expect(final.slice(1)).toEqual(previous);
    expect(asLegacyRun(history()[0])).toBeNull();
  });
  it("created ID adoption invalidates a pending history read of the previous legacy run", () => {
    const selection = createLegacySelection("legacy-1"), stale = selection.beginRead();
    selection.select("created-legacy"); expect(selection.accepts(stale)).toBe(false);
    expect(selectedLegacyRun([...history(), legacy("created-legacy")], selection.id)?.id).toBe("created-legacy");
  });
});

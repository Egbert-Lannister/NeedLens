# Public research materials

This checkout includes the application, offline tests, selected protocols and
development plans. Run `python -m pytest -q` from a checkout with the locked
development dependencies installed. The default selection excludes browser
and live tests. The offline suite needs no paid model account, private study
database or archived source bundle.

## What the benchmark files cover

- The [first protocol](../benchmarks/public-claim-abc-v1/protocol.json)
  and [second protocol](../benchmarks/public-claim-abc-v2/protocol.json)
  describe completed cohorts. Treat both as previously seen. The second
  protocol checks the byte digest of the first.
- The [development windows](../benchmarks/public-claim-abc-v3/windows.json)
  describe previously seen cases. The independent selection recipe is
  withheld. The selection script requires a separately supplied protocol.
  Its tests exercise a synthetic recipe.
- The [research plans](../benchmarks/research-versions/) and source lists
  document development work. They do not constitute a reproducible copy of
  paid runs. Frozen source bundles, full receipts, item-level labels and
  study databases are separate from this checkout.

## Optional integration tests

The ordinary snapshot tests create two small, local source trees. They cover
freezing and restoring files, source comparisons, tamper detection and
resume checks without accessing historical runs.

The additional historical comparison runs when an authorized
`benchmarks/research-versions/legacy/` directory is present. It expects
`versions.json` and `source.zip` as a pair. Absence skips the comparison.
An incomplete or corrupt installation fails verification. Keep this local
material out of version control. Some archived versions reference Git
objects by ID and require the corresponding objects in the local repository.

Export comparisons use the corresponding local inputs under
`data/bench/field-abc-v1/` or `data/bench/field-abc-v2/` and matching
published tables. They skip if the optional inputs or tables are absent.
The supplemental exporter tests require an explicitly supplied, trusted
Python file through `NEED2CODE_SUPPLEMENTAL_AUDIT_SCRIPT`. Leave that
variable unset for the standard public checkout. Ordinary receipt checks
remain independent of the exporter.

The commands in `scripts/` include historical study tools. Commands that
resume registered studies or recompute past comparisons need the original
locks and inputs. Their offline unit tests use fixtures. Do not substitute
a new data set for an existing registration.

## Historical evidence

The public history omits private demonstration exports. Personal contact
details and local paths have been removed or replaced. The published Windows
test log has a corresponding digest for its original CRLF line endings.
Historical acceptance results describe their original runs. They have not
been rerun as part of editing those records. Legacy source manifests and
experimental fingerprints record their original inputs and may differ from
sanitized files in this checkout.

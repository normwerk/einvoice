# `@normwerk/einvoice-xml`

Deterministic XML serialization plan engine for EN 16931 serializers (UN/CEFACT CII and OASIS UBL).

Walks a declarative tree of `PlanNode` descriptors against a model value to emit byte-stable, LF-free XML
with fixed element order, XML 1.0 character validation, and `planPaths` / `unmappedPaths` coverage checks.
Zero external runtime dependencies beyond `@normwerk/einvoice-model`.

Part of [normwerk/einvoice](https://github.com/normwerk/einvoice). See that repository for documentation
and the full package list.

## License

MIT — see [`LICENSE`](LICENSE).

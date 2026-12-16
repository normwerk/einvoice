/**
 * The serialization plan interpreter (ADR-004). Hand-written and format-agnostic:
 * CII and UBL serializers both supply a `PlanNode` tree and namespace map.
 *
 * Deterministic by construction: no `Date.now()`, no random IDs, no
 * pretty-printing, element order is exactly the plan's own child order.
 */
import { EinvoiceError } from "@normwerk/einvoice-model";
import type { XmlErrorCode } from "./error-codes.js";
import type { AttributeNode, PlanNode, QName, ValueFormat } from "./plan-types.js";

export interface SerializePlanOptions {
  readonly namespaces: Readonly<Record<string, string>>;
  /**
   * When `true`, omits empty elements rather than emitting `<tag/>` (unless the `ElementNode` sets
   * `required: true`, or a childless leaf element carries attributes). Default `false` to preserve CII
   * output byte-for-byte.
   */
  readonly omitEmptyElements?: boolean | undefined;
}

export class UnrepresentableCharacterError extends EinvoiceError<XmlErrorCode> {
  constructor(
    readonly element: string,
    readonly codePoint: number,
  ) {
    super(
      "UNREPRESENTABLE_CHARACTER",
      `${element}: the value contains the control character U+` +
        `${codePoint.toString(16).toUpperCase().padStart(4, "0")}, which XML 1.0 cannot carry, not even ` +
        "escaped — the document would not parse. Remove it from the source data (a product name, an address).",
    );
    this.name = "UnrepresentableCharacterError";
  }
}

/** Refuses rather than emitting a character that makes the whole document unparseable in XML 1.0. */
function escapeText(value: string, element: string): string {
  for (let i = 0; i < value.length; i++) {
    const code = value.charCodeAt(i);
    if (
      (code < 0x20 && code !== 0x09 && code !== 0x0a && code !== 0x0d) ||
      code === 0xfffe ||
      code === 0xffff
    ) {
      throw new UnrepresentableCharacterError(element, code);
    }
    if (code >= 0xd800 && code <= 0xdbff) {
      const low = i + 1 < value.length ? value.charCodeAt(i + 1) : 0;
      if (low >= 0xdc00 && low <= 0xdfff) {
        i++;
      } else {
        throw new UnrepresentableCharacterError(element, code);
      }
    } else if (code >= 0xdc00 && code <= 0xdfff) {
      throw new UnrepresentableCharacterError(element, code);
    }
  }
  return value.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");
}

function escapeAttr(value: string, element: string): string {
  return escapeText(value, element).replace(/"/g, "&quot;");
}

function qname(name: QName): string {
  return name.prefix !== undefined && name.prefix !== ""
    ? `${name.prefix}:${name.local}`
    : name.local;
}

/**
 * Reads a dotted-or-plain property path off an unknown value; undefined if
 * any segment is missing. An empty path means "the context itself" — used
 * when a parent `element`/`repeat` node already descended (via its own
 * `from`) into the exact value a child `value` node needs, e.g. a
 * `SpecifiedLegalOrganization` element with `from: "legalRegistrationIdentifier"`
 * puts that string itself in context for its nested `ID` value node.
 */
function resolve(context: unknown, path: string): unknown {
  if (path === "") return context;
  let current = context;
  for (const segment of path.split(".")) {
    if (current === null || typeof current !== "object") return undefined;
    current = (current as Record<string, unknown>)[segment];
  }
  return current;
}

function formatValue(raw: unknown, format: ValueFormat | undefined): string {
  if (format === "date-cii") {
    // IsoDate "YYYY-MM-DD" -> CII qualified-date "102" (YYYYMMDD).
    return String(raw).replaceAll("-", "");
  }
  // "date-iso", "amount", "text", and "literal": the model already carries the
  // final string form (IsoDate = YYYY-MM-DD, Amount = string, ADR-004) — emit as-is.
  return String(raw);
}

function renderAttributes(
  attrs: readonly AttributeNode[] | undefined,
  context: unknown,
  rootData: unknown,
  element: string,
): string {
  if (!attrs || attrs.length === 0) return "";
  const parts: string[] = [];
  for (const attr of attrs) {
    // `attr.from` can legitimately be "" (self-reference, see `resolve` above) —
    // an empty string is falsy in JS, so check `!== undefined`, not truthiness.
    const value =
      attr.literal ??
      (attr.fromRoot !== undefined
        ? resolve(rootData, attr.fromRoot)
        : attr.from !== undefined
          ? resolve(context, attr.from)
          : undefined);
    if (value === undefined || value === null) continue;
    parts.push(` ${attr.name}="${escapeAttr(String(value), `${element}/@${attr.name}`)}"`);
  }
  return parts.join("");
}

function renderNode(
  node: PlanNode,
  context: unknown,
  rootData: unknown,
  omitEmpty: boolean,
  out: string[],
): void {
  if (node.kind === "value") {
    const raw = node.literal ?? (node.from !== undefined ? resolve(context, node.from) : undefined);
    if (raw === undefined || raw === null || raw === "") return;
    const tag = qname(node.name);
    const attrs = renderAttributes(node.attributes, context, rootData, tag);
    out.push(`<${tag}${attrs}>${escapeText(formatValue(raw, node.format), tag)}</${tag}>`);
    return;
  }

  if (node.kind === "element") {
    const childContext = node.from === undefined ? context : resolve(context, node.from);
    if (node.from !== undefined && (childContext === undefined || childContext === null)) return;
    if (node.when !== undefined) {
      const gate = resolve(childContext, node.when);
      if (gate === undefined || gate === null || gate === "") return;
    }
    const tag = qname(node.name);
    const attrs = renderAttributes(node.attributes, childContext, rootData, tag);
    if (!node.children || node.children.length === 0) {
      if (omitEmpty && node.required !== true && attrs === "") return;
      out.push(`<${tag}${attrs}/>`);
      return;
    }
    const inner: string[] = [];
    for (const child of node.children) renderNode(child, childContext, rootData, omitEmpty, inner);
    if (inner.length === 0) {
      if (omitEmpty && node.required !== true) return;
      out.push(`<${tag}${attrs}/>`);
      return;
    }
    out.push(`<${tag}${attrs}>`, ...inner, `</${tag}>`);
    return;
  }

  // repeat
  const items = resolve(context, node.from);
  if (!Array.isArray(items) || items.length === 0) return;
  const effectiveItems = node.firstOnly ? items.slice(0, 1) : items;
  for (const item of effectiveItems) {
    const tag = qname(node.name);
    const attrs = renderAttributes(node.attributes, item, rootData, tag);
    const inner: string[] = [];
    for (const child of node.children) renderNode(child, item, rootData, omitEmpty, inner);
    if (inner.length === 0) {
      if (omitEmpty) continue;
      out.push(`<${tag}${attrs}/>`);
    } else {
      out.push(`<${tag}${attrs}>`, ...inner, `</${tag}>`);
    }
  }
}

/**
 * Serializes a model value against a root plan node (an "element" node for
 * the document root), producing the full XML document — namespace
 * declarations, fixed prefixes, no pretty-printing, LF-free single line
 * (ADR-004: byte stability, not human readability).
 */
export function serializeWithPlan(
  root: PlanNode,
  data: unknown,
  options: SerializePlanOptions,
): string {
  if (root.kind !== "element") throw new Error("root plan node must be an element");
  const omitEmpty = options.omitEmptyElements === true;
  const tag = qname(root.name);
  const nsDecls = Object.entries(options.namespaces)
    .map(([prefix, uri]) =>
      prefix === ""
        ? ` xmlns="${escapeAttr(uri, tag)}"`
        : ` xmlns:${prefix}="${escapeAttr(uri, tag)}"`,
    )
    .join("");
  const attrs = renderAttributes(root.attributes, data, data, tag);
  const inner: string[] = [];
  for (const child of root.children ?? []) renderNode(child, data, data, omitEmpty, inner);
  return `<?xml version="1.0" encoding="UTF-8"?><${tag}${nsDecls}${attrs}>${inner.join("")}</${tag}>`;
}

function joinPath(base: string, from: string): string {
  if (from === "") return base;
  return base === "" ? from : `${base}.${from}`;
}

/** Every model path the plan reads, arrays written as `[]` — `seller.name`, `lines[].vat.rate`. */
export function planPaths(root: PlanNode): ReadonlySet<string> {
  const paths = new Set<string>();
  const visitAttributes = (attrs: readonly AttributeNode[] | undefined, base: string): void => {
    for (const attr of attrs ?? []) {
      if (attr.fromRoot !== undefined) paths.add(attr.fromRoot);
      else if (attr.from !== undefined) paths.add(joinPath(base, attr.from));
    }
  };
  const visit = (node: PlanNode, base: string): void => {
    if (node.kind === "value") {
      if (node.from !== undefined) paths.add(joinPath(base, node.from));
      visitAttributes(node.attributes, base);
      return;
    }
    if (node.kind === "element") {
      const own = node.from === undefined ? base : joinPath(base, node.from);
      if (node.when !== undefined) paths.add(joinPath(own, node.when));
      visitAttributes(node.attributes, own);
      for (const child of node.children ?? []) visit(child, own);
      return;
    }
    const own = `${joinPath(base, node.from)}[]`;
    visitAttributes(node.attributes, own);
    for (const child of node.children) visit(child, own);
  };
  visit(root, "");
  return paths;
}

/**
 * The paths of every value in `data` the plan has no place for — each would be dropped from the XML
 * without a trace. A value the plan reads as a whole (a leaf, or a `from: ""` self-reference) counts as
 * read with everything under it.
 */
export function unmappedPaths(root: PlanNode, data: unknown): readonly string[] {
  const read = planPaths(root);
  const unmapped = new Set<string>();
  const walk = (value: unknown, path: string): void => {
    if (value === undefined || value === null || read.has(path)) return;
    if (Array.isArray(value)) {
      for (const item of value) walk(item, `${path}[]`);
      return;
    }
    if (typeof value === "object") {
      for (const [key, child] of Object.entries(value)) walk(child, joinPath(path, key));
      return;
    }
    unmapped.add(path);
  };
  walk(data, "");
  return [...unmapped].sort();
}

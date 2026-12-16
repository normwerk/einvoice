/**
 * `@normwerk/einvoice-xml` — deterministic XML serialization plan engine for EN 16931 (CII and UBL).
 */
export type { XmlErrorCode } from "./error-codes.js";
export type {
  AttributeNode,
  ElementNode,
  PlanNode,
  QName,
  RepeatNode,
  ValueFormat,
  ValueNode,
} from "./plan-types.js";
export {
  planPaths,
  serializeWithPlan,
  UnrepresentableCharacterError,
  unmappedPaths,
  type SerializePlanOptions,
} from "./serialize.js";

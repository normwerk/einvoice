/**
 * Error codes raised by `@normwerk/einvoice-xml` (`EinvoiceError.code`). Stable across releases; the
 * published error reference is generated from the comments below.
 */
export type XmlErrorCode =
  /** A value — a product name, an address — contains a character that XML 1.0 cannot carry (a control character, noncharacter U+FFFE/U+FFFF, or an unpaired UTF-16 surrogate), not even escaped; the document would not parse. Remove the character from the source data. */
  "UNREPRESENTABLE_CHARACTER";

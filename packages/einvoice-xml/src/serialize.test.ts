import { describe, expect, it } from "vitest";
import {
  planPaths,
  serializeWithPlan,
  UnrepresentableCharacterError,
  unmappedPaths,
  type PlanNode,
} from "./index.js";

describe("serializeWithPlan", () => {
  it("throws if the root plan node is not an element", () => {
    const badRoot: PlanNode = { kind: "value", name: { local: "Bad" }, from: "x" };
    expect(() => serializeWithPlan(badRoot, { x: "1" }, { namespaces: {} })).toThrow(
      "root plan node must be an element",
    );
  });

  it("emits prefixed namespaces and qualified element names", () => {
    const plan: PlanNode = {
      kind: "element",
      name: { prefix: "rsm", local: "Root" },
      children: [{ kind: "value", name: { prefix: "ram", local: "Name" }, from: "name" }],
    };
    const xml = serializeWithPlan(
      plan,
      { name: "Acme & <Co>" },
      {
        namespaces: {
          rsm: "urn:example:rsm",
          ram: "urn:example:ram",
        },
      },
    );
    expect(xml).toBe(
      '<?xml version="1.0" encoding="UTF-8"?><rsm:Root xmlns:rsm="urn:example:rsm" xmlns:ram="urn:example:ram"><ram:Name>Acme &amp; &lt;Co&gt;</ram:Name></rsm:Root>',
    );
  });

  it("emits default namespace when prefix is empty string and unprefixed element names when prefix is omitted or empty", () => {
    const plan: PlanNode = {
      kind: "element",
      name: { local: "Invoice" },
      attributes: [{ name: "version", literal: "2.1" }],
      children: [
        { kind: "value", name: { local: "ID" }, from: "id" },
        { kind: "value", name: { prefix: "", local: "Note" }, from: "note" },
        { kind: "value", name: { prefix: "cbc", local: "Code" }, literal: "380" },
      ],
    };
    const xml = serializeWithPlan(
      plan,
      { id: "INV-1", note: "Hello" },
      {
        namespaces: {
          "": "urn:oasis:names:specification:ubl:schema:xsd:Invoice-2",
          cbc: "urn:oasis:names:specification:ubl:schema:xsd:CommonBasicComponents-2",
        },
      },
    );
    expect(xml).toBe(
      '<?xml version="1.0" encoding="UTF-8"?><Invoice xmlns="urn:oasis:names:specification:ubl:schema:xsd:Invoice-2" xmlns:cbc="urn:oasis:names:specification:ubl:schema:xsd:CommonBasicComponents-2" version="2.1"><ID>INV-1</ID><Note>Hello</Note><cbc:Code>380</cbc:Code></Invoice>',
    );
  });

  it("formats date-cii (stripping dashes), date-iso, amount, text, and literal values", () => {
    const plan: PlanNode = {
      kind: "element",
      name: { local: "Doc" },
      children: [
        { kind: "value", name: { local: "CiiDate" }, from: "date", format: "date-cii" },
        { kind: "value", name: { local: "IsoDate" }, from: "date", format: "date-iso" },
        { kind: "value", name: { local: "Amount" }, from: "amount", format: "amount" },
        { kind: "value", name: { local: "Text" }, from: "text", format: "text" },
        { kind: "value", name: { local: "Lit" }, literal: "FIXED", format: "literal" },
      ],
    };
    const xml = serializeWithPlan(
      plan,
      { date: "2026-09-13", amount: "19.00", text: "Hello" },
      { namespaces: {} },
    );
    expect(xml).toBe(
      '<?xml version="1.0" encoding="UTF-8"?><Doc><CiiDate>20260913</CiiDate><IsoDate>2026-09-13</IsoDate><Amount>19.00</Amount><Text>Hello</Text><Lit>FIXED</Lit></Doc>',
    );
  });

  it('supports from: "" self-reference on both value nodes and attributes, escaping attribute quotes', () => {
    const plan: PlanNode = {
      kind: "element",
      name: { local: "Root" },
      children: [
        {
          kind: "element",
          name: { local: "Party" },
          from: "party",
          children: [
            {
              kind: "element",
              name: { local: "Endpoint" },
              from: "endpoint",
              attributes: [{ name: "schemeID", from: "scheme" }],
              children: [{ kind: "value", name: { local: "ID" }, from: "value" }],
            },
            {
              kind: "element",
              name: { local: "Wrapper" },
              from: "tag",
              children: [
                {
                  kind: "value",
                  name: { local: "SelfAttr" },
                  from: "",
                  attributes: [{ name: "raw", from: "" }],
                },
              ],
            },
          ],
        },
      ],
    };
    const xml = serializeWithPlan(
      plan,
      {
        party: {
          endpoint: { scheme: 'A"B', value: "ep-1" },
          tag: "val",
        },
      },
      { namespaces: {} },
    );
    expect(xml).toBe(
      '<?xml version="1.0" encoding="UTF-8"?><Root><Party><Endpoint schemeID="A&quot;B"><ID>ep-1</ID></Endpoint><Wrapper><SelfAttr raw="val">val</SelfAttr></Wrapper></Party></Root>',
    );
  });

  it("handles element from/when gates, empty/self-closing elements, and skipped null/empty values", () => {
    const plan: PlanNode = {
      kind: "element",
      name: { local: "Root" },
      children: [
        { kind: "element", name: { local: "MissingFrom" }, from: "missing" },
        {
          kind: "element",
          name: { local: "GatedOff" },
          when: "missing",
          children: [{ kind: "value", name: { local: "Child" }, literal: "x" }],
        },
        {
          kind: "element",
          name: { local: "GatedEmpty" },
          when: "empty",
          children: [{ kind: "value", name: { local: "Child" }, literal: "x" }],
        },
        {
          kind: "element",
          name: { local: "GatedOn" },
          when: "present",
          children: [{ kind: "value", name: { local: "Child" }, from: "present" }],
        },
        { kind: "element", name: { local: "EmptyLeaf" } },
        {
          kind: "element",
          name: { local: "EmptyContainer" },
          children: [{ kind: "value", name: { local: "Opt" }, from: "missing" }],
        },
        {
          kind: "value",
          name: { local: "SkippedAttr" },
          from: "present",
          attributes: [{ name: "opt", from: "missing" }],
        },
        { kind: "value", name: { local: "EmptyStr" }, from: "empty" },
        { kind: "value", name: { local: "NestedMissing" }, from: "scalar.deep" },
      ],
    };
    const xml = serializeWithPlan(
      plan,
      { empty: "", present: "ok", scalar: "not-an-object" },
      { namespaces: {} },
    );
    expect(xml).toBe(
      '<?xml version="1.0" encoding="UTF-8"?><Root><GatedOn><Child>ok</Child></GatedOn><EmptyLeaf/><EmptyContainer/><SkippedAttr>ok</SkippedAttr></Root>',
    );
  });

  it("handles repeat nodes including empty arrays, firstOnly, and empty item subtrees", () => {
    const plan: PlanNode = {
      kind: "element",
      name: { local: "Root" },
      children: [
        {
          kind: "repeat",
          name: { local: "EmptyList" },
          from: "emptyList",
          children: [{ kind: "value", name: { local: "V" }, from: "v" }],
        },
        {
          kind: "repeat",
          name: { local: "First" },
          from: "items",
          firstOnly: true,
          attributes: [{ name: "id", from: "id" }],
          children: [{ kind: "value", name: { local: "V" }, from: "v" }],
        },
        {
          kind: "repeat",
          name: { local: "All" },
          from: "items",
          children: [{ kind: "value", name: { local: "V" }, from: "v" }],
        },
      ],
    };
    const xml = serializeWithPlan(
      plan,
      {
        emptyList: [],
        items: [{ id: "1", v: "a" }, { id: "2" }],
      },
      { namespaces: {} },
    );
    expect(xml).toBe(
      '<?xml version="1.0" encoding="UTF-8"?><Root><First id="1"><V>a</V></First><All><V>a</V></All><All/></Root>',
    );
  });

  it("computes planPaths and unmappedPaths accurately", () => {
    const plan: PlanNode = {
      kind: "element",
      name: { local: "Root" },
      children: [
        {
          kind: "element",
          name: { local: "Header" },
          from: "header",
          when: "id",
          attributes: [{ name: "lang", from: "lang" }],
          children: [
            {
              kind: "value",
              name: { local: "ID" },
              from: "id",
              attributes: [{ name: "currencyID", fromRoot: "currencyCode" }],
            },
          ],
        },
        {
          kind: "repeat",
          name: { local: "Line" },
          from: "lines",
          attributes: [{ name: "pos", from: "pos" }],
          children: [{ kind: "value", name: { local: "Name" }, from: "name" }],
        },
        {
          kind: "element",
          name: { local: "Opaque" },
          from: "opaque",
          children: [{ kind: "value", name: { local: "V" }, from: "" }],
        },
      ],
    };

    const paths = planPaths(plan);
    expect([...paths].sort()).toEqual([
      "currencyCode",
      "header.id",
      "header.lang",
      "lines[].name",
      "lines[].pos",
      "opaque",
    ]);

    const unmapped = unmappedPaths(plan, {
      currencyCode: "EUR",
      header: { id: "1", lang: "en", extra: "dropped" },
      lines: [
        { pos: 1, name: "Item", secret: 42 },
        { pos: 2, name: "Item 2" },
      ],
      opaque: "kept-whole",
      ignoredNull: null,
      ignoredUndefined: undefined,
      extraTop: "nope",
    });
    expect(unmapped).toEqual(["extraTop", "header.extra", "lines[].secret"]);
  });

  it("resolves attribute fromRoot against the root data object regardless of descended context", () => {
    const plan: PlanNode = {
      kind: "element",
      name: { local: "Invoice" },
      children: [
        {
          kind: "element",
          name: { local: "Totals" },
          from: "totals",
          children: [
            {
              kind: "value",
              name: { local: "PayableAmount" },
              from: "due",
              attributes: [{ name: "currencyID", fromRoot: "currencyCode" }],
            },
          ],
        },
        {
          kind: "repeat",
          name: { local: "Line" },
          from: "lines",
          children: [
            {
              kind: "value",
              name: { local: "Amount" },
              from: "net",
              attributes: [{ name: "currencyID", fromRoot: "currencyCode" }],
            },
          ],
        },
      ],
    };
    const xml = serializeWithPlan(
      plan,
      {
        currencyCode: "EUR",
        totals: { due: "119.00" },
        lines: [{ net: "100.00" }],
      },
      { namespaces: {} },
    );
    expect(xml).toBe(
      '<?xml version="1.0" encoding="UTF-8"?><Invoice><Totals><PayableAmount currencyID="EUR">119.00</PayableAmount></Totals><Line><Amount currencyID="EUR">100.00</Amount></Line></Invoice>',
    );
  });

  it("omits empty elements when omitEmptyElements is true unless required is true or childless leaf has attributes", () => {
    const plan: PlanNode = {
      kind: "element",
      name: { local: "Root" },
      children: [
        { kind: "element", name: { local: "EmptyLeaf" } },
        { kind: "element", name: { local: "RequiredEmpty" }, required: true },
        {
          kind: "element",
          name: { local: "LeafWithAttr" },
          attributes: [{ name: "flag", literal: "yes" }],
        },
        {
          kind: "element",
          name: { local: "EmptyContainer" },
          children: [{ kind: "value", name: { local: "Opt" }, from: "missing" }],
        },
        {
          kind: "element",
          name: { local: "RequiredContainer" },
          required: true,
          children: [{ kind: "value", name: { local: "Opt" }, from: "missing" }],
        },
        {
          kind: "repeat",
          name: { local: "Item" },
          from: "items",
          children: [{ kind: "value", name: { local: "Opt" }, from: "val" }],
        },
      ],
    };
    const data = { items: [{}, { val: "ok" }] };
    expect(serializeWithPlan(plan, data, { namespaces: {}, omitEmptyElements: false })).toBe(
      '<?xml version="1.0" encoding="UTF-8"?><Root><EmptyLeaf/><RequiredEmpty/><LeafWithAttr flag="yes"/><EmptyContainer/><RequiredContainer/><Item/><Item><Opt>ok</Opt></Item></Root>',
    );
    expect(serializeWithPlan(plan, data, { namespaces: {}, omitEmptyElements: true })).toBe(
      '<?xml version="1.0" encoding="UTF-8"?><Root><RequiredEmpty/><LeafWithAttr flag="yes"/><RequiredContainer/><Item><Opt>ok</Opt></Item></Root>',
    );
  });

  describe("XML 1.0 character validation", () => {
    const plan: PlanNode = {
      kind: "element",
      name: { local: "Root" },
      children: [{ kind: "value", name: { local: "Text" }, from: "text" }],
    };

    it("permits valid XML 1.0 whitespace (tab, LF, CR) and valid UTF-16 surrogate pairs (emoji)", () => {
      const xml = serializeWithPlan(plan, { text: "A\tB\nC\rD 😀" }, { namespaces: {} });
      expect(xml).toBe(
        '<?xml version="1.0" encoding="UTF-8"?><Root><Text>A\tB\nC\rD 😀</Text></Root>',
      );
    });

    it("rejects C0 control characters (e.g. U+0000, U+0007, U+000B, U+000C, U+001F)", () => {
      for (const char of ["\u0000", "\u0007", "\u000B", "\u000C", "\u001F"]) {
        expect(() =>
          serializeWithPlan(plan, { text: `bad${char}value` }, { namespaces: {} }),
        ).toThrow(UnrepresentableCharacterError);
      }
      try {
        serializeWithPlan(plan, { text: "bad\u0007value" }, { namespaces: {} });
      } catch (error) {
        expect(error).toBeInstanceOf(UnrepresentableCharacterError);
        expect((error as UnrepresentableCharacterError).code).toBe("UNREPRESENTABLE_CHARACTER");
        expect((error as UnrepresentableCharacterError).element).toBe("Text");
        expect((error as UnrepresentableCharacterError).codePoint).toBe(0x0007);
      }
    });

    it("rejects XML noncharacters U+FFFE and U+FFFF", () => {
      for (const codeUnit of [0xfffe, 0xffff]) {
        const ch = String.fromCharCode(codeUnit);
        expect(() => serializeWithPlan(plan, { text: `x${ch}y` }, { namespaces: {} })).toThrow(
          UnrepresentableCharacterError,
        );
        try {
          serializeWithPlan(plan, { text: `x${ch}y` }, { namespaces: {} });
        } catch (error) {
          expect((error as UnrepresentableCharacterError).codePoint).toBe(codeUnit);
        }
      }
    });

    it("rejects an unpaired high surrogate (at end or followed by a non-low-surrogate)", () => {
      const atEnd = "hello\uD83D";
      const beforeBmp = "hello\uD83Dworld";
      for (const text of [atEnd, beforeBmp]) {
        expect(() => serializeWithPlan(plan, { text }, { namespaces: {} })).toThrow(
          UnrepresentableCharacterError,
        );
        try {
          serializeWithPlan(plan, { text }, { namespaces: {} });
        } catch (error) {
          expect((error as UnrepresentableCharacterError).code).toBe("UNREPRESENTABLE_CHARACTER");
          expect((error as UnrepresentableCharacterError).codePoint).toBe(0xd83d);
        }
      }
    });

    it("rejects an unpaired low surrogate", () => {
      const loneLow = "hello\uDE00world";
      expect(() => serializeWithPlan(plan, { text: loneLow }, { namespaces: {} })).toThrow(
        UnrepresentableCharacterError,
      );
      try {
        serializeWithPlan(plan, { text: loneLow }, { namespaces: {} });
      } catch (error) {
        expect((error as UnrepresentableCharacterError).code).toBe("UNREPRESENTABLE_CHARACTER");
        expect((error as UnrepresentableCharacterError).codePoint).toBe(0xde00);
      }
    });

    it("also validates attribute values for unrepresentable characters", () => {
      const attrPlan: PlanNode = {
        kind: "element",
        name: { local: "Root" },
        children: [
          {
            kind: "value",
            name: { local: "Item" },
            from: "val",
            attributes: [{ name: "code", from: "attr" }],
          },
        ],
      };
      expect(() =>
        serializeWithPlan(attrPlan, { val: "ok", attr: "bad\uD800" }, { namespaces: {} }),
      ).toThrow("Item/@code:");
    });
  });
});

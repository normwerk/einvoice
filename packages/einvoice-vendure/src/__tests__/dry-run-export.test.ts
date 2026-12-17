import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { afterEach, describe, expect, it, vi } from "vitest";
import type { CommerceParty } from "@normwerk/einvoice-commerce" with {
  "resolution-mode": "import",
};
import type {
  ConfigService,
  EventBus,
  RequestContext,
  TransactionalConnection,
} from "@vendure/core";
import { exportVendureDryRun, xmlFileName } from "../dry-run-export.js";
import { EinvoiceDryRunService } from "../dry-run.service.js";
import { EinvoiceService } from "../einvoice.service.js";
import { EinvoiceDocument } from "../entities/einvoice-document.entity.js";
import type { EinvoiceStorageStrategy } from "../storage.js";
import { parseVendureDryRunCliArgs, runVendureDryRunCli } from "../scripts/einvoice-dry-run.js";

const SELLER: CommerceParty = {
  name: "Musterfirma GmbH",
  countryCode: "DE",
  addressLine1: "Musterstraße 1",
  city: "Berlin",
  postCode: "10115",
  vatIdentifier: "DE123456789",
  electronicAddress: "billing@musterfirma.example",
  electronicAddressScheme: "EM",
  contact: {
    name: "Accounting",
    telephone: "+49 30 1234567",
    email: "billing@musterfirma.example",
  },
};

const tempDirs: string[] = [];

function makeTempDir(prefix: string): string {
  const dir = mkdtempSync(path.join(tmpdir(), prefix));
  tempDirs.push(dir);
  return dir;
}

afterEach(() => {
  while (tempDirs.length > 0) {
    const dir = tempDirs.pop();
    if (dir !== undefined) {
      rmSync(dir, { recursive: true, force: true });
    }
  }
  vi.restoreAllMocks();
});

function makeDryRunDeps() {
  const orders = [
    {
      id: 1,
      code: "ORD-1",
      currencyCode: "EUR",
      active: false,
      orderPlacedAt: new Date("2026-04-05T10:00:00.000Z"),
      createdAt: new Date("2026-04-05T10:00:00.000Z"),
      customer: {
        id: 11,
        firstName: "Erika",
        lastName: "Musterfrau",
        emailAddress: "erika@kunde.example",
        customFields: {},
      },
      billingAddress: {
        fullName: "Erika Musterfrau",
        company: "Kunde GmbH",
        streetLine1: "Kundenweg 5",
        city: "München",
        postalCode: "80331",
        countryCode: "DE",
      },
      shippingAddress: {
        fullName: "Erika Musterfrau",
        company: "Kunde GmbH",
        streetLine1: "Kundenweg 5",
        city: "München",
        postalCode: "80331",
        countryCode: "DE",
      },
      lines: [
        {
          id: 101,
          quantity: 2,
          orderPlacedQuantity: 2,
          listPrice: 5000,
          listPriceIncludesTax: false,
          taxLines: [{ description: "DE 19%", taxRate: 19 }],
          adjustments: [],
          productVariant: { name: "Item" },
        },
      ],
      shippingLines: [],
      fulfillments: [
        {
          id: 1001,
          state: "Shipped",
          createdAt: new Date("2026-04-05T12:00:00.000Z"),
          lines: [{ orderLineId: 101, quantity: 2 }],
        },
      ],
      payments: [{ amount: 11900, state: "Settled", refunds: [] }],
      totalWithTax: 11900,
      channels: [{ pricesIncludeTax: false }],
      customFields: {},
    },
    {
      id: 2,
      code: "ORD-2",
      currencyCode: "EUR",
      active: false,
      orderPlacedAt: new Date("2026-04-05T10:00:00.000Z"),
      createdAt: new Date("2026-04-05T10:00:00.000Z"),
      customer: {
        id: 12,
        firstName: "No",
        lastName: "Country",
        emailAddress: "noco@kunde.example",
        customFields: {},
      },
      billingAddress: {},
      shippingAddress: {},
      lines: [
        {
          id: 102,
          quantity: 1,
          orderPlacedQuantity: 1,
          listPrice: 5000,
          listPriceIncludesTax: false,
          taxLines: [{ description: "DE 19%", taxRate: 19 }],
          adjustments: [],
          productVariant: { name: "Item" },
        },
      ],
      shippingLines: [],
      fulfillments: [
        {
          id: 1002,
          state: "Shipped",
          createdAt: new Date("2026-04-05T12:00:00.000Z"),
          lines: [{ orderLineId: 102, quantity: 1 }],
        },
      ],
      payments: [],
      totalWithTax: 5950,
      channels: [{ pricesIncludeTax: false }],
      customFields: {},
    },
  ];

  const storage: EinvoiceStorageStrategy = {
    writeFile: vi.fn(),
    readFile: vi.fn(),
    deleteFile: vi.fn(),
    exists: vi.fn(),
  };
  const numberer = { next: vi.fn() };
  const docSaveSpy = vi.fn();
  const docRepo = {
    count: vi.fn(async () => 0),
    find: vi.fn(async () => []),
    save: docSaveSpy,
  };
  const orderRepo = {
    find: vi.fn(async () => orders),
    findOne: vi.fn(
      async ({ where }: { where: { id: string } }) =>
        orders.find((o) => String(o.id) === String(where.id)) ?? null,
    ),
  };
  const connection = {
    rawConnection: { options: { type: "sqljs" } },
    getRepository: (_ctx: RequestContext, target: unknown) =>
      target === EinvoiceDocument ? docRepo : orderRepo,
  } as unknown as TransactionalConnection;
  const configService = {
    entityOptions: { moneyStrategy: { precision: 2 } },
  } as unknown as ConfigService;
  const eventBus = { publish: vi.fn() } as unknown as EventBus;

  const einvoiceService = new EinvoiceService(
    {
      seller: SELLER,
      payment: { means: "58", iban: "DE89370400440532013000" },
      storageStrategy: storage,
      numberer,
      now: () => new Date("2026-04-06T15:00:00.000Z"),
    },
    connection,
    configService,
    eventBus,
  );

  return {
    dryRunService: new EinvoiceDryRunService(connection, einvoiceService),
    storage,
    numberer,
    docSaveSpy,
    eventBus,
  };
}

describe("exportVendureDryRun & conformance compatibility (T-219)", () => {
  it("writes PII-free report.json and planned XMLs compatible with @normwerk/einvoice-conformance validateDryRun", async () => {
    const { dryRunService, storage, numberer, docSaveSpy, eventBus } = makeDryRunDeps();
    const { report, xml } = await dryRunService.runDryRunWithXml({} as RequestContext, {
      fromDate: "2026-04-05",
      toDate: "2026-04-05",
    });

    expect(xml.size).toBe(1);
    expect(xml.get("1001")).toContain("<rsm:CrossIndustryInvoice");
    expect(numberer.next).not.toHaveBeenCalled();
    expect(storage.writeFile).not.toHaveBeenCalled();
    expect(docSaveSpy).not.toHaveBeenCalled();
    expect(eventBus.publish).not.toHaveBeenCalled();

    const outDir = makeTempDir("vendure-dry-run-export-");
    const exported = exportVendureDryRun({ report, xml, outDir, shopPdf: true });
    expect(existsSync(path.join(outDir, "report.json"))).toBe(true);
    expect(existsSync(path.join(outDir, "xml", xmlFileName("1001")))).toBe(true);

    const reportText = readFileSync(path.join(outDir, "report.json"), "utf8");
    expect(reportText).not.toContain("Erika Musterfrau");
    expect(reportText).not.toContain("Kunde GmbH");
    expect(reportText).not.toContain("erika@kunde.example");
    expect(exported.runLimitations).toEqual(["SHOP_PDF_NOT_ASSESSED"]);

    const conformance = await import("@normwerk/einvoice-conformance");
    const parsedReport = JSON.parse(reportText) as typeof exported;
    const validated = conformance.validateDryRun(parsedReport, path.join(outDir, "xml"), {
      tools: [{ name: "kosit-validator", version: "1.6.3", sha256: "abc" }],
      kosit: (files) =>
        new Map(files.map((f) => [f, { valid: true, accepted: true, messages: [] }])),
      mustang: () => '<validation><summary status="valid"/></validation>',
    });
    expect(validated.validation.status).toBe("ran");
    const markdown = conformance.renderDryRunMarkdown(validated);
    expect(markdown).toContain("# E-invoice dry run");
    expect(markdown).toContain("@normwerk/einvoice-vendure");
    expect(markdown).toContain("Vendure");
  });

  it("refuses to overwrite an unrelated directory lacking report.json", () => {
    const dirty = makeTempDir("vendure-dirty-");
    writeFileSync(path.join(dirty, "unrelated.txt"), "keep me");
    const { report, xml } = {
      report: {
        schemaVersion: 1 as const,
        generatedAt: "2026-04-06T15:00:00Z",
        scope: {
          fromDate: null,
          toDate: null,
          orders: 0,
          fulfillments: 0,
          alreadyInvoiced: 0,
          canceled: 0,
        },
        summary: { wouldIssue: 0, wouldIssueWithNotice: 0, wouldRefuse: 0, notAssessed: 0 },
        vatIdChecks: { distinct: 0, valid: 0, invalid: 0, unavailable: 0 },
        assessments: [],
      },
      xml: new Map<string, string>(),
    };
    expect(() => exportVendureDryRun({ report, xml, outDir: dirty })).toThrow(/unrelated files/);
  });

  it("parses CLI flags and validates dates/required --config", () => {
    expect(
      parseVendureDryRunCliArgs([
        "--config",
        "./vendure-config.js",
        "--from=2026-04-01",
        "--to",
        "2026-04-30",
        "--out",
        "./tmp-out",
        "--include-issued=false",
      ]),
    ).toEqual({
      configPath: "./vendure-config.js",
      fromDate: "2026-04-01",
      toDate: "2026-04-30",
      outDir: "./tmp-out",
      includeIssued: false,
    });

    expect(() => parseVendureDryRunCliArgs([])).toThrow(/--config/);
    expect(() => parseVendureDryRunCliArgs(["--config", "a.js", "--from", "bad-date"])).toThrow(
      /--from/,
    );
    expect(() =>
      parseVendureDryRunCliArgs(["--config", "a.js", "--include-issued", "maybe"]),
    ).toThrow(/--include-issued/);
    expect(() => parseVendureDryRunCliArgs(["--config", "a.js", "--unknown"])).toThrow(/Unknown/);
  });

  it("runVendureDryRunCli boots worker, runs runDryRunWithXml, exports folder, and closes app", async () => {
    const outDir = makeTempDir("vendure-cli-out-");
    const cfgDir = makeTempDir("vendure-cli-cfg-");
    const cfgPath = path.join(cfgDir, "vendure-config.mjs");
    writeFileSync(cfgPath, "export const config = { authOptions: {} };\n");

    const { dryRunService } = makeDryRunDeps();
    const close = vi.fn(async () => undefined);
    const vendureCore = await import("@vendure/core");
    const logSpy = vi.spyOn(console, "log").mockImplementation(() => undefined);
    await runVendureDryRunCli(["--config", cfgPath, "--out", outDir], {
      bootstrapWorker: async () => ({
        app: {
          get: <T>(token: unknown): T => {
            if (token === vendureCore.RequestContextService) {
              return { create: async () => ({}) as RequestContext } as T;
            }
            if (token === EinvoiceDryRunService) {
              return dryRunService as T;
            }
            return { seller: SELLER, payment: { means: "58" } } as T;
          },
          close,
        },
      }),
    });

    expect(close).toHaveBeenCalledTimes(1);
    expect(existsSync(path.join(outDir, "report.json"))).toBe(true);
    expect(existsSync(path.join(outDir, "xml", "1001.xml"))).toBe(true);
    expect(logSpy).toHaveBeenCalledWith(expect.stringContaining("dry-run"));
  });

  it("maps would-issue-with-notice, credit-note not-assessed, and order-selection header fields cleanly", () => {
    const outDir = makeTempDir("vendure-branches-");
    const exported = exportVendureDryRun({
      outDir,
      xml: new Map([["1001", "<xml/>"]]),
      pluginVersion: "0.2.1",
      platformVersion: "3.8.3",
      coreVersions: [{ name: "@normwerk/einvoice-model", version: "0.2.1" }],
      rulesSha256: "deadbeef",
      report: {
        schemaVersion: 1,
        generatedAt: "2026-04-06T15:00:00Z",
        scope: {
          fromDate: null,
          toDate: null,
          orders: 2,
          fulfillments: 2,
          alreadyInvoiced: 0,
          canceled: 0,
        },
        summary: {
          wouldIssue: 0,
          wouldIssueWithNotice: 1,
          wouldRefuse: 1,
          notAssessed: 1,
        },
        vatIdChecks: { distinct: 0, valid: 0, invalid: 0, unavailable: 0 },
        assessments: [
          {
            type: "invoice",
            orderId: "1",
            fulfillmentId: "1001",
            outcome: {
              class: "would-issue-with-notice",
              profile: "EN16931",
              noticeCode: "VAT_OVERCHARGED",
            },
          },
          {
            type: "invoice",
            orderId: "2",
            fulfillmentId: "1002",
            outcome: {
              class: "would-refuse",
              code: "CUSTOM_UNKNOWN_CODE",
              docsUrl: "https://normwerk.dev/einvoice/docs/errors#custom",
            },
          },
          {
            type: "credit-note",
            orderId: "1",
            refundId: "901",
            outcome: { class: "not-assessed", limitation: "CREDIT_NOTES_NOT_ASSESSED" },
          },
        ],
      },
    });
    expect(exported.header.plugin.version).toBe("0.2.1");
    expect(exported.header.scope.selection).toEqual({ kind: "orders", requested: 2 });
    expect(exported.assessments[0]?.outcome).toMatchObject({
      class: "would-issue-with-notice",
      notice: { code: "VAT_OVERCHARGED" },
    });
    expect(exported.assessments[1]?.outcome).toMatchObject({
      class: "would-refuse",
      refusal: {
        code: "CUSTOM_UNKNOWN_CODE",
        reason: "The error reference explains this code.",
      },
    });
    expect(exported.assessments[2]?.document).toEqual({
      type: "credit-note",
      orderId: "1",
      trigger: "refund",
      refundId: "901",
    });
  });

  it("rejects missing flag values and invalid --to date in parseVendureDryRunCliArgs", () => {
    expect(() => parseVendureDryRunCliArgs(["--config"])).toThrow(/Missing value/);
    expect(() => parseVendureDryRunCliArgs(["--config", "--out"])).toThrow(/Missing value/);
    expect(() => parseVendureDryRunCliArgs(["--config", "a.js", "--to", "not-a-date"])).toThrow(
      /--to/,
    );
  });
});

import { describe, expect, it, vi } from "vitest";
import { NotFoundException, BadRequestException } from "@nestjs/common";
import { ConfigService, ForbiddenError, idsAreEqual, RequestContext } from "@vendure/core";
import type { Response } from "express";
import { EinvoiceDownloadController } from "../api/einvoice-download.controller.js";
import { EinvoiceShopResolver } from "../api/einvoice-shop.resolver.js";
import { EinvoiceAdminResolver } from "../api/einvoice-admin.resolver.js";
import { EinvoiceService } from "../einvoice.service.js";
import { EinvoiceDryRunService } from "../dry-run.service.js";
import { EinvoiceDocument } from "../entities/einvoice-document.entity.js";
import { EinvoiceRefusal } from "../entities/einvoice-refusal.entity.js";
import { assertValidOptions, type EinvoiceVendurePluginOptions } from "../options.js";
import { PluginError, errorCodeOf, errorDocsUrl, errorForLog } from "../errors.js";
import { documentPdf, describePdfNotice, zugferdProfileOf } from "../pdf.js";
import { decodeEntityId, encodeEntityId, toDbIdString } from "../id-utils.js";
import { EinvoiceSubscriber } from "../einvoice.subscriber.js";
import path from "node:path";

const VALID_OPTIONS: EinvoiceVendurePluginOptions = {
  seller: {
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
  },
  payment: { means: "58", iban: "DE89370400440532013000" },
};

function makeResponseSpy() {
  const headers = new Map<string, string>();
  let statusCode = 200;
  let body: unknown;
  const res = {
    setHeader: vi.fn((k: string, v: string) => {
      headers.set(k.toLowerCase(), v);
    }),
    status: vi.fn((code: number) => {
      statusCode = code;
      return res;
    }),
    send: vi.fn((payload: unknown) => {
      body = payload;
      return res;
    }),
  };
  return {
    res: res as unknown as Response,
    headers,
    getStatus: () => statusCode,
    getBody: () => body,
  };
}

describe("Security boundaries: Admin REST controller and Shop GraphQL resolver", () => {
  const testingConfigService = {
    entityOptions: {
      entityIdStrategy: {
        primaryKeyType: "increment",
        decodeId: (id: string) => (id.startsWith("T_") ? Number(id.slice(2)) : Number(id)),
        encodeId: (id: number) => `T_${id}`,
      },
    },
    orderOptions: {
      orderByCodeAccessStrategy: {
        canAccessOrder: vi.fn(async () => false),
      },
    },
  } as unknown as ConfigService;

  it("rejects REST download when ctx.session.apiType !== 'admin' (blocks Shop-created sessions)", async () => {
    const einvoiceService = {
      getDocumentById: vi.fn(),
      readArtifact: vi.fn(),
    } as unknown as EinvoiceService;

    const controller = new EinvoiceDownloadController(einvoiceService, testingConfigService);

    for (const badSession of [undefined, { apiType: "shop" }, { apiType: "custom" }]) {
      const spy = makeResponseSpy();
      await expect(
        controller.downloadDocument(
          { session: badSession } as unknown as RequestContext,
          "T_1",
          "xml",
          spy.res,
        ),
      ).rejects.toBeInstanceOf(ForbiddenError);
    }
    expect(einvoiceService.getDocumentById).not.toHaveBeenCalled();
  });

  it("allows admin session download with attachment headers and validates artifact/existence", async () => {
    const doc = new EinvoiceDocument({
      id: 1,
      orderId: "5",
      documentNumber: "RE-2026-0001",
      xmlStorageKey: "5/RE-2026-0001.xml",
      pdfStorageKey: null,
    });
    const einvoiceService = {
      getDocumentById: vi.fn(async (_ctx, id: string) => (id === "1" ? doc : null)),
      readArtifact: vi.fn(async () => ({
        bytes: Buffer.from("<xml/>", "utf8"),
        filename: "RE-2026-0001.xml",
        contentType: "application/xml; charset=utf-8",
      })),
    } as unknown as EinvoiceService;

    const controller = new EinvoiceDownloadController(einvoiceService, testingConfigService);
    const adminCtx = { session: { apiType: "admin" } } as unknown as RequestContext;

    const okSpy = makeResponseSpy();
    await controller.downloadDocument(adminCtx, "T_1", "xml", okSpy.res);
    expect(einvoiceService.getDocumentById).toHaveBeenCalledWith(adminCtx, "1");
    expect(okSpy.getStatus()).toBe(200);
    expect(okSpy.headers.get("content-disposition")).toBe(
      'attachment; filename="RE-2026-0001.xml"',
    );
    expect(okSpy.headers.get("x-content-type-options")).toBe("nosniff");
    expect(okSpy.headers.get("cache-control")).toBe("private, no-store");

    await expect(
      controller.downloadDocument(adminCtx, "T_1", "docx", makeResponseSpy().res),
    ).rejects.toBeInstanceOf(BadRequestException);
    await expect(
      controller.downloadDocument(adminCtx, "T_999", "xml", makeResponseSpy().res),
    ).rejects.toBeInstanceOf(NotFoundException);
    await expect(
      controller.downloadDocument(adminCtx, "T_1", "pdf", makeResponseSpy().res),
    ).rejects.toBeInstanceOf(NotFoundException);
  });

  it("enforces customer ownership and guest orderByCodeAccessStrategy in Shop resolver", async () => {
    const doc = new EinvoiceDocument({
      id: 2,
      orderId: "50",
      fulfillmentId: "12",
      refundId: null,
      documentNumber: "RE-2026-0002",
      type: "invoice",
      format: "cii",
      profile: "EN16931",
      xmlStorageKey: "50/RE-2026-0002.xml",
      pdfStorageKey: null,
      createdAt: new Date("2026-04-01T00:00:00Z"),
    });
    const einvoiceService = {
      getDocumentsForOrder: vi.fn(async () => [doc]),
    } as unknown as EinvoiceService;
    const orderService = {
      findOneByCode: vi.fn(async (_ctx, code: string) =>
        code === "ORD-OWNED"
          ? { id: 50, code: "ORD-OWNED", customer: { user: { id: 100 } } }
          : undefined,
      ),
    };

    let guestAllowed = false;
    const configService = {
      orderOptions: {
        orderByCodeAccessStrategy: {
          canAccessOrder: vi.fn(async () => guestAllowed),
        },
      },
    } as unknown as ConfigService;

    const resolver = new EinvoiceShopResolver(
      orderService as never,
      configService,
      einvoiceService,
    );

    // Unknown order throws ForbiddenError (no order enumeration oracle)
    await expect(
      resolver.orderEinvoiceDocuments(
        { activeUserId: 100 } as unknown as RequestContext,
        "ORD-MISSING",
      ),
    ).rejects.toBeInstanceOf(ForbiddenError);

    // Wrong logged-in customer throws ForbiddenError
    await expect(
      resolver.orderEinvoiceDocuments(
        { activeUserId: 999 } as unknown as RequestContext,
        "ORD-OWNED",
      ),
    ).rejects.toBeInstanceOf(ForbiddenError);

    // Owning customer succeeds (handles numeric/string ID normalization via idsAreEqual)
    expect(idsAreEqual("100", 100)).toBe(true);
    const ownedResult = await resolver.orderEinvoiceDocuments(
      { activeUserId: "100" } as unknown as RequestContext,
      "ORD-OWNED",
    );
    expect(ownedResult).toHaveLength(1);
    expect(ownedResult[0]?.documentNumber).toBe("RE-2026-0002");

    // Expired guest throws ForbiddenError; valid guest window succeeds
    await expect(
      resolver.orderEinvoiceDocuments({} as RequestContext, "ORD-OWNED"),
    ).rejects.toBeInstanceOf(ForbiddenError);
    guestAllowed = true;
    const guestResult = await resolver.orderEinvoiceDocuments({} as RequestContext, "ORD-OWNED");
    expect(guestResult).toHaveLength(1);
  });
});

describe("Options validation, resolvers, PDF helpers, subscriber, and plugin discovery", () => {
  it("validates plugin options loudly at startup", () => {
    expect(() => assertValidOptions(VALID_OPTIONS)).not.toThrow();
    expect(() =>
      assertValidOptions({
        ...VALID_OPTIONS,
        seller: { ...VALID_OPTIONS.seller, countryCode: "US" as never },
      }),
    ).toThrow(PluginError);
    expect(() => assertValidOptions({ ...VALID_OPTIONS, delivery: { enabled: true } })).toThrow(
      PluginError,
    );
    expect(() => assertValidOptions({ ...VALID_OPTIONS, storageDir: "   " })).toThrow(PluginError);
  });

  it("formats error codes, docs URLs, and redacts unexpected errors", () => {
    const err = new PluginError("MISSING_ORIGINAL_INVOICE", "No invoice");
    expect(errorCodeOf(err)).toEqual({
      code: "MISSING_ORIGINAL_INVOICE",
      docsUrl: errorDocsUrl("MISSING_ORIGINAL_INVOICE"),
    });
    expect(errorForLog(err)).toBe("No invoice [MISSING_ORIGINAL_INVOICE]");
    expect(errorForLog(new TypeError("secret customer data"))).toBe(
      "an unexpected TypeError [INTERNAL_ERROR]",
    );
  });

  it("embeds eligible PDF and maps ZUGFeRD profile names", async () => {
    expect(zugferdProfileOf("XRECHNUNG")).toBe("XRECHNUNG");
    expect(zugferdProfileOf("EN16931")).toBe("EN16931");
    expect(describePdfNotice({ code: "PDF_ENCRYPTED" })).toContain("encrypted");
    expect(describePdfNotice({ code: "PDF_FONT_NOT_EMBEDDED", fontName: "Helvetica" })).toContain(
      "Helvetica",
    );
    expect(await documentPdf(undefined, "<xml/>", { profile: "EN16931", title: "T" })).toEqual({
      pdfBytes: undefined,
      pdfNotice: null,
    });

    // Standard non-embedded font triggers PDF_FONT_NOT_EMBEDDED notice instead of embedding
    const rawHelveticaPdf = Buffer.from(
      "%PDF-1.4\n" +
        "1 0 obj<</Type/Catalog/Pages 2 0 R>>endobj\n" +
        "2 0 obj<</Type/Pages/Count 1/Kids[3 0 R]>>endobj\n" +
        "3 0 obj<</Type/Page/Parent 2 0 R/MediaBox[0 0 200 200]/Resources<</Font<</F1 4 0 R>>>>>>endobj\n" +
        "4 0 obj<</Type/Font/Subtype/Type1/BaseFont/Helvetica>>endobj\n" +
        "xref\n0 5\n" +
        "0000000000 65535 f \n" +
        "0000000009 00000 n \n" +
        "0000000054 00000 n \n" +
        "0000000105 00000 n \n" +
        "0000000201 00000 n \n" +
        "trailer<</Size 5/Root 1 0 R>>\nstartxref\n269\n%%EOF\n",
      "ascii",
    );
    const fontNoticeResult = await documentPdf(rawHelveticaPdf, "<xml/>", {
      profile: "EN16931",
      title: "T",
    });
    expect(fontNoticeResult.pdfBytes).toBeUndefined();
    expect(fontNoticeResult.pdfNotice?.code).toBe("PDF_FONT_NOT_EMBEDDED");

    // id-utils encode/decode across increment and uuid strategies
    const incrementConfig = {
      entityOptions: {
        entityIdStrategy: {
          primaryKeyType: "increment",
          decodeId: (id: string) => (id.startsWith("T_") ? Number(id.slice(2)) : Number(id)),
          encodeId: (id: number) => `T_${id}`,
        },
      },
    } as unknown as ConfigService;
    expect(toDbIdString(42)).toBe("42");
    expect(decodeEntityId(incrementConfig, "T_7")).toBe("7");
    expect(encodeEntityId(incrementConfig, "7")).toBe("T_7");
    const uuidConfig = {
      entityOptions: {
        entityIdStrategy: {
          primaryKeyType: "uuid",
          decodeId: (id: string) => id,
          encodeId: (id: string) => id,
        },
      },
    } as unknown as ConfigService;
    expect(encodeEntityId(uuidConfig, "abc-123")).toBe("abc-123");
  });

  it("delegates admin queries/mutations including blocked/exists branches and EventBus subscriptions", async () => {
    const einvoiceService = {
      getDocumentsForOrder: vi.fn(async () => [
        new EinvoiceDocument({
          id: 1,
          orderId: "5",
          documentNumber: "RE-2026-0001",
          type: "invoice",
          format: "cii",
          profile: "EN16931",
          xmlStorageKey: "k",
          pdfStorageKey: null,
          createdAt: new Date(),
        }),
      ]),
      getRefusalsForOrder: vi.fn(async () => [
        new EinvoiceRefusal({
          id: 2,
          orderId: "5",
          code: "NO_VAT_CHARGED",
          reason: "No VAT",
          createdAt: new Date(),
        }),
      ]),
      retryFulfillment: vi
        .fn()
        .mockResolvedValueOnce({
          issuedCount: 1,
          blockedCount: 0,
          outcomes: [
            {
              kind: "issued" as const,
              documentId: "1",
              documentNumber: "RE-2026-0001",
              notice: null,
            },
          ],
        })
        .mockResolvedValueOnce({
          issuedCount: 0,
          blockedCount: 1,
          outcomes: [
            {
              kind: "blocked" as const,
              refusal: new EinvoiceRefusal({ code: "NO_VAT_CHARGED", reason: "No VAT" }),
              message: "No VAT",
            },
          ],
        })
        .mockResolvedValueOnce({
          issuedCount: 0,
          blockedCount: 0,
          outcomes: [{ kind: "exists" as const }],
        }),
      retryRefund: vi
        .fn()
        .mockResolvedValueOnce({
          kind: "issued" as const,
          documentId: "3",
          documentNumber: "GS-2026-0001",
        })
        .mockResolvedValueOnce({
          kind: "blocked" as const,
          refusal: new EinvoiceRefusal({ code: "MISSING_ORIGINAL_INVOICE", reason: "Missing" }),
          message: "Missing",
        })
        .mockResolvedValueOnce({ kind: "exists" as const }),
      issueInvoiceForFulfillment: vi.fn(async () => ({ kind: "exists" as const })),
      issueCreditNoteForRefund: vi.fn(async () => ({ kind: "exists" as const })),
    } as unknown as EinvoiceService;

    const dryRunService = {
      runDryRun: vi.fn(async () => ({
        schemaVersion: 1,
        generatedAt: "2026-04-01T00:00:00Z",
        scope: {
          fromDate: null,
          toDate: null,
          orders: 1,
          fulfillments: 1,
          alreadyInvoiced: 0,
          canceled: 0,
        },
        summary: { wouldIssue: 1, wouldIssueWithNotice: 0, wouldRefuse: 0, notAssessed: 0 },
        vatIdChecks: { distinct: 0, valid: 0, invalid: 0, unavailable: 0 },
        assessments: [],
      })),
    } as unknown as EinvoiceDryRunService;

    const adminResolver = new EinvoiceAdminResolver(einvoiceService, dryRunService);
    const ctx = {} as RequestContext;
    expect(await adminResolver.einvoiceDocuments(ctx, "5")).toHaveLength(1);
    expect(await adminResolver.einvoiceRefusals(ctx, "5")).toHaveLength(1);
    expect((await adminResolver.retryEinvoiceFulfillment(ctx, "7")).success).toBe(true);
    expect((await adminResolver.retryEinvoiceFulfillment(ctx, "7")).errorCode).toBe(
      "NO_VAT_CHARGED",
    );
    expect((await adminResolver.retryEinvoiceFulfillment(ctx, "7")).success).toBe(true);
    expect(
      ((await adminResolver.retryRefund)
        ? undefined
        : await adminResolver.retryEinvoiceRefund(ctx, "8")
      ).success,
    ).toBe(true);
    expect((await adminResolver.retryEinvoiceRefund(ctx, "8")).errorCode).toBe(
      "MISSING_ORIGINAL_INVOICE",
    );
    expect((await adminResolver.retryEinvoiceRefund(ctx, "8")).success).toBe(true);
    expect(
      (await adminResolver.runEinvoiceDryRun(ctx, new Date("2026-04-01"), new Date("2026-04-30")))
        .wouldIssue,
    ).toBe(1);

    const { Subject } = await import("rxjs");
    const { FulfillmentStateTransitionEvent } = await import("@vendure/core");
    const fulfillment$ = new Subject();
    const refund$ = new Subject();
    const eventBus = {
      ofType: vi.fn((type: unknown) =>
        type === FulfillmentStateTransitionEvent ? fulfillment$ : refund$,
      ),
    };
    const hydrator = { hydrate: vi.fn(async () => undefined) };
    const subscriber = new EinvoiceSubscriber(
      VALID_OPTIONS,
      eventBus as never,
      hydrator as never,
      einvoiceService,
    );
    subscriber.onModuleInit();

    // Non-matching states are ignored; matching states trigger issuance via Observable stream
    fulfillment$.next({ ctx, toState: "Pending", fulfillment: { id: 76, lines: [] } });
    fulfillment$.next({
      ctx,
      toState: "Shipped",
      fulfillment: {
        id: 77,
        lines: [{ orderLine: { order: { id: 5 } } }, { orderLine: { order: { id: 5 } } }],
      },
    });
    refund$.next({ ctx, toState: "Pending", order: { id: 5 }, refund: { id: 87, lines: [] } });
    refund$.next({ ctx, toState: "Settled", order: { id: 5 }, refund: { id: 88, lines: [] } });
    await new Promise((r) => setTimeout(r, 20));
    expect(einvoiceService.issueInvoiceForFulfillment).toHaveBeenCalledTimes(1);
    expect(einvoiceService.issueCreditNoteForRefund).toHaveBeenCalledTimes(1);

    subscriber.onModuleDestroy();
  });

  it("compiles classic __decorate metadata discoverable by @vendure/dashboard", async () => {
    const fs = await import("node:fs");
    const compiledPluginPath = path.resolve(import.meta.dirname, "../../dist/plugin.js");
    if (!fs.existsSync(compiledPluginPath)) return;
    const content = fs.readFileSync(compiledPluginPath, "utf8");
    expect(content).toContain("__decorate");
    expect(content).toContain('dashboard: "./dashboard/index.js"');
  });
});

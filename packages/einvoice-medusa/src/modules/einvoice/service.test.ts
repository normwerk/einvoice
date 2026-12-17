import { describe, expect, it, vi } from "vitest";
import { MedusaError } from "@medusajs/framework/utils";
import EinvoiceModuleService, {
  InvalidEinvoiceModuleOptionsError,
  SUPPORTED_SELLER_COUNTRIES,
} from "./service.js";

const VALID_SELLER = {
  name: "Musterfirma GmbH",
  countryCode: "DE" as const,
  addressLine1: "Musterstraße 1",
  city: "Berlin",
  postCode: "10115",
  vatIdentifier: "DE123456789",
  electronicAddress: "invoicing@musterfirma.example",
  electronicAddressScheme: "EM" as const,
  contact: {
    name: "Rechnungsstelle",
    telephone: "+49 30 1234567",
    email: "invoicing@musterfirma.example",
  },
};

const VALID_PAYMENT = { means: "58" as const, iban: "DE89370400440532013000" };

// `MedusaService(...)`'s generated base constructor only reads `container.baseRepository` at construction
// time (per-model repositories, e.g. for `createEinvoiceDocuments`, are resolved lazily inside each CRUD
// method itself, not eagerly here) — a minimal fake is enough for these constructor-validation tests,
// none of which call a method that touches the database.
const FAKE_CONTAINER = { baseRepository: { transaction: async () => undefined } };

describe("EinvoiceModuleService", () => {
  it("holds validated options unchanged", () => {
    const options = {
      seller: VALID_SELLER,
      payment: VALID_PAYMENT,
      defaultProfile: "EN16931" as const,
    };
    const service = new EinvoiceModuleService(FAKE_CONTAINER, options);
    expect(service.options).toBe(options);
  });

  it("accepts options without defaultProfile (selectProfile has its own default)", () => {
    const service = new EinvoiceModuleService(FAKE_CONTAINER, {
      seller: VALID_SELLER,
      payment: VALID_PAYMENT,
    });
    expect(service.options.defaultProfile).toBeUndefined();
  });

  it("rejects a missing seller", () => {
    expect(
      () =>
        new EinvoiceModuleService(FAKE_CONTAINER, {
          seller: undefined as never,
          payment: VALID_PAYMENT,
        }),
    ).toThrow(InvalidEinvoiceModuleOptionsError);
  });

  it("rejects a seller with an empty name", () => {
    expect(
      () =>
        new EinvoiceModuleService(FAKE_CONTAINER, {
          seller: { ...VALID_SELLER, name: "" },
          payment: VALID_PAYMENT,
        }),
    ).toThrow(InvalidEinvoiceModuleOptionsError);
  });

  it("rejects a seller outside supported countries at startup (T-077, T-220)", () => {
    expect(
      () =>
        new EinvoiceModuleService(FAKE_CONTAINER, {
          seller: { ...VALID_SELLER, countryCode: "AT", vatIdentifier: "ATU12345678" },
          payment: VALID_PAYMENT,
        }),
    ).toThrow(
      expect.objectContaining({
        code: "UNSUPPORTED_SELLER_COUNTRY",
        message: expect.stringMatching(
          /seller country "AT" is not supported .*\(supported: DE, NO, DK, SE, BE, NL\).*errors#unsupported-seller-country.*Want AT sooner\? https:\/\/github\.com\/normwerk\/einvoice\/issues\/new\?template=country\.yml&title=Support\+for\+seller\+country\+AT&seller=AT&/,
        ),
      }),
    );
  });

  it("only enables seller countries that are supported by the core (T-077, T-220)", async () => {
    const commerce = await import("@normwerk/einvoice-commerce");
    expect(SUPPORTED_SELLER_COUNTRIES).toEqual(commerce.SUPPORTED_SELLER_COUNTRIES);
  });

  it("accepts NO, DK, and SE sellers with optional taxRegistrationIdentifier, legalRegistrationIdentifierScheme, additionalLegalInformation, and vatArea (T-220)", () => {
    const nordicOptions = [
      {
        seller: {
          name: "Eksempel AS",
          countryCode: "NO" as const,
          addressLine1: "Storgata 1",
          city: "Oslo",
          postCode: "0150",
          vatIdentifier: "NO987654325MVA",
          legalRegistrationIdentifier: "987654325",
          legalRegistrationIdentifierScheme: "0192",
          additionalLegalInformation: "Foretaksregisteret",
          electronicAddress: "987654325",
          electronicAddressScheme: "0192" as const,
          vatArea: "non-EU" as const,
        },
        payment: VALID_PAYMENT,
      },
      {
        seller: {
          name: "Eksempel ApS",
          countryCode: "DK" as const,
          addressLine1: "Strøget 1",
          city: "København K",
          postCode: "1050",
          vatIdentifier: "DK12345674",
          legalRegistrationIdentifier: "12345674",
          legalRegistrationIdentifierScheme: "0184",
          electronicAddress: "12345674",
          electronicAddressScheme: "0184" as const,
          vatArea: "EU" as const,
        },
        payment: VALID_PAYMENT,
      },
      {
        seller: {
          name: "Exempel AB",
          countryCode: "SE" as const,
          addressLine1: "Kungsgatan 1",
          city: "Stockholm",
          postCode: "11143",
          vatIdentifier: "SE556000000101",
          taxRegistrationIdentifier: "Godkänd för F-skatt",
          legalRegistrationIdentifier: "5560000001",
          legalRegistrationIdentifierScheme: "0007",
          electronicAddress: "5560000001",
          electronicAddressScheme: "0007" as const,
          vatArea: "EU" as const,
        },
        payment: VALID_PAYMENT,
      },
      {
        seller: {
          name: "Voorbeeld BV",
          countryCode: "BE" as const,
          addressLine1: "Wetstraat 1",
          city: "Brussel",
          postCode: "1000",
          vatIdentifier: "BE0200065765",
          legalRegistrationIdentifier: "0200065765",
          legalRegistrationIdentifierScheme: "0208",
          electronicAddress: "0200065765",
          electronicAddressScheme: "0208" as const,
          vatArea: "EU" as const,
        },
        payment: VALID_PAYMENT,
      },
      {
        seller: {
          name: "Voorbeeld B.V.",
          countryCode: "NL" as const,
          addressLine1: "Damrak 1",
          city: "Amsterdam",
          postCode: "1012 LG",
          vatIdentifier: "NL123456782B01",
          legalRegistrationIdentifier: "12345678",
          legalRegistrationIdentifierScheme: "0106",
          electronicAddress: "12345678",
          electronicAddressScheme: "0106" as const,
          vatArea: "EU" as const,
        },
        payment: VALID_PAYMENT,
      },
    ];
    for (const opts of nordicOptions) {
      const service = new EinvoiceModuleService(FAKE_CONTAINER, opts);
      expect(service.options.seller.countryCode).toBe(opts.seller.countryCode);
    }
    expect(
      () =>
        new EinvoiceModuleService(FAKE_CONTAINER, {
          seller: { ...VALID_SELLER, vatArea: "OTHER" as never },
          payment: VALID_PAYMENT,
        }),
    ).toThrow(/vatArea/);
  });

  it("rejects a seller without contact at startup — BR-DE-2 would otherwise refuse every order (P-55)", () => {
    for (const contact of [undefined, { name: "", telephone: "+49 30 1", email: "a@b.example" }]) {
      expect(
        () =>
          new EinvoiceModuleService(FAKE_CONTAINER, {
            seller: { ...VALID_SELLER, contact: contact as never },
            payment: VALID_PAYMENT,
          }),
      ).toThrow(InvalidEinvoiceModuleOptionsError);
    }
  });

  it("rejects a seller without a street at startup — §14 Abs. 4 Nr. 1 UStG needs the seller's full address (P-60)", () => {
    for (const addressLine1 of [undefined, " "]) {
      expect(
        () =>
          new EinvoiceModuleService(FAKE_CONTAINER, {
            seller: { ...VALID_SELLER, addressLine1 },
            payment: VALID_PAYMENT,
          }),
      ).toThrow(InvalidEinvoiceModuleOptionsError);
    }
  });

  it("rejects a seller missing vatIdentifier, even though CommerceParty leaves it optional for a buyer", () => {
    const sellerWithoutVatId: Record<string, unknown> = { ...VALID_SELLER };
    delete sellerWithoutVatId["vatIdentifier"];
    expect(
      () =>
        new EinvoiceModuleService(FAKE_CONTAINER, {
          seller: sellerWithoutVatId as typeof VALID_SELLER,
          payment: VALID_PAYMENT,
        }),
    ).toThrow(/vatIdentifier/);
  });

  it("rejects a seller missing electronicAddress/electronicAddressScheme (BR-62, found by a real KoSIT rejection)", () => {
    const sellerWithoutAddress: Record<string, unknown> = { ...VALID_SELLER };
    delete sellerWithoutAddress["electronicAddress"];
    delete sellerWithoutAddress["electronicAddressScheme"];
    expect(
      () =>
        new EinvoiceModuleService(FAKE_CONTAINER, {
          seller: sellerWithoutAddress as typeof VALID_SELLER,
          payment: VALID_PAYMENT,
        }),
    ).toThrow(/electronicAddress/);
  });

  it("rejects options missing payment.means (BR-DE-1, found by a real KoSIT rejection)", () => {
    expect(
      () =>
        new EinvoiceModuleService(FAKE_CONTAINER, {
          seller: VALID_SELLER,
          payment: undefined as never,
        }),
    ).toThrow(/payment/);
  });

  // T-073: `standalone.basePdf` is a plain merchant-supplied hook, not something this constructor
  // validates (unlike `seller`/`payment`, there's no KoSIT rule an *absent* hook could ever fail) — this
  // only confirms accepting it doesn't trip `assertValidOptions` and that it's held unchanged, the same
  // way the very first test above confirms for the options object as a whole.
  it("accepts options.standalone.basePdf and holds it unchanged", () => {
    const basePdf = async () => new Uint8Array([1, 2, 3]);
    const service = new EinvoiceModuleService(FAKE_CONTAINER, {
      seller: VALID_SELLER,
      payment: VALID_PAYMENT,
      standalone: { basePdf },
    });
    expect(service.options.standalone?.basePdf).toBe(basePdf);
  });

  // P-68 (M-040): the Webbers mode is gone; a configuration that still sets it must not start as if the
  // plugin issued documents the way it describes.
  it("rejects options.integration at startup — embedding the XML into another plugin's PDF is not supported", () => {
    expect(
      () =>
        new EinvoiceModuleService(FAKE_CONTAINER, {
          seller: VALID_SELLER,
          payment: VALID_PAYMENT,
          integration: { kind: "webbers" },
        } as never),
    ).toThrow(/options\.integration is not supported/);
  });

  it("warns at startup when another invoice plugin is registered — two invoices for one supply (P-68)", () => {
    const warn = vi.fn();
    new EinvoiceModuleService(
      {
        ...FAKE_CONTAINER,
        logger: { warn },
        configModule: {
          plugins: [{ resolve: "@webbers/invoices-medusa", options: {} }],
          modules: {},
        },
      },
      { seller: VALID_SELLER, payment: VALID_PAYMENT },
    );
    expect(warn).toHaveBeenCalledTimes(1);
    expect(warn.mock.calls[0]?.[0]).toMatch(/@webbers\/invoices-medusa/);
  });

  it("stays silent without another invoice plugin", () => {
    const warn = vi.fn();
    new EinvoiceModuleService(
      {
        ...FAKE_CONTAINER,
        logger: { warn },
        configModule: { plugins: ["@normwerk/einvoice-medusa"], modules: { einvoice: {} } },
      },
      { seller: VALID_SELLER, payment: VALID_PAYMENT },
    );
    expect(warn).not.toHaveBeenCalled();
  });
});

describe("EinvoiceModuleService.recordDocumentIfAbsent (P-49)", () => {
  const INPUT = {
    type: "invoice" as const,
    orderId: "order_01",
    idempotencyKey: "ful_01",
    documentNumber: "RE-2026-0001",
    xmlFileId: "file_xml",
    pdfFileId: null,
  };

  function serviceWith(
    create: () => Promise<unknown>,
    list: () => Promise<unknown[]>,
  ): EinvoiceModuleService {
    const service = new EinvoiceModuleService(FAKE_CONTAINER, {
      seller: VALID_SELLER,
      payment: VALID_PAYMENT,
    });
    Object.assign(service, { createEinvoiceDocuments: create, listEinvoiceDocuments: list });
    return service;
  }

  it("reports a lost race as created: false — for the MedusaError Medusa's own repository turns a unique violation into, not only a raw MikroORM exception", async () => {
    // What `@medusajs/utils`' dbErrorMapper really throws for a UNIQUE violation: type invalid_data,
    // name "Error" — the shape an earlier `error.name` check never matched.
    const mapped = new MedusaError(
      MedusaError.Types.INVALID_DATA,
      "Einvoice document with type: invoice, idempotency_key: ful_01, already exists.",
    );
    const winner = { id: "doc_winner" };
    const service = serviceWith(
      async () => {
        throw mapped;
      },
      async () => [winner],
    );
    await expect(service.recordDocumentIfAbsent(INPUT)).resolves.toEqual({
      document: winner,
      created: false,
    });
  });

  it("rethrows the original error when no document exists for the key — the insert failed for another reason", async () => {
    const failure = new Error("connection reset");
    const service = serviceWith(
      async () => {
        throw failure;
      },
      async () => [],
    );
    await expect(service.recordDocumentIfAbsent(INPUT)).rejects.toBe(failure);
  });
});

describe("EinvoiceModuleService refusals (P-63)", () => {
  const INPUT = {
    type: "invoice" as const,
    orderId: "order_01",
    idempotencyKey: "ful_01",
    code: "INVOICE_VAT_ABOVE_CHARGED",
    details: { charged: "20.00" },
  };

  function serviceWith(methods: Record<string, unknown>): EinvoiceModuleService {
    const service = new EinvoiceModuleService(FAKE_CONTAINER, {
      seller: VALID_SELLER,
      payment: VALID_PAYMENT,
    });
    Object.assign(service, methods);
    return service;
  }

  it("records a refusal once per key, and a retry refused again updates it", async () => {
    const created = { id: "einvref_1" };
    const createEinvoiceRefusals = vi.fn(async () => created);
    const updateEinvoiceRefusals = vi.fn(async (data: unknown) => data);
    const fresh = serviceWith({
      listEinvoiceRefusals: async () => [],
      createEinvoiceRefusals,
      updateEinvoiceRefusals,
    });
    await expect(fresh.recordRefusal(INPUT)).resolves.toBe(created);
    expect(createEinvoiceRefusals).toHaveBeenCalledWith({
      type: "invoice",
      order_id: "order_01",
      idempotency_key: "ful_01",
      code: "INVOICE_VAT_ABOVE_CHARGED",
      details: { charged: "20.00" },
    });

    const again = serviceWith({
      listEinvoiceRefusals: async () => [{ id: "einvref_1" }],
      createEinvoiceRefusals,
      updateEinvoiceRefusals,
    });
    await again.recordRefusal({ ...INPUT, code: "INVOICE_TOTAL_MISMATCH" });
    expect(updateEinvoiceRefusals).toHaveBeenCalledWith({
      id: "einvref_1",
      code: "INVOICE_TOTAL_MISMATCH",
      details: { charged: "20.00" },
    });
    expect(createEinvoiceRefusals).toHaveBeenCalledTimes(1);
  });

  it("updates the winner's row when a concurrent insert loses the unique index", async () => {
    let listed = 0;
    const updateEinvoiceRefusals = vi.fn(async (data: unknown) => data);
    const service = serviceWith({
      listEinvoiceRefusals: async () => (listed++ === 0 ? [] : [{ id: "einvref_winner" }]),
      createEinvoiceRefusals: async () => {
        throw new MedusaError(MedusaError.Types.INVALID_DATA, "already exists");
      },
      updateEinvoiceRefusals,
    });
    await service.recordRefusal(INPUT);
    expect(updateEinvoiceRefusals).toHaveBeenCalledWith(
      expect.objectContaining({ id: "einvref_winner" }),
    );
  });

  it("clears the refusal once the document is issued", async () => {
    const deleteEinvoiceRefusals = vi.fn(async () => undefined);
    const service = serviceWith({
      listEinvoiceRefusals: async () => [{ id: "einvref_1" }],
      deleteEinvoiceRefusals,
    });
    await service.clearRefusal("invoice", "ful_01");
    expect(deleteEinvoiceRefusals).toHaveBeenCalledWith(["einvref_1"]);
  });

  it("updates delivery status on an issued document", async () => {
    const updateEinvoiceDocuments = vi.fn(async (data: unknown) => data);
    const service = serviceWith({ updateEinvoiceDocuments });
    await service.setDeliveryStatus("einvdoc_1", {
      status: "delivered",
      transmissionId: "tx-1",
      provider: "recommand",
      error: null,
    });
    expect(updateEinvoiceDocuments).toHaveBeenCalledWith({
      id: "einvdoc_1",
      delivery_status: "delivered",
      delivery_transmission_id: "tx-1",
      delivery_provider: "recommand",
      delivery_error: null,
    });
  });
});

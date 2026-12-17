import {
  DefaultOrderByCodeAccessStrategy,
  dummyPaymentHandler,
  LanguageCode,
  mergeConfig,
} from "@vendure/core";
import {
  createTestEnvironment,
  PostgresInitializer,
  registerInitializer,
  SqljsInitializer,
  testConfig,
} from "@vendure/testing";
import gql from "graphql-tag";
import { mkdirSync, mkdtempSync, readdirSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { EinvoiceVendurePlugin } from "../plugin.js";

const E2E_PORT = Number(process.env["EINVOICE_VENDURE_E2E_PORT"] ?? 3155);

const dbDir = mkdtempSync(path.join(tmpdir(), "vendure-einvoice-e2e-db-"));
const storageDir = mkdtempSync(path.join(tmpdir(), "vendure-einvoice-e2e-files-"));

if (process.env["EINVOICE_VENDURE_E2E_DB"] === "postgres") {
  registerInitializer("postgres", new PostgresInitializer());
} else {
  registerInitializer("sqljs", new SqljsInitializer(dbDir, 100));
}

function listFilesRecursive(dir: string): string[] {
  const entries = readdirSync(dir, { withFileTypes: true });
  return entries.flatMap((entry) => {
    const full = path.join(dir, entry.name);
    return entry.isDirectory() ? listFilesRecursive(full) : [full];
  });
}

async function pollUntil<T>(fn: () => Promise<T | undefined>, timeoutMs = 10000): Promise<T> {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    const value = await fn();
    if (value !== undefined) return value;
    await new Promise((resolve) => setTimeout(resolve, 100));
  }
  throw new Error("Timed out waiting for async e-invoice processing");
}

const config = mergeConfig(testConfig, {
  apiOptions: { port: E2E_PORT },
  authOptions: { requireVerification: false },
  ...(process.env["EINVOICE_VENDURE_E2E_DB"] === "postgres"
    ? {
        dbConnectionOptions: {
          type: "postgres" as const,
          host: process.env["EINVOICE_VENDURE_PG_HOST"] ?? "localhost",
          port: Number(process.env["EINVOICE_VENDURE_PG_PORT"] ?? 5432),
          username: process.env["EINVOICE_VENDURE_PG_USER"] ?? "postgres",
          password: process.env["EINVOICE_VENDURE_PG_PASSWORD"] ?? "postgres",
        },
      }
    : {}),
  orderOptions: {
    orderByCodeAccessStrategy: new DefaultOrderByCodeAccessStrategy("150ms"),
  },
  paymentOptions: {
    paymentMethodHandlers: [dummyPaymentHandler],
  },
  plugins: [
    EinvoiceVendurePlugin.init({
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
      payment: {
        means: "58",
        iban: "DE89370400440532013000",
      },
      storageDir,
      basePdf: async (invoice) => {
        const { renderInvoicePdf } = await import("@normwerk/einvoice-pdfa");
        return renderInvoicePdf(invoice);
      },
      now: () => new Date("2026-04-15T10:00:00.000Z"),
    }),
  ],
});

const GET_ACTIVE_CHANNEL = gql`
  query {
    activeChannel {
      id
      defaultTaxZone {
        id
      }
      defaultShippingZone {
        id
      }
    }
    zones {
      items {
        id
        name
      }
    }
  }
`;

const UPDATE_CHANNEL = gql`
  mutation UpdateChannel($input: UpdateChannelInput!) {
    updateChannel(input: $input) {
      ... on Channel {
        id
        defaultCurrencyCode
        pricesIncludeTax
      }
    }
  }
`;

const CREATE_PRODUCT = gql`
  mutation CreateProduct($input: CreateProductInput!) {
    createProduct(input: $input) {
      id
    }
  }
`;

const CREATE_VARIANTS = gql`
  mutation CreateVariants($input: [CreateProductVariantInput!]!) {
    createProductVariants(input: $input) {
      id
      sku
    }
  }
`;

const CREATE_CUSTOMER = gql`
  mutation CreateCustomer($input: CreateCustomerInput!, $password: String) {
    createCustomer(input: $input, password: $password) {
      ... on Customer {
        id
        emailAddress
      }
      ... on ErrorResult {
        errorCode
        message
      }
    }
  }
`;

const SHOP_LOGIN = gql`
  mutation Login($username: String!, $password: String!) {
    login(username: $username, password: $password) {
      ... on CurrentUser {
        id
        identifier
      }
      ... on ErrorResult {
        errorCode
        message
      }
    }
  }
`;

const ADD_ITEM_TO_ORDER = gql`
  mutation AddItem($productVariantId: ID!, $quantity: Int!) {
    addItemToOrder(productVariantId: $productVariantId, quantity: $quantity) {
      ... on Order {
        id
        code
        lines {
          id
          quantity
        }
      }
      ... on ErrorResult {
        errorCode
        message
      }
    }
  }
`;

const SET_SHIPPING_ADDRESS = gql`
  mutation SetShipAddr($input: CreateAddressInput!) {
    setOrderShippingAddress(input: $input) {
      ... on Order {
        id
      }
    }
  }
`;

const SET_BILLING_ADDRESS = gql`
  mutation SetBillAddr($input: CreateAddressInput!) {
    setOrderBillingAddress(input: $input) {
      ... on Order {
        id
      }
    }
  }
`;

const ELIGIBLE_SHIPPING_METHODS = gql`
  query {
    eligibleShippingMethods {
      id
      name
    }
  }
`;

const SET_SHIPPING_METHOD = gql`
  mutation SetShipMethod($ids: [ID!]!) {
    setOrderShippingMethod(shippingMethodId: $ids) {
      ... on Order {
        id
      }
    }
  }
`;

const TRANSITION_ORDER_STATE = gql`
  mutation TransitionOrder($state: String!) {
    transitionOrderToState(state: $state) {
      ... on Order {
        id
        state
      }
      ... on ErrorResult {
        errorCode
        message
      }
    }
  }
`;

const ADD_PAYMENT = gql`
  mutation AddPayment($input: PaymentInput!) {
    addPaymentToOrder(input: $input) {
      ... on Order {
        id
        code
        state
        totalWithTax
        payments {
          id
          state
          amount
        }
        lines {
          id
          quantity
        }
      }
      ... on ErrorResult {
        errorCode
        message
      }
    }
  }
`;

const ADD_FULFILLMENT = gql`
  mutation AddFulfillment($input: FulfillOrderInput!) {
    addFulfillmentToOrder(input: $input) {
      ... on Fulfillment {
        id
        state
      }
      ... on ErrorResult {
        errorCode
        message
      }
    }
  }
`;

const TRANSITION_FULFILLMENT = gql`
  mutation TransitionFulfillment($id: ID!, $state: String!) {
    transitionFulfillmentToState(id: $id, state: $state) {
      ... on Fulfillment {
        id
        state
      }
      ... on ErrorResult {
        errorCode
        message
      }
    }
  }
`;

const ADMIN_EINVOICE_DOCUMENTS = gql`
  query EinvoiceDocs($orderId: ID!) {
    einvoiceDocuments(orderId: $orderId) {
      id
      orderId
      fulfillmentId
      refundId
      documentNumber
      type
      format
      profile
      hasPdf
    }
  }
`;

const SHOP_EINVOICE_DOCUMENTS = gql`
  query OrderEinvoices($orderCode: String!) {
    orderEinvoiceDocuments(orderCode: $orderCode) {
      id
      orderId
      documentNumber
      type
      format
      profile
      hasPdf
    }
  }
`;

const REFUND_ORDER = gql`
  mutation RefundOrder($input: RefundOrderInput!) {
    refundOrder(input: $input) {
      ... on Refund {
        id
        state
        total
      }
      ... on ErrorResult {
        errorCode
        message
      }
    }
  }
`;

const SETTLE_REFUND = gql`
  mutation SettleRefund($input: SettleRefundInput!) {
    settleRefund(input: $input) {
      ... on Refund {
        id
        state
      }
      ... on ErrorResult {
        errorCode
        message
      }
    }
  }
`;

const ADMIN_EINVOICE_REFUSALS = gql`
  query EinvoiceRefusals($orderId: ID!) {
    einvoiceRefusals(orderId: $orderId) {
      id
      orderId
      fulfillmentId
      code
      reason
    }
  }
`;

const RUN_DRY_RUN = gql`
  mutation RunDryRun {
    runEinvoiceDryRun {
      schemaVersion
      orders
      fulfillments
      wouldIssue
      wouldIssueWithNotice
      wouldRefuse
      alreadyInvoiced
      reportJson
    }
  }
`;

const ADMIN_ASSETS = gql`
  query {
    assets {
      totalItems
    }
  }
`;

describe("@normwerk/einvoice-vendure real Vendure 3.8.3 E2E", () => {
  const { server, adminClient, shopClient } = createTestEnvironment(config);
  let variantId = "";

  beforeAll(async () => {
    await server.init({
      initialData: {
        defaultLanguage: LanguageCode.en,
        defaultZone: "DE",
        countries: [
          { code: "DE", name: "Germany", zone: "DE" },
          { code: "IT", name: "Italy", zone: "DE" },
        ],
        taxRates: [{ name: "DE Standard 19%", percentage: 19 }],
        shippingMethods: [{ name: "DHL Standard", price: 500, taxRate: 19 }],
        paymentMethods: [
          {
            name: "Dummy Payment",
            handler: {
              code: "dummy-payment-handler",
              arguments: [{ name: "automaticSettle", value: "true" }],
            },
          },
        ],
        collections: [],
      },
    });

    await adminClient.asSuperAdmin();

    const channelData = await adminClient.query<{
      activeChannel: { id: string };
      zones: { items: { id: string; name: string }[] };
    }>(GET_ACTIVE_CHANNEL);
    const deZone = channelData.zones.items.find((z) => z.name === "DE");
    if (!deZone) {
      throw new Error("Expected DE zone in test environment");
    }

    await adminClient.query(UPDATE_CHANNEL, {
      input: {
        id: channelData.activeChannel.id,
        defaultTaxZoneId: deZone.id,
        defaultShippingZoneId: deZone.id,
        defaultCurrencyCode: "EUR",
        availableCurrencyCodes: ["EUR"],
        pricesIncludeTax: false,
      },
    });

    const { createProduct } = await adminClient.query<{ createProduct: { id: string } }>(
      CREATE_PRODUCT,
      {
        input: {
          translations: [
            {
              languageCode: LanguageCode.en,
              name: "Test Widget",
              slug: "test-widget",
              description: "Test widget",
            },
          ],
        },
      },
    );
    const { createProductVariants } = await adminClient.query<{
      createProductVariants: { id: string }[];
    }>(CREATE_VARIANTS, {
      input: [
        {
          productId: createProduct.id,
          sku: "WIDGET-E2E",
          price: 10000,
          stockOnHand: 20,
          translations: [{ languageCode: LanguageCode.en, name: "Test Widget" }],
        },
      ],
    });
    const firstVariant = createProductVariants[0];
    if (!firstVariant) {
      throw new Error("Expected created product variant");
    }
    variantId = firstVariant.id;

    await adminClient.query(CREATE_CUSTOMER, {
      input: {
        firstName: "Buyer",
        lastName: "One",
        emailAddress: "buyer1@kunde.example",
        customFields: { vatId: "DE111222333" },
      },
      password: "buyer1-password",
    });
    await adminClient.query(CREATE_CUSTOMER, {
      input: {
        firstName: "Buyer",
        lastName: "Two",
        emailAddress: "buyer2@other.example",
      },
      password: "buyer2-password",
    });
  });

  afterAll(async () => {
    await server.destroy();
    rmSync(dbDir, { recursive: true, force: true });
    rmSync(storageDir, { recursive: true, force: true });
  });

  it("issues XML + PDF/A-3 on Shipped fulfillment, enforces Shop/REST security, credits on Settled refund, and runs dry-run without writes", async () => {
    // 1. Place and pay order as Buyer 1
    await shopClient.query(SHOP_LOGIN, {
      username: "buyer1@kunde.example",
      password: "buyer1-password",
    });
    await shopClient.query(ADD_ITEM_TO_ORDER, { productVariantId: variantId, quantity: 2 });
    await shopClient.query(SET_SHIPPING_ADDRESS, {
      input: {
        fullName: "Buyer One",
        company: "Kunde Eins GmbH",
        streetLine1: "Kundenstraße 10",
        city: "München",
        postalCode: "80331",
        countryCode: "DE",
      },
    });
    await shopClient.query(SET_BILLING_ADDRESS, {
      input: {
        fullName: "Buyer One",
        company: "Kunde Eins GmbH",
        streetLine1: "Kundenstraße 10",
        city: "München",
        postalCode: "80331",
        countryCode: "DE",
      },
    });
    const { eligibleShippingMethods } = await shopClient.query<{
      eligibleShippingMethods: { id: string }[];
    }>(ELIGIBLE_SHIPPING_METHODS);
    const firstShippingMethod = eligibleShippingMethods[0];
    if (!firstShippingMethod) {
      throw new Error("Expected eligible shipping method");
    }
    await shopClient.query(SET_SHIPPING_METHOD, { ids: [firstShippingMethod.id] });
    await shopClient.query(TRANSITION_ORDER_STATE, { state: "ArrangingPayment" });

    const { addPaymentToOrder: paidOrder } = await shopClient.query<{
      addPaymentToOrder: {
        id: string;
        code: string;
        state: string;
        payments: { id: string; state: string }[];
        lines: { id: string; quantity: number }[];
      };
    }>(ADD_PAYMENT, {
      input: { method: "dummy-payment", metadata: {} },
    });
    expect(paidOrder.state).toBe("PaymentSettled");

    // 2. Fulfill and transition to Shipped
    const { addFulfillmentToOrder: fulfillment } = await adminClient.query<{
      addFulfillmentToOrder: { id: string; state: string };
    }>(ADD_FULFILLMENT, {
      input: {
        handler: {
          code: "manual-fulfillment",
          arguments: [
            { name: "method", value: "DHL" },
            { name: "trackingCode", value: "TRK-E2E" },
          ],
        },
        lines: paidOrder.lines.map((l) => ({ orderLineId: l.id, quantity: l.quantity })),
      },
    });

    await adminClient.query(TRANSITION_FULFILLMENT, {
      id: fulfillment.id,
      state: "Shipped",
    });

    // 3. Poll until invoice is issued
    const invoiceDoc = await pollUntil(async () => {
      const { einvoiceDocuments } = await adminClient.query<{
        einvoiceDocuments: {
          id: string;
          orderId: string;
          documentNumber: string;
          type: string;
          format: string;
          profile: string;
          hasPdf: boolean;
        }[];
      }>(ADMIN_EINVOICE_DOCUMENTS, { orderId: paidOrder.id });
      return einvoiceDocuments.find((d) => d.type === "invoice");
    });

    expect(invoiceDoc.documentNumber).toBe("RE-2026-0001");
    expect(invoiceDoc.format).toBe("cii");
    expect(invoiceDoc.hasPdf).toBe(true);

    // 4. Verify private storage and zero public Asset rows
    const { assets } = await adminClient.query<{ assets: { totalItems: number } }>(ADMIN_ASSETS);
    expect(assets.totalItems).toBe(0);
    const storedBeforeDryRun = listFilesRecursive(storageDir);
    expect(storedBeforeDryRun.some((f) => f.endsWith("RE-2026-0001.xml"))).toBe(true);
    expect(storedBeforeDryRun.some((f) => f.endsWith("RE-2026-0001.pdf"))).toBe(true);

    // 5. Verify Shop API ownership & guest expiry boundary
    const ownerShopDocs = await shopClient.query<{
      orderEinvoiceDocuments: { documentNumber: string }[];
    }>(SHOP_EINVOICE_DOCUMENTS, { orderCode: paidOrder.code });
    expect(ownerShopDocs.orderEinvoiceDocuments).toHaveLength(1);
    expect(ownerShopDocs.orderEinvoiceDocuments[0]?.documentNumber).toBe("RE-2026-0001");

    // Wrong logged-in customer is rejected
    await shopClient.query(SHOP_LOGIN, {
      username: "buyer2@other.example",
      password: "buyer2-password",
    });
    await expect(
      shopClient.query(SHOP_EINVOICE_DOCUMENTS, { orderCode: paidOrder.code }),
    ).rejects.toThrow();

    // Expired anonymous guest is rejected (anonymousAccessDuration = 150ms)
    await shopClient.asAnonymousUser();
    await new Promise((resolve) => setTimeout(resolve, 200));
    await expect(
      shopClient.query(SHOP_EINVOICE_DOCUMENTS, { orderCode: paidOrder.code }),
    ).rejects.toThrow();

    // 6. Verify Admin REST rejects Shop-created session with 403 and allows Admin session
    await shopClient.asUserWithCredentials("superadmin", "superadmin");
    const shopAdminAttempt = await shopClient.fetch(
      `http://localhost:${E2E_PORT}/einvoice-admin/documents/${invoiceDoc.id}/xml`,
    );
    expect(shopAdminAttempt.status).toBe(403);

    const adminXmlRes = await adminClient.fetch(
      `http://localhost:${E2E_PORT}/einvoice-admin/documents/${invoiceDoc.id}/xml`,
    );
    expect(adminXmlRes.status).toBe(200);
    expect(adminXmlRes.headers.get("content-disposition")).toContain("RE-2026-0001.xml");
    expect(adminXmlRes.headers.get("x-content-type-options")).toBe("nosniff");
    const xmlText = await adminXmlRes.text();
    expect(xmlText).toContain("CrossIndustryInvoice");
    expect(xmlText).toContain("RE-2026-0001");

    const adminPdfRes = await adminClient.fetch(
      `http://localhost:${E2E_PORT}/einvoice-admin/documents/${invoiceDoc.id}/pdf`,
    );
    expect(adminPdfRes.status).toBe(200);
    const pdfBuf = Buffer.from(await adminPdfRes.arrayBuffer());
    expect(pdfBuf.subarray(0, 4).toString("ascii")).toBe("%PDF");

    const xmlOutDir = process.env["EINVOICE_VENDURE_E2E_XML_OUT"];
    if (xmlOutDir) {
      mkdirSync(xmlOutDir, { recursive: true });
      writeFileSync(path.join(xmlOutDir, "RE-2026-0001.xml"), xmlText, "utf8");
      writeFileSync(path.join(xmlOutDir, "RE-2026-0001.pdf"), pdfBuf);
    }

    // 7. Issue partial refund and settle -> generates Credit Note (381)
    const firstPayment = paidOrder.payments[0];
    if (!firstPayment) {
      throw new Error("Expected order payment");
    }
    const { refundOrder: refund } = await adminClient.query<{
      refundOrder: { id: string; state: string; total: number };
    }>(REFUND_ORDER, {
      input: {
        paymentId: firstPayment.id,
        amount: 5950,
        reason: "Partial return",
      },
    });
    if (refund.state !== "Settled") {
      await adminClient.query(SETTLE_REFUND, {
        input: { id: refund.id, transactionId: "tx-refund-1" },
      });
    }

    const creditNoteDoc = await pollUntil(async () => {
      const { einvoiceDocuments } = await adminClient.query<{
        einvoiceDocuments: {
          id: string;
          documentNumber: string;
          type: string;
          hasPdf: boolean;
        }[];
      }>(ADMIN_EINVOICE_DOCUMENTS, { orderId: paidOrder.id });
      return einvoiceDocuments.find((d) => d.type === "credit-note");
    });
    expect(creditNoteDoc.documentNumber).toBe("GS-2026-0001");
    expect(creditNoteDoc.hasPdf).toBe(true);

    const cnXmlRes = await adminClient.fetch(
      `http://localhost:${E2E_PORT}/einvoice-admin/documents/${creditNoteDoc.id}/xml`,
    );
    expect(cnXmlRes.status).toBe(200);
    const cnXml = await cnXmlRes.text();
    expect(cnXml).toContain("<ram:TypeCode>381</ram:TypeCode>");
    expect(cnXml).toContain("GS-2026-0001");

    const xmlOutDirCn = process.env["EINVOICE_VENDURE_E2E_XML_OUT"];
    if (xmlOutDirCn) {
      mkdirSync(xmlOutDirCn, { recursive: true });
      writeFileSync(path.join(xmlOutDirCn, "GS-2026-0001.xml"), cnXml, "utf8");
    }

    // 8. Run EinvoiceDryRunService via GraphQL and verify zero extra files/docs created
    const filesBeforeDryRun = listFilesRecursive(storageDir).sort();
    const { runEinvoiceDryRun: dryRun } = await adminClient.query<{
      runEinvoiceDryRun: {
        schemaVersion: number;
        orders: number;
        alreadyInvoiced: number;
        wouldIssue: number;
      };
    }>(RUN_DRY_RUN);
    expect(dryRun.schemaVersion).toBe(1);
    expect(dryRun.orders).toBe(1);
    expect(dryRun.alreadyInvoiced).toBe(1);
    expect(dryRun.wouldIssue).toBe(0);

    const { einvoiceDocuments: docsAfterDryRun } = await adminClient.query<{
      einvoiceDocuments: { id: string }[];
    }>(ADMIN_EINVOICE_DOCUMENTS, { orderId: paidOrder.id });
    expect(docsAfterDryRun).toHaveLength(2);
    expect(listFilesRecursive(storageDir).sort()).toEqual(filesBeforeDryRun);
  });

  it("records EinvoiceRefusal for an unsupported clearance country (IT) without allocating a number", async () => {
    await shopClient.query(SHOP_LOGIN, {
      username: "buyer1@kunde.example",
      password: "buyer1-password",
    });
    await shopClient.query(ADD_ITEM_TO_ORDER, { productVariantId: variantId, quantity: 1 });
    await shopClient.query(SET_SHIPPING_ADDRESS, {
      input: {
        fullName: "Buyer One",
        company: "Milano SRL",
        streetLine1: "Via Roma 1",
        city: "Milano",
        postalCode: "20121",
        countryCode: "DE",
      },
    });
    await shopClient.query(SET_BILLING_ADDRESS, {
      input: {
        fullName: "Buyer One",
        company: "Milano SRL",
        streetLine1: "Via Roma 1",
        city: "Milano",
        postalCode: "20121",
        countryCode: "IT",
      },
    });
    const { eligibleShippingMethods } = await shopClient.query<{
      eligibleShippingMethods: { id: string }[];
    }>(ELIGIBLE_SHIPPING_METHODS);
    const firstShippingMethod = eligibleShippingMethods[0];
    if (!firstShippingMethod) {
      throw new Error("Expected eligible shipping method");
    }
    await shopClient.query(SET_SHIPPING_METHOD, { ids: [firstShippingMethod.id] });
    await shopClient.query(TRANSITION_ORDER_STATE, { state: "ArrangingPayment" });

    const { addPaymentToOrder: paidOrder } = await shopClient.query<{
      addPaymentToOrder: {
        id: string;
        lines: { id: string; quantity: number }[];
      };
    }>(ADD_PAYMENT, {
      input: { method: "dummy-payment", metadata: {} },
    });

    const { addFulfillmentToOrder: fulfillment } = await adminClient.query<{
      addFulfillmentToOrder: { id: string };
    }>(ADD_FULFILLMENT, {
      input: {
        handler: {
          code: "manual-fulfillment",
          arguments: [
            { name: "method", value: "DHL" },
            { name: "trackingCode", value: "TRK-IT" },
          ],
        },
        lines: paidOrder.lines.map((l) => ({ orderLineId: l.id, quantity: l.quantity })),
      },
    });
    await adminClient.query(TRANSITION_FULFILLMENT, {
      id: fulfillment.id,
      state: "Shipped",
    });

    const refusal = await pollUntil(async () => {
      const { einvoiceRefusals } = await adminClient.query<{
        einvoiceRefusals: { id: string; code: string; reason: string }[];
      }>(ADMIN_EINVOICE_REFUSALS, { orderId: paidOrder.id });
      return einvoiceRefusals[0];
    });
    expect(refusal.code).toBe("UNSUPPORTED_BUYER_COUNTRY_CLEARANCE");
  });
});

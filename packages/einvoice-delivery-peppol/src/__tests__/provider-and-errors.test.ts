import { describe, expect, it, vi } from "vitest";
import {
  DeliveryError,
  formatPeppolParticipant,
  MockDeliveryProvider,
  RecommandDeliveryProvider,
  type DeliveryRequest,
} from "../index.js";

const SAMPLE_REQUEST: DeliveryRequest = {
  ublXml: "<Invoice/>",
  sender: { scheme: "9930", id: "DE123456789" },
  recipient: { scheme: "0208", id: "0123456789" },
  documentKind: "invoice",
  documentNumber: "RE-2026-0001",
};

function jsonResponse(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { "Content-Type": "application/json" },
  });
}

describe("DeliveryError and formatPeppolParticipant", () => {
  it("formats Peppol participant as scheme:id", () => {
    expect(formatPeppolParticipant({ scheme: "9930", id: "DE123456789" })).toBe("9930:DE123456789");
  });

  it("constructs DeliveryError with docsUrl, retryable default, and optional httpStatus", () => {
    const basic = new DeliveryError("PEPPOL_TIMEOUT", "Timed out");
    expect(basic.name).toBe("DeliveryError");
    expect(basic.code).toBe("PEPPOL_TIMEOUT");
    expect(basic.docsUrl).toBe("https://normwerk.dev/einvoice/docs/errors#peppol-timeout");
    expect(basic.retryable).toBe(false);
    expect(basic.httpStatus).toBeUndefined();

    const withOptions = new DeliveryError("PEPPOL_RATE_LIMITED", "Slow down", {
      retryable: true,
      httpStatus: 429,
    });
    expect(withOptions.retryable).toBe(true);
    expect(withOptions.httpStatus).toBe(429);
  });
});

describe("MockDeliveryProvider", () => {
  it("tracks lookups, sends, and status polls including pending -> delivered transitions", async () => {
    const mock = new MockDeliveryProvider({
      participants: {
        "0208:0123456789": {
          registered: true,
          documentSupported: true,
          smpUrl: "https://smp.test",
          serviceProvider: "TestAP",
        },
        "0208:0000000000": {
          registered: false,
        },
      },
      statuses: {
        "mock-tx-1": [
          { transmissionId: "mock-tx-1", status: "pending", channel: "peppol" },
          {
            transmissionId: "mock-tx-1",
            status: "delivered",
            channel: "peppol",
            peppolMessageId: "msg-1",
          },
        ],
        "mock-tx-fixed": {
          transmissionId: "mock-tx-fixed",
          status: "failed",
          failureReason: "Rejected",
        },
      },
    });

    expect(await mock.lookupParticipant("0208", "0123456789")).toEqual({
      registered: true,
      participant: "0208:0123456789",
      documentSupported: true,
      smpUrl: "https://smp.test",
      serviceProvider: "TestAP",
    });

    const delivered = await mock.send(SAMPLE_REQUEST);
    expect(delivered).toMatchObject({
      transmissionId: "mock-tx-1",
      channel: "peppol",
      status: "delivered",
    });

    const notOnPeppol = await mock.send({
      ...SAMPLE_REQUEST,
      recipient: { scheme: "0208", id: "0000000000" },
    });
    expect(notOnPeppol).toEqual({
      transmissionId: "",
      channel: "peppol",
      status: "not-on-peppol",
    });

    const defaultLookup = await mock.lookupParticipant("0192", "999999999", "urn:doc");
    expect(defaultLookup).toEqual({
      registered: true,
      participant: "0192:999999999",
      documentSupported: true,
    });

    expect((await mock.getStatus("mock-tx-1")).status).toBe("pending");
    expect((await mock.getStatus("mock-tx-1")).status).toBe("delivered");
    expect((await mock.getStatus("mock-tx-fixed")).status).toBe("failed");
    expect((await mock.getStatus("mock-tx-unknown")).status).toBe("delivered");
    expect(mock.sendCalls).toHaveLength(2);
    expect(mock.statusCalls).toHaveLength(4);
  });

  it("supports custom onSend handler and defaultRegistered=false", async () => {
    const mock = new MockDeliveryProvider({
      onSend: () => {
        throw new DeliveryError("PEPPOL_PROVIDER_UNAVAILABLE", "Down", { retryable: true });
      },
    });
    await expect(mock.send(SAMPLE_REQUEST)).rejects.toMatchObject({
      code: "PEPPOL_PROVIDER_UNAVAILABLE",
      retryable: true,
    });

    const unregistered = new MockDeliveryProvider({
      defaultRegistered: false,
      participants: { "0208:111": { registered: true } },
      statuses: { "tx-empty": [] },
    });
    expect(await unregistered.lookupParticipant("0208", "111")).toEqual({
      registered: true,
      participant: "0208:111",
    });
    expect(await unregistered.send(SAMPLE_REQUEST)).toEqual({
      transmissionId: "",
      channel: "peppol",
      status: "not-on-peppol",
    });
    expect(await unregistered.getStatus("tx-empty")).toEqual({
      transmissionId: "tx-empty",
      status: "delivered",
      channel: "peppol",
    });
  });
});

describe("RecommandDeliveryProvider edge cases", () => {
  it("validates required credentials at construction", () => {
    expect(
      () =>
        new RecommandDeliveryProvider({
          apiKey: "",
          apiSecret: "s",
          companyId: "c",
        }),
    ).toThrow(DeliveryError);
  });

  it("maps additional error shapes, supportedDocuments arrays, failed status, and network errors", async () => {
    const unsupportedDocTypeFetch = vi.fn(async () =>
      jsonResponse({ code: "document_type_unsupported" }, 422),
    );
    const provider = new RecommandDeliveryProvider({
      apiKey: "k",
      apiSecret: "s",
      companyId: "c",
      checkParticipantBeforeSend: false,
      fetch: unsupportedDocTypeFetch as unknown as typeof fetch,
    });
    await expect(provider.send(SAMPLE_REQUEST)).rejects.toMatchObject({
      code: "PEPPOL_DOCUMENT_TYPE_UNSUPPORTED",
    });

    // supportedDocuments array matching with string entry & success:false fallback
    const supportedArrFetch = vi.fn(async () =>
      jsonResponse({
        success: false,
        supportedDocuments: ["urn:doc:1"],
      }),
    );
    const arrProvider = new RecommandDeliveryProvider({
      apiKey: "k",
      apiSecret: "s",
      companyId: "c",
      fetch: supportedArrFetch as unknown as typeof fetch,
    });
    expect(await arrProvider.lookupParticipant("0208", "123", "urn:doc:1")).toMatchObject({
      registered: false,
      participant: "0208:123",
      documentSupported: true,
    });

    // Missing registration boolean in lookup response
    const missingRegFetch = vi.fn(async () => jsonResponse({ peppolAddress: "0208:123" }));
    const missingRegProvider = new RecommandDeliveryProvider({
      apiKey: "k",
      apiSecret: "s",
      companyId: "c",
      fetch: missingRegFetch as unknown as typeof fetch,
    });
    await expect(missingRegProvider.lookupParticipant("0208", "123")).rejects.toMatchObject({
      code: "PEPPOL_RESPONSE_INVALID",
    });

    // Send with default pending status (when omitted), deliveries metadata, and no doctypeId/idempotencyKey
    const minimalSendFetch = vi.fn(async () =>
      jsonResponse({
        id: "tx-min",
        deliveries: [
          {
            peppolMessageId: "m-1",
            peppolConversationId: "c-1",
            statusChangedAt: "2026-12-17T09:00:00Z",
          },
        ],
        receivedPeppolSignalMessage: "<Signal/>",
      }),
    );
    const minimalProvider = new RecommandDeliveryProvider({
      apiKey: "k",
      apiSecret: "s",
      companyId: "c",
      checkParticipantBeforeSend: false,
      fetch: minimalSendFetch as unknown as typeof fetch,
    });
    expect(
      await minimalProvider.send({
        ublXml: "<Invoice/>",
        sender: { scheme: "9930", id: "DE123456789" },
        recipient: { scheme: "0208", id: "0123456789" },
        documentKind: "invoice",
        documentNumber: "RE-1",
      }),
    ).toMatchObject({
      transmissionId: "tx-min",
      documentId: "tx-min",
      status: "pending",
      peppolMessageId: "m-1",
      peppolConversationId: "c-1",
      receiptSignal: "<Signal/>",
      statusChangedAt: "2026-12-17T09:00:00Z",
    });

    // Send returning immediate delivered / failed / not-on-peppol status
    for (const rawStatus of ["delivered", "error", "not-on-peppol"]) {
      const statusFetch = vi.fn(async () =>
        jsonResponse({ documentId: "tx-s", deliveryStatus: rawStatus }),
      );
      const statusProvider = new RecommandDeliveryProvider({
        apiKey: "k",
        apiSecret: "s",
        companyId: "c",
        checkParticipantBeforeSend: false,
        fetch: statusFetch as unknown as typeof fetch,
      });
      const res = await statusProvider.send(SAMPLE_REQUEST);
      expect(res.status).toBe(rawStatus === "error" ? "failed" : rawStatus);
    }

    // Failed delivery status with failureReason and email channel
    const failedStatusFetch = vi.fn(async () =>
      jsonResponse({
        document: {
          id: "tx-fail",
          deliveryStatus: "failed",
          deliveries: [
            {
              channel: "email",
              failureCategory: "validation",
              failureReason: "Schema invalid",
            },
          ],
        },
      }),
    );
    const failedProvider = new RecommandDeliveryProvider({
      apiKey: "k",
      apiSecret: "s",
      companyId: "c",
      fetch: failedStatusFetch as unknown as typeof fetch,
    });
    expect(await failedProvider.getStatus("tx-fail")).toEqual({
      transmissionId: "tx-fail",
      status: "failed",
      channel: "email",
      failureCategory: "validation",
      failureReason: "Schema invalid",
    });

    // Status with top-level failure fields, no channel/id, and fallback transmissionId
    const topLevelFailedFetch = vi.fn(async () =>
      jsonResponse({
        deliveryStatus: "failed",
        channel: "unknown-channel",
        failureCategory: "transport",
        failureReason: "AS4 rejected",
      }),
    );
    const topLevelFailedProvider = new RecommandDeliveryProvider({
      apiKey: "k",
      apiSecret: "s",
      companyId: "c",
      fetch: topLevelFailedFetch as unknown as typeof fetch,
    });
    expect(await topLevelFailedProvider.getStatus("tx-top")).toEqual({
      transmissionId: "tx-top",
      status: "failed",
      failureCategory: "transport",
      failureReason: "AS4 rejected",
    });

    // Unknown status and missing deliveryStatus and missing transmissionId
    const unknownStatusFetch = vi.fn(async () => jsonResponse({ deliveryStatus: "mystery" }));
    const unknownStatusProvider = new RecommandDeliveryProvider({
      apiKey: "k",
      apiSecret: "s",
      companyId: "c",
      fetch: unknownStatusFetch as unknown as typeof fetch,
    });
    await expect(unknownStatusProvider.getStatus("tx-1")).rejects.toMatchObject({
      code: "PEPPOL_RESPONSE_INVALID",
    });

    const missingStatusFetch = vi.fn(async () => jsonResponse({ id: "tx-1" }));
    const missingStatusProvider = new RecommandDeliveryProvider({
      apiKey: "k",
      apiSecret: "s",
      companyId: "c",
      fetch: missingStatusFetch as unknown as typeof fetch,
    });
    await expect(missingStatusProvider.getStatus("tx-1")).rejects.toMatchObject({
      code: "PEPPOL_RESPONSE_INVALID",
    });

    const missingTxFetch = vi.fn(async () => jsonResponse({ success: true }));
    const missingTxProvider = new RecommandDeliveryProvider({
      apiKey: "k",
      apiSecret: "s",
      companyId: "c",
      checkParticipantBeforeSend: false,
      fetch: missingTxFetch as unknown as typeof fetch,
    });
    await expect(missingTxProvider.send(SAMPLE_REQUEST)).rejects.toMatchObject({
      code: "PEPPOL_RESPONSE_INVALID",
    });

    // Non-object JSON response, empty response, and non-JSON 400 error
    const arrayFetch = vi.fn(async () => jsonResponse([1, 2, 3]));
    const arrayProvider = new RecommandDeliveryProvider({
      apiKey: "k",
      apiSecret: "s",
      companyId: "c",
      fetch: arrayFetch as unknown as typeof fetch,
    });
    await expect(arrayProvider.getStatus("tx-1")).rejects.toMatchObject({
      code: "PEPPOL_RESPONSE_INVALID",
    });

    const emptyFetch = vi.fn(async () => new Response("", { status: 200 }));
    const emptyProvider = new RecommandDeliveryProvider({
      apiKey: "k",
      apiSecret: "s",
      companyId: "c",
      fetch: emptyFetch as unknown as typeof fetch,
    });
    await expect(emptyProvider.getStatus("tx-1")).rejects.toMatchObject({
      code: "PEPPOL_RESPONSE_INVALID",
    });

    const badText400Fetch = vi.fn(async () => new Response("bad request", { status: 400 }));
    const badText400Provider = new RecommandDeliveryProvider({
      apiKey: "k",
      apiSecret: "s",
      companyId: "c",
      fetch: badText400Fetch as unknown as typeof fetch,
    });
    await expect(badText400Provider.getStatus("tx-1")).rejects.toMatchObject({
      code: "PEPPOL_VALIDATION_REJECTED",
      httpStatus: 400,
    });

    // Network failure (Error and non-Error) and direct AbortError and timer race timeout
    const networkErrFetch = vi.fn(async () => {
      throw new TypeError("fetch failed");
    });
    const networkProvider = new RecommandDeliveryProvider({
      apiKey: "k",
      apiSecret: "s",
      companyId: "c",
      fetch: networkErrFetch as unknown as typeof fetch,
    });
    await expect(networkProvider.getStatus("tx-1")).rejects.toMatchObject({
      code: "PEPPOL_PROVIDER_UNAVAILABLE",
      retryable: true,
    });

    const nonErrorThrowFetch = vi.fn(async () => {
      throw "socket closed";
    });
    const nonErrorProvider = new RecommandDeliveryProvider({
      apiKey: "k",
      apiSecret: "s",
      companyId: "c",
      fetch: nonErrorThrowFetch as unknown as typeof fetch,
    });
    await expect(nonErrorProvider.getStatus("tx-1")).rejects.toMatchObject({
      code: "PEPPOL_PROVIDER_UNAVAILABLE",
      retryable: true,
    });

    const abortErrFetch = vi.fn(async () => {
      throw new DOMException("Timed out", "TimeoutError");
    });
    const abortProvider = new RecommandDeliveryProvider({
      apiKey: "k",
      apiSecret: "s",
      companyId: "c",
      fetch: abortErrFetch as unknown as typeof fetch,
    });
    await expect(abortProvider.getStatus("tx-1")).rejects.toMatchObject({
      code: "PEPPOL_TIMEOUT",
      retryable: true,
    });

    const hangingFetch = vi.fn(() => new Promise<Response>(() => undefined));
    const hangingProvider = new RecommandDeliveryProvider({
      apiKey: "k",
      apiSecret: "s",
      companyId: "c",
      timeoutMs: 5,
      fetch: hangingFetch as unknown as typeof fetch,
    });
    await expect(hangingProvider.getStatus("tx-1")).rejects.toMatchObject({
      code: "PEPPOL_TIMEOUT",
      retryable: true,
    });
  });
});

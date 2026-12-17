import { createHmac } from "node:crypto";
import { readFileSync } from "node:fs";
import { describe, expect, it, vi } from "vitest";
import {
  DeliveryError,
  RecommandDeliveryProvider,
  verifyRecommandWebhookSignature,
  type DeliveryRequest,
} from "../index.js";

function loadFixture(name: string): string {
  return readFileSync(new URL(`./fixtures/${name}.json`, import.meta.url), "utf8");
}

function jsonResponse(body: string, status = 200): Response {
  return new Response(body, {
    status,
    headers: { "Content-Type": "application/json" },
  });
}

const SAMPLE_REQUEST: DeliveryRequest = {
  ublXml: "<Invoice><cbc:ID>RE-2026-0001</cbc:ID></Invoice>",
  sender: { scheme: "9930", id: "DE123456789" },
  recipient: { scheme: "0208", id: "0123456789" },
  documentKind: "invoice",
  documentNumber: "RE-2026-0001",
  doctypeId:
    "urn:oasis:names:specification:ubl:schema:xsd:Invoice-2::Invoice##urn:cen.eu:en16931:2017#compliant#urn:fdc:peppol.eu:2017:poacc:billing:3.0::2.1",
  idempotencyKey: "idem-01",
};

function makeProvider(
  fetchImpl: typeof fetch,
  overrides: Partial<ConstructorParameters<typeof RecommandDeliveryProvider>[0]> = {},
): RecommandDeliveryProvider {
  return new RecommandDeliveryProvider({
    apiKey: "key_test",
    apiSecret: "secret_test",
    companyId: "comp_01",
    baseUrl: "https://sandbox.recommand.example/",
    fetch: fetchImpl,
    ...overrides,
  });
}

describe("RecommandDeliveryProvider recorded replay", () => {
  it("performs SMP lookup hit via /api/v1/verify and /api/v1/verify-document-support with Basic auth", async () => {
    const calls: { url: string; init: RequestInit | undefined }[] = [];
    const fetchMock = vi.fn(async (input: string | URL | Request, init?: RequestInit) => {
      calls.push({ url: String(input), init });
      return jsonResponse(loadFixture("smp-hit"));
    });
    const provider = makeProvider(fetchMock as unknown as typeof fetch);

    const basicHit = await provider.lookupParticipant("0208", "0123456789");
    expect(basicHit).toEqual({
      registered: true,
      participant: "0208:0123456789",
      documentSupported: true,
      smpUrl: "https://smp.example.test/iso6523-actorid-upis%3A%3A0208%3A0123456789",
      serviceProvider: "Example AP",
    });

    const docHit = await provider.lookupParticipant("0208", "0123456789", SAMPLE_REQUEST.doctypeId);
    expect(docHit.registered).toBe(true);
    expect(docHit.documentSupported).toBe(true);

    expect(calls[0]?.url).toBe("https://sandbox.recommand.example/api/v1/verify");
    expect(calls[1]?.url).toBe("https://sandbox.recommand.example/api/v1/verify-document-support");
    const authHeader = (calls[0]?.init?.headers as Record<string, string>)["Authorization"];
    expect(authHeader).toBe(`Basic ${Buffer.from("key_test:secret_test").toString("base64")}`);
  });

  it("handles SMP miss and skips send without email fallback", async () => {
    const fetchMock = vi.fn<typeof fetch>(async () => jsonResponse(loadFixture("smp-miss")));
    const provider = makeProvider(fetchMock);

    const receipt = await provider.send(SAMPLE_REQUEST);

    expect(receipt).toEqual({
      transmissionId: "",
      channel: "peppol",
      status: "not-on-peppol",
    });
    expect(fetchMock).toHaveBeenCalledTimes(1);
    expect(String(fetchMock.mock.calls[0]?.[0])).toContain("/api/v1/verify-document-support");
  });

  it("handles SMP registered participant with unsupported document type and skips send", async () => {
    const fetchMock = vi.fn(async () => jsonResponse(loadFixture("smp-unsupported-doctype")));
    const provider = makeProvider(fetchMock as unknown as typeof fetch);

    const receipt = await provider.send(SAMPLE_REQUEST);

    expect(receipt).toEqual({
      transmissionId: "",
      channel: "peppol",
      status: "not-on-peppol",
    });
    expect(fetchMock).toHaveBeenCalledTimes(1);
  });

  it("checks SMP first, sends UBL XML with Idempotency-Key, and polls pending -> delivered with AS4 signal", async () => {
    const calls: { url: string; body: string | undefined; headers: Record<string, string> }[] = [];
    const responses = [
      jsonResponse(loadFixture("smp-hit")),
      jsonResponse(loadFixture("send-accepted")),
      jsonResponse(loadFixture("status-pending")),
      jsonResponse(loadFixture("status-delivered-as4")),
    ];
    let index = 0;
    const fetchMock = vi.fn(async (input: string | URL | Request, init?: RequestInit) => {
      calls.push({
        url: String(input),
        body: typeof init?.body === "string" ? init.body : undefined,
        headers: (init?.headers ?? {}) as Record<string, string>,
      });
      const response = responses[index++];
      if (response === undefined) throw new Error("unexpected fetch call");
      return response;
    });
    const provider = makeProvider(fetchMock as unknown as typeof fetch);

    const receipt = await provider.send(SAMPLE_REQUEST);
    expect(receipt).toMatchObject({
      transmissionId: "doc_tx_01",
      documentId: "doc_tx_01",
      channel: "peppol",
      status: "pending",
      statusChangedAt: "2026-12-17T08:00:00Z",
    });
    expect(calls[1]?.url).toBe("https://sandbox.recommand.example/api/v1/comp_01/send");
    expect(calls[1]?.headers["Idempotency-Key"]).toBe("idem-01");
    expect(JSON.parse(calls[1]?.body ?? "{}")).toEqual({
      recipient: "0208:0123456789",
      documentType: "xml",
      document: SAMPLE_REQUEST.ublXml,
      doctypeId: SAMPLE_REQUEST.doctypeId,
    });

    const firstPoll = await provider.getStatus("doc_tx_01");
    expect(firstPoll).toEqual({
      transmissionId: "doc_tx_01",
      status: "pending",
      channel: "peppol",
      statusChangedAt: "2026-12-17T08:00:01Z",
      peppolMessageId: "msg-pending-01",
    });

    const secondPoll = await provider.getStatus("doc_tx_01");
    expect(secondPoll).toEqual({
      transmissionId: "doc_tx_01",
      status: "delivered",
      channel: "peppol",
      statusChangedAt: "2026-12-17T08:00:15Z",
      peppolMessageId: "msg-delivered-01",
      receiptSignal:
        '<eb:Messaging xmlns:eb="http://docs.oasis-open.org/ebxml-msg/ebms/v3.0/ns/core/200704/"><eb:SignalMessage><eb:Receipt/></eb:SignalMessage></eb:Messaging>',
    });
  });

  it("maps HTTP 401 to PEPPOL_AUTH_FAILED", async () => {
    const fetchMock = vi.fn(async () => jsonResponse(loadFixture("error-401"), 401));
    const provider = makeProvider(fetchMock as unknown as typeof fetch, {
      checkParticipantBeforeSend: false,
    });

    await expect(provider.send(SAMPLE_REQUEST)).rejects.toMatchObject({
      name: "DeliveryError",
      code: "PEPPOL_AUTH_FAILED",
      retryable: false,
      httpStatus: 401,
    });
  });

  it("maps HTTP 422 validation failure to PEPPOL_VALIDATION_REJECTED", async () => {
    const fetchMock = vi.fn(async () => jsonResponse(loadFixture("error-422-validation"), 422));
    const provider = makeProvider(fetchMock as unknown as typeof fetch, {
      checkParticipantBeforeSend: false,
    });

    await expect(provider.send(SAMPLE_REQUEST)).rejects.toMatchObject({
      name: "DeliveryError",
      code: "PEPPOL_VALIDATION_REJECTED",
      retryable: false,
      httpStatus: 422,
    });
  });

  it("maps HTTP 422 recipient_not_found to PEPPOL_PARTICIPANT_NOT_FOUND", async () => {
    const fetchMock = vi.fn(async () =>
      jsonResponse(loadFixture("error-422-recipient-not-found"), 422),
    );
    const provider = makeProvider(fetchMock as unknown as typeof fetch, {
      checkParticipantBeforeSend: false,
    });

    await expect(provider.send(SAMPLE_REQUEST)).rejects.toMatchObject({
      name: "DeliveryError",
      code: "PEPPOL_PARTICIPANT_NOT_FOUND",
      retryable: false,
      httpStatus: 422,
    });
  });

  it("maps HTTP 429 to retryable PEPPOL_RATE_LIMITED", async () => {
    const fetchMock = vi.fn(async () => jsonResponse(loadFixture("error-429"), 429));
    const provider = makeProvider(fetchMock as unknown as typeof fetch, {
      checkParticipantBeforeSend: false,
    });

    await expect(provider.send(SAMPLE_REQUEST)).rejects.toMatchObject({
      name: "DeliveryError",
      code: "PEPPOL_RATE_LIMITED",
      retryable: true,
      httpStatus: 429,
    });
  });

  it("maps HTTP 503 to retryable PEPPOL_PROVIDER_UNAVAILABLE", async () => {
    const fetchMock = vi.fn(async () => jsonResponse(loadFixture("error-503"), 503));
    const provider = makeProvider(fetchMock as unknown as typeof fetch, {
      checkParticipantBeforeSend: false,
    });

    await expect(provider.send(SAMPLE_REQUEST)).rejects.toMatchObject({
      name: "DeliveryError",
      code: "PEPPOL_PROVIDER_UNAVAILABLE",
      retryable: true,
      httpStatus: 503,
    });
  });

  it("maps request timeout to retryable PEPPOL_TIMEOUT", async () => {
    const fetchMock = vi.fn(
      (_input: string | URL | Request, init?: RequestInit) =>
        new Promise<Response>((_resolve, reject) => {
          init?.signal?.addEventListener("abort", () => {
            reject(new DOMException("The operation was aborted", "AbortError"));
          });
        }),
    );
    const provider = makeProvider(fetchMock as unknown as typeof fetch, {
      checkParticipantBeforeSend: false,
      timeoutMs: 10,
    });

    await expect(provider.send(SAMPLE_REQUEST)).rejects.toMatchObject({
      name: "DeliveryError",
      code: "PEPPOL_TIMEOUT",
      retryable: true,
    });
  });

  it("maps invalid JSON response to PEPPOL_RESPONSE_INVALID", async () => {
    const fetchMock = vi.fn(
      async () =>
        new Response("<html>bad gateway</html>", {
          status: 200,
          headers: { "Content-Type": "text/html" },
        }),
    );
    const provider = makeProvider(fetchMock as unknown as typeof fetch, {
      checkParticipantBeforeSend: false,
    });

    await expect(provider.send(SAMPLE_REQUEST)).rejects.toBeInstanceOf(DeliveryError);
    await expect(provider.send(SAMPLE_REQUEST)).rejects.toMatchObject({
      code: "PEPPOL_RESPONSE_INVALID",
      retryable: false,
    });
  });

  it("verifies Recommand webhook HMAC-SHA256 signatures (valid, tampered, missing)", () => {
    const secret = "whsec_test_123";
    const body = JSON.stringify({ eventType: "document.delivered", documentId: "doc_tx_01" });
    const hex = createHmac("sha256", secret).update(body).digest("hex");
    const validHeader = `sha256=${hex}`;

    expect(verifyRecommandWebhookSignature(body, validHeader, secret)).toBe(true);
    expect(
      verifyRecommandWebhookSignature(Buffer.from(body, "utf8"), validHeader.toUpperCase(), secret),
    ).toBe(true);

    // Tampered payload
    expect(
      verifyRecommandWebhookSignature(
        JSON.stringify({ eventType: "document.failed", documentId: "doc_tx_01" }),
        validHeader,
        secret,
      ),
    ).toBe(false);

    // Tampered signature
    const tamperedHex = `${hex[0] === "a" ? "b" : "a"}${hex.slice(1)}`;
    expect(verifyRecommandWebhookSignature(body, `sha256=${tamperedHex}`, secret)).toBe(false);

    // Missing / malformed header / empty secret
    expect(verifyRecommandWebhookSignature(body, undefined, secret)).toBe(false);
    expect(verifyRecommandWebhookSignature(body, "", secret)).toBe(false);
    expect(verifyRecommandWebhookSignature(body, hex, secret)).toBe(false);
    expect(verifyRecommandWebhookSignature(body, validHeader, "")).toBe(false);
  });
});

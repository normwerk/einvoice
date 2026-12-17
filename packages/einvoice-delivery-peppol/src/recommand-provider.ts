import { createHmac, timingSafeEqual } from "node:crypto";
import { DeliveryError } from "./errors.js";
import type { DeliveryProvider } from "./provider.js";
import {
  formatPeppolParticipant,
  type DeliveryReceipt,
  type DeliveryRequest,
  type DeliveryStatus,
  type DeliveryStatusResult,
  type ParticipantLookupResult,
} from "./types.js";

const DEFAULT_BASE_URL = "https://app.recommand.eu";
const DEFAULT_TIMEOUT_MS = 30_000;

export interface RecommandDeliveryProviderConfig {
  readonly apiKey: string;
  readonly apiSecret: string;
  readonly companyId: string;
  readonly baseUrl?: string | undefined;
  readonly fetch?: typeof fetch | undefined;
  readonly timeoutMs?: number | undefined;
  readonly checkParticipantBeforeSend?: boolean | undefined;
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function readString(
  record: Record<string, unknown> | undefined,
  keys: readonly string[],
): string | undefined {
  if (record === undefined) return undefined;
  for (const key of keys) {
    const value = record[key];
    if (typeof value === "string" && value !== "") {
      return value;
    }
  }
  return undefined;
}

function readBoolean(
  record: Record<string, unknown> | undefined,
  keys: readonly string[],
): boolean | undefined {
  if (record === undefined) return undefined;
  for (const key of keys) {
    const value = record[key];
    if (typeof value === "boolean") {
      return value;
    }
  }
  return undefined;
}

function isAbortError(error: unknown): boolean {
  return error instanceof Error && (error.name === "AbortError" || error.name === "TimeoutError");
}

function mapDeliveryStatus(
  rawStatus: string | undefined,
  defaultStatus?: DeliveryStatus,
): DeliveryStatus {
  if (rawStatus === undefined) {
    if (defaultStatus !== undefined) return defaultStatus;
    throw new DeliveryError(
      "PEPPOL_RESPONSE_INVALID",
      "Recommand response is missing deliveryStatus.",
    );
  }
  switch (rawStatus.toLowerCase()) {
    case "delivered":
      return "delivered";
    case "failed":
    case "error":
      return "failed";
    case "not-on-peppol":
      return "not-on-peppol";
    case "pending":
    case "queued":
    case "sent":
    case "accepted":
    case "processing":
      return "pending";
    default:
      throw new DeliveryError(
        "PEPPOL_RESPONSE_INVALID",
        `Recommand response contained unknown deliveryStatus "${rawStatus}".`,
      );
  }
}

function errorTextFromBody(body: unknown): string {
  if (!isRecord(body)) return "";
  const parts: string[] = [];
  for (const key of ["code", "error", "errorCode", "message"]) {
    const val = body[key];
    if (typeof val === "string") parts.push(val);
  }
  return parts.join(" ").toLowerCase();
}

function mapHttpError(status: number, body: unknown, path: string): DeliveryError {
  if (status === 401 || status === 403) {
    return new DeliveryError(
      "PEPPOL_AUTH_FAILED",
      `Recommand API authentication failed (${status}) on ${path}.`,
      { retryable: false, httpStatus: status },
    );
  }
  if (status === 429) {
    return new DeliveryError(
      "PEPPOL_RATE_LIMITED",
      `Recommand API rate limit exceeded (429) on ${path}.`,
      { retryable: true, httpStatus: status },
    );
  }
  if (status >= 500) {
    return new DeliveryError(
      "PEPPOL_PROVIDER_UNAVAILABLE",
      `Recommand API unavailable (${status}) on ${path}.`,
      { retryable: true, httpStatus: status },
    );
  }
  if (status === 422) {
    const detail = errorTextFromBody(body);
    if (detail.includes("recipient_not_found") || detail.includes("participant_not_found")) {
      return new DeliveryError(
        "PEPPOL_PARTICIPANT_NOT_FOUND",
        `Recipient participant was not found in Peppol (422) on ${path}.`,
        { retryable: false, httpStatus: status },
      );
    }
    if (
      detail.includes("document_type_unsupported") ||
      detail.includes("unsupported_document_type")
    ) {
      return new DeliveryError(
        "PEPPOL_DOCUMENT_TYPE_UNSUPPORTED",
        `Recipient does not support this document type (422) on ${path}.`,
        { retryable: false, httpStatus: status },
      );
    }
    return new DeliveryError(
      "PEPPOL_VALIDATION_REJECTED",
      `Recommand rejected the document payload (422) on ${path}.`,
      { retryable: false, httpStatus: status },
    );
  }
  return new DeliveryError(
    "PEPPOL_VALIDATION_REJECTED",
    `Recommand API request failed with HTTP ${status} on ${path}.`,
    { retryable: false, httpStatus: status },
  );
}

/**
 * Verifies a Recommand webhook `X-Signature` header (`sha256=<hex>`) against the raw request body
 * using constant-time comparison.
 */
export function verifyRecommandWebhookSignature(
  rawBody: string | Uint8Array,
  signatureHeader: string | undefined,
  secret: string,
): boolean {
  if (
    signatureHeader === undefined ||
    signatureHeader === "" ||
    secret === "" ||
    !/^sha256=[0-9a-f]{64}$/i.test(signatureHeader)
  ) {
    return false;
  }
  const expectedHex = createHmac("sha256", secret).update(rawBody).digest("hex");
  const expected = Buffer.from(`sha256=${expectedHex}`, "utf8");
  const received = Buffer.from(signatureHeader.toLowerCase(), "utf8");
  return expected.length === received.length && timingSafeEqual(received, expected);
}

/** Recommand.eu Peppol Access Point `DeliveryProvider`. */
export class RecommandDeliveryProvider implements DeliveryProvider {
  readonly name = "recommand";

  private readonly authHeader: string;
  private readonly companyId: string;
  private readonly baseUrl: string;
  private readonly fetchImpl: typeof fetch;
  private readonly timeoutMs: number;
  private readonly checkParticipantBeforeSend: boolean;

  constructor(config: RecommandDeliveryProviderConfig) {
    if (!config.apiKey.trim() || !config.apiSecret.trim() || !config.companyId.trim()) {
      throw new DeliveryError(
        "PEPPOL_AUTH_FAILED",
        "RecommandDeliveryProvider requires non-empty apiKey, apiSecret, and companyId.",
      );
    }
    this.authHeader = `Basic ${Buffer.from(`${config.apiKey}:${config.apiSecret}`).toString("base64")}`;
    this.companyId = config.companyId;
    this.baseUrl = (config.baseUrl ?? DEFAULT_BASE_URL).replace(/\/+$/, "");
    this.fetchImpl = config.fetch ?? globalThis.fetch;
    this.timeoutMs = config.timeoutMs ?? DEFAULT_TIMEOUT_MS;
    this.checkParticipantBeforeSend = config.checkParticipantBeforeSend ?? true;
  }

  async lookupParticipant(
    scheme: string,
    id: string,
    doctypeId?: string,
  ): Promise<ParticipantLookupResult> {
    const participant = formatPeppolParticipant({ scheme, id });
    const hasDoctype = doctypeId !== undefined && doctypeId !== "";
    const path = hasDoctype ? "/api/v1/verify-document-support" : "/api/v1/verify";
    const payload = hasDoctype
      ? { peppolAddress: participant, doctypeId }
      : { peppolAddress: participant };

    const data = await this.requestJson("POST", path, payload);
    const registered =
      readBoolean(data, ["registered", "isRegistered", "isValid", "valid", "found", "exists"]) ??
      (data["success"] === false ? false : undefined);
    if (registered === undefined) {
      throw new DeliveryError(
        "PEPPOL_RESPONSE_INVALID",
        `Recommand ${path} response is missing registration status.`,
      );
    }

    let documentSupported = readBoolean(data, ["documentSupported", "supported", "isSupported"]);
    if (
      documentSupported === undefined &&
      hasDoctype &&
      Array.isArray(data["supportedDocuments"])
    ) {
      documentSupported = data["supportedDocuments"].some(
        (entry) => entry === doctypeId || (isRecord(entry) && entry["doctypeId"] === doctypeId),
      );
    }

    const smpUrl = readString(data, ["smpUrl", "smp_url"]);
    const serviceProvider = readString(data, ["serviceProvider", "service_provider"]);

    return {
      registered,
      participant: readString(data, ["participant", "peppolAddress"]) ?? participant,
      ...(documentSupported === undefined ? {} : { documentSupported }),
      ...(smpUrl === undefined ? {} : { smpUrl }),
      ...(serviceProvider === undefined ? {} : { serviceProvider }),
    };
  }

  async send(request: DeliveryRequest): Promise<DeliveryReceipt> {
    if (this.checkParticipantBeforeSend) {
      const lookup = await this.lookupParticipant(
        request.recipient.scheme,
        request.recipient.id,
        request.doctypeId,
      );
      if (!lookup.registered || lookup.documentSupported === false) {
        return {
          transmissionId: "",
          channel: "peppol",
          status: "not-on-peppol",
        };
      }
    }

    const path = `/api/v1/${encodeURIComponent(this.companyId)}/send`;
    const body = {
      recipient: formatPeppolParticipant(request.recipient),
      documentType: "xml",
      document: request.ublXml,
      ...(request.doctypeId ? { doctypeId: request.doctypeId } : {}),
    };
    const extraHeaders = request.idempotencyKey
      ? { "Idempotency-Key": request.idempotencyKey }
      : undefined;

    const data = await this.requestJson("POST", path, body, extraHeaders);
    const doc = isRecord(data["document"]) ? data["document"] : data;
    const transmissionId =
      readString(doc, ["transmissionId", "documentId", "id"]) ??
      readString(data, ["transmissionId", "documentId", "id"]);
    if (transmissionId === undefined) {
      throw new DeliveryError(
        "PEPPOL_RESPONSE_INVALID",
        "Recommand send response is missing transmissionId / documentId.",
      );
    }

    const deliveries = Array.isArray(doc["deliveries"]) ? doc["deliveries"] : undefined;
    const firstDelivery =
      deliveries !== undefined && isRecord(deliveries[0]) ? deliveries[0] : undefined;

    const documentId = readString(doc, ["documentId", "id"]) ?? transmissionId;
    const status = mapDeliveryStatus(
      readString(doc, ["deliveryStatus", "status"]) ??
        readString(data, ["deliveryStatus", "status"]),
      "pending",
    );
    const peppolMessageId =
      readString(doc, ["peppolMessageId"]) ?? readString(firstDelivery, ["peppolMessageId"]);
    const peppolConversationId =
      readString(doc, ["peppolConversationId"]) ??
      readString(firstDelivery, ["peppolConversationId"]);
    const receiptSignal = readString(doc, ["receivedPeppolSignalMessage", "receiptSignal"]);
    const statusChangedAt =
      readString(doc, ["statusChangedAt", "deliveryStatusChangedAt", "updatedAt"]) ??
      readString(firstDelivery, ["statusChangedAt"]);

    return {
      transmissionId,
      documentId,
      channel: "peppol",
      status,
      ...(peppolMessageId === undefined ? {} : { peppolMessageId }),
      ...(peppolConversationId === undefined ? {} : { peppolConversationId }),
      ...(receiptSignal === undefined ? {} : { receiptSignal }),
      ...(statusChangedAt === undefined ? {} : { statusChangedAt }),
      raw: data,
    };
  }

  async getStatus(transmissionId: string): Promise<DeliveryStatusResult> {
    const path = `/api/v1/documents/${encodeURIComponent(transmissionId)}`;
    const data = await this.requestJson("GET", path);
    const doc = isRecord(data["document"]) ? data["document"] : data;

    const status = mapDeliveryStatus(readString(doc, ["deliveryStatus", "status"]));
    const deliveries = Array.isArray(doc["deliveries"]) ? doc["deliveries"] : undefined;
    const firstDelivery =
      deliveries !== undefined && isRecord(deliveries[0]) ? deliveries[0] : undefined;

    const rawChannel = readString(firstDelivery, ["channel"]) ?? readString(doc, ["channel"]);
    const channel = rawChannel === "peppol" || rawChannel === "email" ? rawChannel : undefined;
    const statusChangedAt =
      readString(doc, ["statusChangedAt", "deliveryStatusChangedAt", "updatedAt"]) ??
      readString(firstDelivery, ["statusChangedAt"]);
    const failureCategory =
      readString(firstDelivery, ["failureCategory"]) ?? readString(doc, ["failureCategory"]);
    const failureReason =
      readString(firstDelivery, ["failureReason", "reason", "error"]) ??
      readString(doc, ["failureReason", "error"]);
    const peppolMessageId =
      readString(firstDelivery, ["peppolMessageId"]) ?? readString(doc, ["peppolMessageId"]);
    const receiptSignal = readString(doc, ["receivedPeppolSignalMessage", "receiptSignal"]);

    return {
      transmissionId: readString(doc, ["transmissionId", "id"]) ?? transmissionId,
      status,
      ...(channel === undefined ? {} : { channel }),
      ...(statusChangedAt === undefined ? {} : { statusChangedAt }),
      ...(failureCategory === undefined ? {} : { failureCategory }),
      ...(failureReason === undefined ? {} : { failureReason }),
      ...(peppolMessageId === undefined ? {} : { peppolMessageId }),
      ...(receiptSignal === undefined ? {} : { receiptSignal }),
    };
  }

  private async requestJson(
    method: "GET" | "POST",
    path: string,
    body?: unknown,
    extraHeaders?: Readonly<Record<string, string>>,
  ): Promise<Record<string, unknown>> {
    const controller = new AbortController();
    let timer!: ReturnType<typeof setTimeout>;
    const timeoutPromise = new Promise<never>((_resolve, reject) => {
      timer = setTimeout(() => {
        controller.abort();
        reject(
          new DeliveryError(
            "PEPPOL_TIMEOUT",
            `Recommand API request to ${path} timed out after ${this.timeoutMs}ms.`,
            { retryable: true },
          ),
        );
      }, this.timeoutMs);
    });

    let response: Response;
    try {
      const headers: Record<string, string> = {
        Authorization: this.authHeader,
        Accept: "application/json",
        ...(body === undefined ? {} : { "Content-Type": "application/json" }),
        ...(extraHeaders ?? {}),
      };
      const init: RequestInit = {
        method,
        headers,
        signal: controller.signal,
        ...(body === undefined ? {} : { body: JSON.stringify(body) }),
      };
      response = await Promise.race([
        this.fetchImpl(`${this.baseUrl}${path}`, init),
        timeoutPromise,
      ]);
    } catch (error) {
      if (error instanceof DeliveryError) {
        throw error;
      }
      if (isAbortError(error)) {
        throw new DeliveryError("PEPPOL_TIMEOUT", `Recommand API request to ${path} timed out.`, {
          retryable: true,
        });
      }
      throw new DeliveryError(
        "PEPPOL_PROVIDER_UNAVAILABLE",
        `Recommand API network error on ${path}: ${error instanceof Error ? error.message : String(error)}`,
        { retryable: true },
      );
    } finally {
      clearTimeout(timer);
    }

    const text = await response.text();
    let parsed: unknown;
    try {
      parsed = text.trim() === "" ? undefined : JSON.parse(text);
    } catch {
      if (!response.ok) {
        throw mapHttpError(response.status, undefined, path);
      }
      throw new DeliveryError(
        "PEPPOL_RESPONSE_INVALID",
        `Recommand API returned invalid JSON (HTTP ${response.status}) on ${path}.`,
        { httpStatus: response.status },
      );
    }

    if (!response.ok) {
      throw mapHttpError(response.status, parsed, path);
    }

    if (!isRecord(parsed)) {
      throw new DeliveryError(
        "PEPPOL_RESPONSE_INVALID",
        `Recommand API returned a non-object JSON payload on ${path}.`,
        { httpStatus: response.status },
      );
    }
    return parsed;
  }
}

import type { DeliveryProvider } from "./provider.js";
import {
  formatPeppolParticipant,
  type DeliveryReceipt,
  type DeliveryRequest,
  type DeliveryStatusResult,
  type ParticipantLookupResult,
} from "./types.js";

export interface MockParticipantEntry {
  readonly registered: boolean;
  readonly documentSupported?: boolean | undefined;
  readonly smpUrl?: string | undefined;
  readonly serviceProvider?: string | undefined;
}

export interface MockDeliveryProviderOptions {
  readonly participants?: Readonly<Record<string, MockParticipantEntry>> | undefined;
  readonly defaultRegistered?: boolean | undefined;
  readonly onSend?:
    ((request: DeliveryRequest) => DeliveryReceipt | Promise<DeliveryReceipt>) | undefined;
  readonly statuses?:
    Readonly<Record<string, DeliveryStatusResult | readonly DeliveryStatusResult[]>> | undefined;
}

/** In-memory `DeliveryProvider` for unit tests. */
export class MockDeliveryProvider implements DeliveryProvider {
  readonly name = "mock";
  readonly lookupCalls: {
    readonly scheme: string;
    readonly id: string;
    readonly doctypeId?: string | undefined;
  }[] = [];
  readonly sendCalls: DeliveryRequest[] = [];
  readonly statusCalls: string[] = [];

  private readonly participants: Readonly<Record<string, MockParticipantEntry>>;
  private readonly defaultRegistered: boolean;
  private readonly onSend:
    ((request: DeliveryRequest) => DeliveryReceipt | Promise<DeliveryReceipt>) | undefined;
  private readonly statuses: Readonly<
    Record<string, DeliveryStatusResult | readonly DeliveryStatusResult[]>
  >;
  private readonly statusPollCounts = new Map<string, number>();
  private nextId = 1;

  constructor(options: MockDeliveryProviderOptions = {}) {
    this.participants = options.participants ?? {};
    this.defaultRegistered = options.defaultRegistered ?? true;
    this.onSend = options.onSend;
    this.statuses = options.statuses ?? {};
  }

  async lookupParticipant(
    scheme: string,
    id: string,
    doctypeId?: string,
  ): Promise<ParticipantLookupResult> {
    this.lookupCalls.push({ scheme, id, doctypeId });
    const participant = formatPeppolParticipant({ scheme, id });
    const entry = this.participants[participant];
    if (entry === undefined) {
      return {
        registered: this.defaultRegistered,
        participant,
        ...(doctypeId === undefined ? {} : { documentSupported: this.defaultRegistered }),
      };
    }
    return {
      registered: entry.registered,
      participant,
      ...(entry.documentSupported === undefined
        ? {}
        : { documentSupported: entry.documentSupported }),
      ...(entry.smpUrl === undefined ? {} : { smpUrl: entry.smpUrl }),
      ...(entry.serviceProvider === undefined ? {} : { serviceProvider: entry.serviceProvider }),
    };
  }

  async send(request: DeliveryRequest): Promise<DeliveryReceipt> {
    this.sendCalls.push(request);
    if (this.onSend !== undefined) {
      return this.onSend(request);
    }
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
    const transmissionId = `mock-tx-${this.nextId++}`;
    return {
      transmissionId,
      documentId: transmissionId,
      channel: "peppol",
      status: "delivered",
    };
  }

  async getStatus(transmissionId: string): Promise<DeliveryStatusResult> {
    this.statusCalls.push(transmissionId);
    const configured = this.statuses[transmissionId];
    if (configured !== undefined) {
      if (Array.isArray(configured)) {
        const index = this.statusPollCounts.get(transmissionId) ?? 0;
        this.statusPollCounts.set(transmissionId, index + 1);
        const clamped = Math.min(index, configured.length - 1);
        const item = configured[clamped];
        if (item !== undefined) return item;
      } else {
        return configured as DeliveryStatusResult;
      }
    }
    return {
      transmissionId,
      status: "delivered",
      channel: "peppol",
    };
  }
}

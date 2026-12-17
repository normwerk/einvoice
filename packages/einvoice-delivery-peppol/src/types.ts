/** A Peppol participant identifier, split into its EAS scheme code and identifier value. */
export interface PeppolParticipant {
  readonly scheme: string;
  readonly id: string;
}

/** Formats a Peppol participant as `<scheme>:<id>`. */
export function formatPeppolParticipant(participant: PeppolParticipant): string {
  return `${participant.scheme}:${participant.id}`;
}

/** Delivery lifecycle status of a document transmitted (or attempted) through a Peppol Access Point. */
export type DeliveryStatus = "pending" | "delivered" | "failed" | "not-on-peppol";

/** Input passed to `DeliveryProvider.send()`. */
export interface DeliveryRequest {
  readonly ublXml: string;
  readonly sender: PeppolParticipant;
  readonly recipient: PeppolParticipant;
  readonly documentKind: "invoice" | "credit-note";
  readonly documentNumber: string;
  readonly doctypeId?: string | undefined;
  readonly idempotencyKey?: string | undefined;
}

/** Result of checking whether a participant is registered in the Peppol SMP. */
export interface ParticipantLookupResult {
  readonly registered: boolean;
  readonly participant: string;
  readonly documentSupported?: boolean | undefined;
  readonly smpUrl?: string | undefined;
  readonly serviceProvider?: string | undefined;
}

/** Receipt returned by `DeliveryProvider.send()`. */
export interface DeliveryReceipt {
  readonly transmissionId: string;
  readonly documentId?: string | undefined;
  readonly channel: "peppol";
  readonly status: DeliveryStatus;
  readonly peppolMessageId?: string | undefined;
  readonly peppolConversationId?: string | undefined;
  readonly receiptSignal?: string | undefined;
  readonly statusChangedAt?: string | undefined;
  readonly raw?: unknown;
}

/** Current delivery state returned by `DeliveryProvider.getStatus()`. */
export interface DeliveryStatusResult {
  readonly transmissionId: string;
  readonly status: DeliveryStatus;
  readonly channel?: "peppol" | "email" | undefined;
  readonly statusChangedAt?: string | undefined;
  readonly failureCategory?: string | undefined;
  readonly failureReason?: string | undefined;
  readonly peppolMessageId?: string | undefined;
  readonly receiptSignal?: string | undefined;
}

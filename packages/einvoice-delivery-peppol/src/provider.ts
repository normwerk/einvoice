import type {
  DeliveryReceipt,
  DeliveryRequest,
  DeliveryStatusResult,
  ParticipantLookupResult,
} from "./types.js";

/** Transport contract implemented by Peppol Access Point delivery providers. */
export interface DeliveryProvider {
  readonly name: string;
  lookupParticipant(
    scheme: string,
    id: string,
    doctypeId?: string,
  ): Promise<ParticipantLookupResult>;
  send(request: DeliveryRequest): Promise<DeliveryReceipt>;
  getStatus(transmissionId: string): Promise<DeliveryStatusResult>;
}

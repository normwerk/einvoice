import type { DeepPartial } from "@vendure/common/lib/shared-types";
import { VendureEntity } from "@vendure/core";
import { Column, Entity } from "typeorm";

@Entity()
export class EinvoiceDocument extends VendureEntity {
  // eslint-disable-next-line @typescript-eslint/no-useless-constructor -- promotes protected VendureEntity constructor to public with narrowed input type
  constructor(input?: DeepPartial<EinvoiceDocument>) {
    super(input);
  }

  @Column({ type: "varchar" })
  orderId!: string;

  @Column({ type: "varchar", nullable: true })
  fulfillmentId!: string | null;

  @Column({ type: "varchar", nullable: true })
  refundId!: string | null;

  @Column({ type: "varchar" })
  documentNumber!: string;

  @Column({ type: "varchar" })
  type!: "invoice" | "credit-note";

  @Column({ type: "varchar" })
  format!: "cii" | "ubl";

  @Column({ type: "varchar" })
  profile!: string;

  @Column({ type: "varchar", unique: true })
  idempotencyKey!: string;

  @Column({ type: "varchar" })
  xmlStorageKey!: string;

  @Column({ type: "varchar", nullable: true })
  pdfStorageKey!: string | null;

  @Column({ type: "varchar", nullable: true })
  noticeCode!: string | null;

  @Column({ type: "varchar", nullable: true })
  deliveryStatus!: string | null;

  @Column({ type: "varchar", nullable: true })
  deliveryTransmissionId!: string | null;

  @Column({ type: "text", nullable: true })
  deliveryError!: string | null;

  @Column({ type: "text", nullable: true })
  taxDecisionJson!: string | null;

  @Column({ type: "text", nullable: true })
  invoicedLinesJson!: string | null;
}

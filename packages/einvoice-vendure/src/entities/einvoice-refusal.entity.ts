import type { DeepPartial } from "@vendure/common/lib/shared-types";
import { VendureEntity } from "@vendure/core";
import { Column, Entity } from "typeorm";

@Entity()
export class EinvoiceRefusal extends VendureEntity {
  // eslint-disable-next-line @typescript-eslint/no-useless-constructor -- promotes protected VendureEntity constructor to public with narrowed input type
  constructor(input?: DeepPartial<EinvoiceRefusal>) {
    super(input);
  }

  @Column({ type: "varchar" })
  orderId!: string;

  @Column({ type: "varchar", nullable: true })
  fulfillmentId!: string | null;

  @Column({ type: "varchar", nullable: true })
  refundId!: string | null;

  @Column({ type: "varchar" })
  code!: string;

  @Column({ type: "text" })
  reason!: string;

  @Column({ type: "varchar", unique: true })
  idempotencyKey!: string;
}

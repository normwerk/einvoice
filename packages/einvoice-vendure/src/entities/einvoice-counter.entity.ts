import type { DeepPartial } from "@vendure/common/lib/shared-types";
import { VendureEntity } from "@vendure/core";
import { Column, Entity } from "typeorm";

@Entity()
export class EinvoiceCounter extends VendureEntity {
  // eslint-disable-next-line @typescript-eslint/no-useless-constructor -- promotes protected VendureEntity constructor to public with narrowed input type
  constructor(input?: DeepPartial<EinvoiceCounter>) {
    super(input);
  }

  @Column({ type: "varchar", unique: true })
  series!: string;

  @Column({ type: "int", default: 0 })
  lastValue!: number;
}

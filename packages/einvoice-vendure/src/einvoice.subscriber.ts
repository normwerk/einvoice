import { Inject, Injectable, OnModuleDestroy, OnModuleInit } from "@nestjs/common";
import {
  EntityHydrator,
  EventBus,
  FulfillmentStateTransitionEvent,
  Logger,
  RefundStateTransitionEvent,
} from "@vendure/core";
import type { Subscription } from "rxjs";
import { EinvoiceService } from "./einvoice.service.js";
import { errorForLog } from "./errors.js";
import { EINVOICE_PLUGIN_OPTIONS, type EinvoiceVendurePluginOptions } from "./options.js";

const LOG_CONTEXT = "EinvoiceSubscriber";

@Injectable()
export class EinvoiceSubscriber implements OnModuleInit, OnModuleDestroy {
  private readonly subscriptions: Subscription[] = [];

  constructor(
    @Inject(EINVOICE_PLUGIN_OPTIONS) private readonly options: EinvoiceVendurePluginOptions,
    private readonly eventBus: EventBus,
    private readonly entityHydrator: EntityHydrator,
    private readonly einvoiceService: EinvoiceService,
  ) {}

  onModuleInit(): void {
    const targetFulfillmentState = this.options.issueOnFulfillmentState ?? "Shipped";

    this.subscriptions.push(
      this.eventBus.ofType(FulfillmentStateTransitionEvent).subscribe((event) => {
        if (event.toState !== targetFulfillmentState) {
          return;
        }
        void this.handleFulfillmentTransition(event).catch((error) => {
          Logger.error(
            `Fulfillment ${String(event.fulfillment.id)} handling failed: ${errorForLog(error)}`,
            LOG_CONTEXT,
          );
        });
      }),
    );

    this.subscriptions.push(
      this.eventBus.ofType(RefundStateTransitionEvent).subscribe((event) => {
        if (event.toState !== "Settled") {
          return;
        }
        void this.handleRefundSettled(event).catch((error) => {
          Logger.error(
            `Refund ${String(event.refund.id)} handling failed: ${errorForLog(error)}`,
            LOG_CONTEXT,
          );
        });
      }),
    );
  }

  onModuleDestroy(): void {
    for (const sub of this.subscriptions) {
      sub.unsubscribe();
    }
    this.subscriptions.length = 0;
  }

  async handleFulfillmentTransition(event: FulfillmentStateTransitionEvent): Promise<void> {
    await this.entityHydrator.hydrate(event.ctx, event.fulfillment, {
      relations: ["lines", "lines.orderLine", "lines.orderLine.order"],
    });
    const orderIds = new Set<string>();
    for (const line of event.fulfillment.lines ?? []) {
      const orderId = line.orderLine?.order?.id;
      if (orderId !== undefined && orderId !== null) {
        orderIds.add(String(orderId));
      }
    }
    for (const orderId of orderIds) {
      await this.einvoiceService.issueInvoiceForFulfillment(event.ctx, {
        orderId,
        fulfillmentId: String(event.fulfillment.id),
      });
    }
  }

  async handleRefundSettled(event: RefundStateTransitionEvent): Promise<void> {
    await this.entityHydrator.hydrate(event.ctx, event.refund, {
      relations: ["lines", "lines.orderLine", "payment"],
    });
    const orderId = event.order?.id ?? event.refund.payment?.order?.id;
    if (orderId === undefined || orderId === null) {
      Logger.warn(
        `Refund ${String(event.refund.id)} settled without an associated order.`,
        LOG_CONTEXT,
      );
      return;
    }
    await this.einvoiceService.issueCreditNoteForRefund(event.ctx, {
      orderId: String(orderId),
      refundId: String(event.refund.id),
    });
  }
}

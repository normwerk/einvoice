import { PluginCommonModule, VendurePlugin } from "@vendure/core";
import { EinvoiceAdminResolver } from "./api/einvoice-admin.resolver.js";
import { EinvoiceDownloadController } from "./api/einvoice-download.controller.js";
import { EinvoiceShopResolver } from "./api/einvoice-shop.resolver.js";
import { adminApiExtensions, shopApiExtensions } from "./api/schema.js";
import { EinvoiceDryRunService } from "./dry-run.service.js";
import { EinvoiceService } from "./einvoice.service.js";
import { EinvoiceSubscriber } from "./einvoice.subscriber.js";
import { EinvoiceCounter } from "./entities/einvoice-counter.entity.js";
import { EinvoiceDocument } from "./entities/einvoice-document.entity.js";
import { EinvoiceRefusal } from "./entities/einvoice-refusal.entity.js";
import {
  assertValidOptions,
  EINVOICE_PLUGIN_OPTIONS,
  type EinvoiceVendurePluginOptions,
} from "./options.js";

@VendurePlugin({
  imports: [PluginCommonModule],
  entities: [EinvoiceDocument, EinvoiceCounter, EinvoiceRefusal],
  providers: [
    {
      provide: EINVOICE_PLUGIN_OPTIONS,
      useFactory: (): EinvoiceVendurePluginOptions => EinvoiceVendurePlugin.options,
    },
    EinvoiceService,
    EinvoiceDryRunService,
    EinvoiceSubscriber,
  ],
  exports: [EinvoiceService, EinvoiceDryRunService],
  controllers: [EinvoiceDownloadController],
  adminApiExtensions: {
    schema: adminApiExtensions,
    resolvers: [EinvoiceAdminResolver],
  },
  shopApiExtensions: {
    schema: shopApiExtensions,
    resolvers: [EinvoiceShopResolver],
  },
  compatibility: "^3.8.3",
  dashboard: "./dashboard/index.js",
  configuration: (config) => {
    const customerFields = config.customFields.Customer;
    if (!customerFields.some((f) => f.name === "vatId")) {
      customerFields.push({
        name: "vatId",
        type: "string",
        nullable: true,
        public: true,
      });
    }

    const orderFields = config.customFields.Order;
    const desiredOrderFields = [
      {
        name: "vatId",
        type: "string" as const,
        nullable: true,
        public: true,
      },
      {
        name: "buyerReference",
        type: "string" as const,
        nullable: true,
        public: true,
      },
      {
        name: "regimeOverride",
        type: "string" as const,
        nullable: true,
        public: false,
        ui: { dashboard: false },
      },
      {
        name: "ossRateOverride",
        type: "string" as const,
        nullable: true,
        public: false,
        ui: { dashboard: false },
      },
    ];
    for (const field of desiredOrderFields) {
      if (!orderFields.some((f) => f.name === field.name)) {
        orderFields.push(field);
      }
    }
    return config;
  },
})
// eslint-disable-next-line @typescript-eslint/no-extraneous-class -- Vendure plugin NestJS module class configured via static init()
export class EinvoiceVendurePlugin {
  static options: EinvoiceVendurePluginOptions;

  static init(options: EinvoiceVendurePluginOptions): typeof EinvoiceVendurePlugin {
    assertValidOptions(options);
    this.options = options;
    return EinvoiceVendurePlugin;
  }
}

import type { NumberingStore } from "@normwerk/einvoice-commerce" with {
  "resolution-mode": "import",
};
import { RequestContext, TransactionalConnection } from "@vendure/core";
import { EinvoiceCounter } from "./entities/einvoice-counter.entity.js";

const PESSIMISTIC_LOCK_DB_TYPES = new Set(["postgres", "mysql", "mariadb", "cockroachdb"]);

/**
 * Transactional per-prefix/year sequential counter backed by `EinvoiceCounter`.
 * Serializes increments per series in-process (for single-writer SQLite/sql.js drivers) and uses
 * pessimistic write locks on MVCC databases inside `TransactionalConnection.withTransaction`.
 */
export class EinvoiceNumberingStore implements NumberingStore {
  private readonly seriesQueues = new Map<string, Promise<unknown>>();

  constructor(
    private readonly connection: TransactionalConnection,
    private readonly ctx?: RequestContext,
  ) {}

  async allocateNext(series: string): Promise<number> {
    const previous = this.seriesQueues.get(series) ?? Promise.resolve();
    const run = previous.catch(() => undefined).then(() => this.allocateNextInternal(series));
    this.seriesQueues.set(series, run);
    try {
      return await run;
    } finally {
      if (this.seriesQueues.get(series) === run) {
        this.seriesQueues.delete(series);
      }
    }
  }

  private async allocateNextInternal(series: string): Promise<number> {
    const execute = async (txCtx: RequestContext): Promise<number> => {
      const repo = this.connection.getRepository(txCtx, EinvoiceCounter);
      const dbType = String(this.connection.rawConnection.options.type);
      const supportsLock = PESSIMISTIC_LOCK_DB_TYPES.has(dbType);

      let counter = await repo.findOne({
        where: { series },
        ...(supportsLock ? { lock: { mode: "pessimistic_write" as const } } : {}),
      });
      if (counter === null) {
        try {
          counter = await repo.save(new EinvoiceCounter({ series, lastValue: 0 }));
        } catch {
          counter = await repo.findOneOrFail({
            where: { series },
            ...(supportsLock ? { lock: { mode: "pessimistic_write" as const } } : {}),
          });
        }
      }
      const next = counter.lastValue + 1;
      counter.lastValue = next;
      await repo.save(counter);
      return next;
    };

    if (this.ctx !== undefined) {
      return this.connection.withTransaction(this.ctx, execute);
    }
    return this.connection.withTransaction(execute);
  }
}

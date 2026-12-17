import { describe, expect, it, vi } from "vitest";
import {
  LocalEinvoiceStorageStrategy,
  buildArtifactStorageKey,
  resolveStoragePath,
} from "../storage.js";
import { EinvoiceNumberingStore } from "../numbering-store.js";
import { EinvoiceCounter } from "../entities/einvoice-counter.entity.js";
import { PluginError } from "../errors.js";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { DataSource, getMetadataArgsStorage } from "typeorm";
import {
  AutoIncrementIdStrategy,
  type RequestContext,
  type TransactionalConnection,
  VendureEntity,
} from "@vendure/core";

function createTestConnection(dataSource: DataSource): TransactionalConnection {
  const connection = {
    rawConnection: dataSource,
    getRepository: (ctxOrTarget: unknown, maybeTarget?: unknown) => {
      const hasCtx = maybeTarget !== undefined;
      const target = hasCtx ? maybeTarget : ctxOrTarget;
      const ctx = hasCtx ? (ctxOrTarget as { __txManager?: DataSource["manager"] }) : undefined;
      const manager = ctx?.__txManager ?? dataSource.manager;
      return manager.getRepository(target as never);
    },
    withTransaction: async <T>(
      ctxOrWork: RequestContext | ((txCtx: RequestContext) => Promise<T>),
      maybeWork?: (txCtx: RequestContext) => Promise<T>,
    ): Promise<T> => {
      const work = typeof ctxOrWork === "function" ? ctxOrWork : maybeWork;
      if (!work) {
        throw new Error("Expected transaction work callback");
      }
      const outerCtx = typeof ctxOrWork === "function" ? ({} as RequestContext) : ctxOrWork;
      const existingManager = (outerCtx as { __txManager?: DataSource["manager"] }).__txManager;
      if (existingManager !== undefined) {
        return work(outerCtx);
      }
      return dataSource.transaction(async (manager) => {
        const txCtx = Object.assign(
          Object.create(Object.getPrototypeOf(outerCtx) ?? {}),
          outerCtx,
          {
            __txManager: manager,
          },
        ) as RequestContext;
        return work(txCtx);
      });
    },
  };
  return connection as unknown as TransactionalConnection;
}

describe("LocalEinvoiceStorageStrategy", () => {
  it("writes, reads, checks existence, and deletes private artifacts", async () => {
    const dir = mkdtempSync(path.join(tmpdir(), "einvoice-vendure-storage-"));
    try {
      const storage = new LocalEinvoiceStorageStrategy(dir);
      const key = buildArtifactStorageKey("42", "RE-2026-0001", "xml");
      expect(key).toBe("42/RE-2026-0001.xml");
      expect(await storage.exists(key)).toBe(false);

      await storage.writeFile(key, Buffer.from("<xml/>", "utf8"));
      expect(await storage.exists(key)).toBe(true);
      expect((await storage.readFile(key)).toString("utf8")).toBe("<xml/>");

      await storage.deleteFile(key);
      expect(await storage.exists(key)).toBe(false);
      await expect(storage.deleteFile(key)).resolves.toBeUndefined();
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });

  it("rejects empty baseDir and path traversal storage keys", async () => {
    expect(() => new LocalEinvoiceStorageStrategy("   ")).toThrow(PluginError);
    const dir = mkdtempSync(path.join(tmpdir(), "einvoice-vendure-sec-"));
    try {
      const storage = new LocalEinvoiceStorageStrategy(dir);
      for (const badKey of ["../escape.xml", "/etc/passwd", "foo\\bar.xml", "a\0b.xml", ""]) {
        expect(() => resolveStoragePath(dir, badKey)).toThrow(PluginError);
        await expect(storage.writeFile(badKey, Buffer.from("x"))).rejects.toThrow(PluginError);
        await expect(storage.readFile(badKey)).rejects.toThrow(PluginError);
      }
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });
});

describe("EinvoiceNumberingStore", () => {
  it("allocates sequential numbers per series, handles concurrency, and rolls back on transaction error", async () => {
    const storage = getMetadataArgsStorage();
    if (!storage.generations.some((g) => g.target === VendureEntity && g.propertyName === "id")) {
      const idType = new AutoIncrementIdStrategy().primaryKeyType;
      storage.columns.push({
        target: VendureEntity,
        propertyName: "id",
        mode: "regular",
        options: { primary: true, type: idType === "increment" ? "integer" : "varchar" },
      });
      storage.generations.push({
        target: VendureEntity,
        propertyName: "id",
        strategy: "increment",
      });
    }
    const dataSource = new DataSource({
      type: "sqljs",
      synchronize: true,
      entities: [EinvoiceCounter],
    });
    await dataSource.initialize();

    try {
      const connection = createTestConnection(dataSource);
      const store = new EinvoiceNumberingStore(connection);

      const batch = await Promise.all([
        store.allocateNext("RE-2026"),
        store.allocateNext("RE-2026"),
        store.allocateNext("RE-2026"),
      ]);
      expect(batch).toEqual([1, 2, 3]);
      expect(await store.allocateNext("GS-2026")).toBe(1);

      // Roll back an increment inside an enclosing transaction, then retry cleanly.
      await expect(
        connection.withTransaction({} as RequestContext, async (txCtx) => {
          const txStore = new EinvoiceNumberingStore(connection, txCtx);
          const candidate = await txStore.allocateNext("RE-2026");
          expect(candidate).toBe(4);
          throw new Error("Simulated persistence failure");
        }),
      ).rejects.toThrow("Simulated persistence failure");

      const retryValue = await store.allocateNext("RE-2026");
      expect(retryValue).toBe(4);
    } finally {
      await dataSource.destroy();
    }
  });

  it("retries findOneOrFail if concurrent insert creates the series row first", async () => {
    const repo = {
      findOne: vi.fn().mockResolvedValueOnce(null),
      save: vi
        .fn()
        .mockRejectedValueOnce(new Error("UNIQUE constraint failed"))
        .mockResolvedValueOnce(new EinvoiceCounter({ series: "RE-2026", lastValue: 1 })),
      findOneOrFail: vi
        .fn()
        .mockResolvedValueOnce(new EinvoiceCounter({ series: "RE-2026", lastValue: 0 })),
    };
    const fakeConnection = {
      rawConnection: { options: { type: "postgres" } },
      getRepository: () => repo,
      withTransaction: async <T>(work: (ctx: RequestContext) => Promise<T>) =>
        work({} as RequestContext),
    } as unknown as TransactionalConnection;

    const store = new EinvoiceNumberingStore(fakeConnection);
    await expect(store.allocateNext("RE-2026")).resolves.toBe(1);
    expect(repo.findOneOrFail).toHaveBeenCalledTimes(1);
  });
});

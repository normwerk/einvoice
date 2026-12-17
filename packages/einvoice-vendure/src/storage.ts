import { constants } from "node:fs";
import { access, mkdir, readFile, unlink, writeFile } from "node:fs/promises";
import path from "node:path";
import { PluginError } from "./errors.js";

/**
 * Private artifact storage abstraction for issued e-invoice XML and PDF files.
 * Implementations must keep artifacts outside public HTTP asset routes.
 */
export interface EinvoiceStorageStrategy {
  writeFile(key: string, bytes: Uint8Array | Buffer): Promise<string>;
  readFile(key: string): Promise<Buffer>;
  deleteFile(key: string): Promise<void>;
  exists(key: string): Promise<boolean>;
}

/**
 * Validates a relative storage key and resolves it inside `baseDir`, rejecting path traversal
 * (`..`), null bytes, backslashes, or absolute paths.
 */
export function resolveStoragePath(baseDir: string, key: string): string {
  if (
    typeof key !== "string" ||
    key.trim() === "" ||
    key.includes("\0") ||
    key.includes("\\") ||
    path.isAbsolute(key)
  ) {
    throw new PluginError("INVALID_STORAGE_KEY", `Invalid e-invoice storage key "${String(key)}".`);
  }
  const resolvedBase = path.resolve(baseDir);
  const resolvedTarget = path.resolve(resolvedBase, key);
  const relative = path.relative(resolvedBase, resolvedTarget);
  if (relative === "" || relative.startsWith("..") || path.isAbsolute(relative)) {
    throw new PluginError("INVALID_STORAGE_KEY", `Storage key "${key}" escapes storage root.`);
  }
  return resolvedTarget;
}

/**
 * Stores XML and PDF artifacts under a private directory on the local filesystem.
 */
export class LocalEinvoiceStorageStrategy implements EinvoiceStorageStrategy {
  private readonly baseDir: string;

  constructor(baseDir: string) {
    if (typeof baseDir !== "string" || baseDir.trim() === "") {
      throw new PluginError(
        "INVALID_PLUGIN_OPTIONS",
        "LocalEinvoiceStorageStrategy requires a non-empty baseDir.",
      );
    }
    this.baseDir = path.resolve(baseDir);
  }

  async writeFile(key: string, bytes: Uint8Array | Buffer): Promise<string> {
    const filePath = resolveStoragePath(this.baseDir, key);
    await mkdir(path.dirname(filePath), { recursive: true, mode: 0o700 });
    await writeFile(filePath, bytes, { mode: 0o600 });
    return key;
  }

  async readFile(key: string): Promise<Buffer> {
    const filePath = resolveStoragePath(this.baseDir, key);
    return readFile(filePath);
  }

  async deleteFile(key: string): Promise<void> {
    const filePath = resolveStoragePath(this.baseDir, key);
    try {
      await unlink(filePath);
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code === "ENOENT") {
        return;
      }
      throw error;
    }
  }

  async exists(key: string): Promise<boolean> {
    const filePath = resolveStoragePath(this.baseDir, key);
    try {
      await access(filePath, constants.F_OK);
      return true;
    } catch {
      return false;
    }
  }
}

export function buildArtifactStorageKey(
  orderId: string,
  documentNumber: string,
  extension: "xml" | "pdf",
): string {
  const safeOrder = orderId.replace(/[^a-zA-Z0-9_-]/g, "_");
  const safeNumber = documentNumber.replace(/[^a-zA-Z0-9._-]/g, "_");
  return `${safeOrder}/${safeNumber}.${extension}`;
}

import { randomUUID } from "node:crypto";
import { constants } from "node:fs";
import { chmod, lstat, mkdir, open, readdir, realpath, rename, unlink } from "node:fs/promises";
import path from "node:path";
import {
  attachmentBytesMatchMime,
  MAX_ATTACHMENT_BYTES,
  type EnquiryAttachmentInput,
} from "./enquiry-core";

const STORAGE_KEY_PREFIX = "local:attachments/";
const PUBLIC_ROOT = path.join(process.cwd(), "public");
const FILE_PATTERN = /^([0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12})\.(jpg|jpeg|png|webp|pdf)$/i;
// New staged-delete names preserve the original file name so crash recovery can
// tell whether the database row was committed or rolled back.
const STAGED_DELETE_PATTERN = /^\.deleting-([0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}\.(?:jpg|jpeg|png|webp|pdf))\.tmp$/i;
// Legacy staged names were random UUIDs without the original extension. They
// cannot be mapped back to a row and are safe to purge once stale.
const LEGACY_STAGED_DELETE_PATTERN = /^\.deleting-([0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12})\.tmp$/i;

export type AttachmentCleanupResult = {
  scanned: number;
  kept: string[];
  restored: string[];
  removedOrphans: string[];
  removedStaged: string[];
  skippedRecent: string[];
  unknown: string[];
  errors: string[];
};

export class AttachmentStorageError extends Error {
  constructor(message: string, readonly httpStatus: number = 500) {
    super(message);
    this.name = "AttachmentStorageError";
  }
}

function pathIsWithin(parent: string, target: string): boolean {
  const relative = path.relative(parent, target);
  return relative === "" || (!relative.startsWith(`..${path.sep}`) && relative !== ".." && !path.isAbsolute(relative));
}

function safeRoot(root: string): string {
  const resolvedRoot = path.resolve(root);
  if (pathIsWithin(PUBLIC_ROOT, resolvedRoot)) {
    throw new AttachmentStorageError("Upload storage must be outside the public directory.", 500);
  }
  return resolvedRoot;
}

export function resolveLocalAttachmentPath(
  root: string,
  storageKey: string,
): string {
  if (!storageKey.startsWith(STORAGE_KEY_PREFIX)) {
    throw new AttachmentStorageError("Invalid local attachment key.", 404);
  }
  const name = storageKey.slice(STORAGE_KEY_PREFIX.length);
  if (!FILE_PATTERN.test(name)) {
    throw new AttachmentStorageError("Invalid local attachment key.", 404);
  }
  const resolvedRoot = safeRoot(root);
  const target = path.resolve(resolvedRoot, "attachments", name);
  if (!pathIsWithin(resolvedRoot, target) || pathIsWithin(PUBLIC_ROOT, target)) {
    throw new AttachmentStorageError("Invalid local attachment path.", 404);
  }
  return target;
}

function configuredRoot(): string {
  if (process.env.VERCEL === "1" || process.env.VERCEL_ENV) {
    throw new AttachmentStorageError(
      "Local attachment storage requires a persistent-disk host; serverless storage is unavailable.",
      503,
    );
  }

  const configured = process.env.MMH_UPLOAD_DIR?.trim();
  if (process.env.NODE_ENV === "production" && (!configured || !path.isAbsolute(configured))) {
    throw new AttachmentStorageError(
      "Set MMH_UPLOAD_DIR to an absolute path on a persistent disk before enabling uploads.",
      503,
    );
  }

  return safeRoot(configured || path.join(process.cwd(), ".mmh-uploads"));
}

async function ensureAttachmentDirectory(root: string): Promise<{ root: string; directory: string }> {
  const resolvedRoot = safeRoot(root);
  await mkdir(resolvedRoot, { recursive: true, mode: 0o700 });
  const canonicalRoot = await realpath(resolvedRoot);
  await chmod(canonicalRoot, 0o700);
  const publicRoot = await realpath(PUBLIC_ROOT);
  if (pathIsWithin(publicRoot, canonicalRoot)) {
    throw new AttachmentStorageError("Upload storage must be outside the public directory.", 500);
  }

  const directory = path.join(canonicalRoot, "attachments");
  await mkdir(directory, { recursive: true, mode: 0o700 });
  const canonicalDirectory = await realpath(directory);
  await chmod(canonicalDirectory, 0o700);
  if (!pathIsWithin(canonicalRoot, canonicalDirectory) || pathIsWithin(publicRoot, canonicalDirectory)) {
    throw new AttachmentStorageError("Upload directory resolves outside private storage.", 500);
  }
  return { root: canonicalRoot, directory: canonicalDirectory };
}

function keyFor(fileName: string): string {
  const extension = path.extname(fileName).toLowerCase();
  if (![".jpg", ".jpeg", ".png", ".webp", ".pdf"].includes(extension)) {
    throw new AttachmentStorageError("Unsupported attachment extension.", 400);
  }
  return `${STORAGE_KEY_PREFIX}${randomUUID()}${extension}`;
}

export async function storeLocalAttachment(
  attachment: EnquiryAttachmentInput,
  explicitRoot?: string,
): Promise<{ storageKey: string }> {
  const root = explicitRoot
    ? safeRoot(explicitRoot)
    : configuredRoot();
  await ensureAttachmentDirectory(root);
  const bytes = Buffer.from(attachment.dataBase64, "base64");
  if (
    bytes.length !== attachment.sizeBytes ||
    bytes.length > MAX_ATTACHMENT_BYTES ||
    !attachmentBytesMatchMime(attachment.mimeType, bytes)
  ) {
    throw new AttachmentStorageError("Attachment content failed validation.", 400);
  }

  const storageKey = keyFor(attachment.fileName);
  const target = resolveLocalAttachmentPath(root, storageKey);
  const noFollow = constants.O_NOFOLLOW ?? 0;
  let file;
  let created = false;
  try {
    file = await open(target, constants.O_WRONLY | constants.O_CREAT | constants.O_EXCL | noFollow, 0o600);
    created = true;
    await file.writeFile(bytes);
    await file.sync();
  } catch {
    if (created) await unlink(target).catch(() => undefined);
    throw new AttachmentStorageError("Could not store attachment safely.", 500);
  } finally {
    await file?.close().catch(() => undefined);
  }

  return { storageKey };
}

export async function readLocalAttachment(
  storageKey: string,
  mimeType: string,
  explicitRoot?: string,
): Promise<Buffer> {
  const root = explicitRoot ? safeRoot(explicitRoot) : configuredRoot();
  const { root: canonicalRoot } = await ensureAttachmentDirectory(root);
  const target = resolveLocalAttachmentPath(canonicalRoot, storageKey);
  const noFollow = constants.O_NOFOLLOW ?? 0;
  let file;
  try {
    file = await open(target, constants.O_RDONLY | noFollow);
    const stats = await file.stat();
    if (!stats.isFile() || stats.size <= 0 || stats.size > MAX_ATTACHMENT_BYTES) {
      throw new AttachmentStorageError("Stored attachment is invalid.", 404);
    }
    const bytes = await file.readFile();
    if (!attachmentBytesMatchMime(mimeType, bytes)) {
      throw new AttachmentStorageError("Stored attachment failed content validation.", 404);
    }
    return bytes;
  } catch (error) {
    if (error instanceof AttachmentStorageError) throw error;
    if ((error as NodeJS.ErrnoException).code === "ENOENT") {
      throw new AttachmentStorageError("Attachment file is missing.", 404);
    }
    throw new AttachmentStorageError("Could not read attachment.", 500);
  } finally {
    await file?.close().catch(() => undefined);
  }
}

export async function stageLocalAttachmentDelete(
  storageKey: string,
  explicitRoot?: string,
): Promise<string> {
  const root = explicitRoot ? safeRoot(explicitRoot) : configuredRoot();
  const { directory, root: canonicalRoot } = await ensureAttachmentDirectory(root);
  const source = resolveLocalAttachmentPath(canonicalRoot, storageKey);
  const fileName = storageKey.slice(STORAGE_KEY_PREFIX.length);
  const stagedName = `.deleting-${fileName}.tmp`;
  try {
    await rename(source, path.join(directory, stagedName));
    return stagedName;
  } catch {
    throw new AttachmentStorageError("Could not stage attachment deletion.", 500);
  }
}

function stagedPath(directory: string, stagedName: string): string {
  if (
    !STAGED_DELETE_PATTERN.test(stagedName) &&
    !LEGACY_STAGED_DELETE_PATTERN.test(stagedName)
  ) {
    throw new AttachmentStorageError("Invalid staged attachment key.", 404);
  }
  return path.join(directory, stagedName);
}

export async function restoreStagedLocalAttachment(
  storageKey: string,
  stagedName: string,
  explicitRoot?: string,
): Promise<void> {
  const root = explicitRoot ? safeRoot(explicitRoot) : configuredRoot();
  const { directory, root: canonicalRoot } = await ensureAttachmentDirectory(root);
  const target = resolveLocalAttachmentPath(canonicalRoot, storageKey);
  await rename(stagedPath(directory, stagedName), target);
}

export async function purgeStagedLocalAttachment(
  stagedName: string,
  explicitRoot?: string,
): Promise<void> {
  const root = explicitRoot ? safeRoot(explicitRoot) : configuredRoot();
  const { directory } = await ensureAttachmentDirectory(root);
  await unlink(stagedPath(directory, stagedName));
}

export async function removeLocalAttachment(storageKey: string, explicitRoot?: string): Promise<void> {
  const root = explicitRoot ? safeRoot(explicitRoot) : configuredRoot();
  const { root: canonicalRoot } = await ensureAttachmentDirectory(root);
  const target = resolveLocalAttachmentPath(canonicalRoot, storageKey);
  await unlink(target).catch((error: NodeJS.ErrnoException) => {
    if (error.code !== "ENOENT") throw error;
  });
}

async function fileExists(filePath: string): Promise<boolean> {
  try {
    const stats = await lstat(filePath);
    return stats.isFile();
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === "ENOENT") return false;
    throw error;
  }
}

/**
 * Repairs staged deletes and removes local attachment files that are no longer
 * referenced by the database. Files newer than `minAgeMs` are left alone so an
 * in-flight upload/delete cannot be cleaned up underneath a request.
 */
export async function reconcileLocalAttachments(input: {
  referencedStorageKeys: Iterable<string>;
  explicitRoot?: string;
  minAgeMs?: number;
  dryRun?: boolean;
  now?: number;
}): Promise<AttachmentCleanupResult> {
  const root = input.explicitRoot ? safeRoot(input.explicitRoot) : configuredRoot();
  const { directory, root: canonicalRoot } = await ensureAttachmentDirectory(root);
  const referenced = new Set(input.referencedStorageKeys);
  const minAgeMs = input.minAgeMs ?? 60 * 60 * 1000;
  const dryRun = input.dryRun ?? false;
  const now = input.now ?? Date.now();
  const result: AttachmentCleanupResult = {
    scanned: 0,
    kept: [],
    restored: [],
    removedOrphans: [],
    removedStaged: [],
    skippedRecent: [],
    unknown: [],
    errors: [],
  };

  const entries = await readdir(directory, { withFileTypes: true });
  for (const entry of entries) {
    const name = entry.name;
    const entryPath = path.join(directory, name);
    if (!entry.isFile()) {
      result.unknown.push(name);
      continue;
    }

    let stats;
    try {
      stats = await lstat(entryPath);
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code === "ENOENT") continue;
      result.errors.push(`${name}: could not inspect file`);
      continue;
    }
    if (!stats.isFile()) {
      result.unknown.push(name);
      continue;
    }
    result.scanned += 1;

    if (now - stats.mtimeMs < minAgeMs) {
      result.skippedRecent.push(name);
      continue;
    }

    const stagedMatch = STAGED_DELETE_PATTERN.exec(name);
    if (stagedMatch) {
      const originalName = stagedMatch[1];
      const storageKey = `${STORAGE_KEY_PREFIX}${originalName}`;
      try {
        if (!referenced.has(storageKey)) {
          if (!dryRun) await unlink(entryPath);
          result.removedStaged.push(name);
          continue;
        }

        const target = resolveLocalAttachmentPath(canonicalRoot, storageKey);
        if (await fileExists(target)) {
          if (!dryRun) await unlink(entryPath);
          result.removedStaged.push(name);
        } else {
          if (!dryRun) await rename(entryPath, target);
          result.restored.push(name);
        }
      } catch {
        result.errors.push(`${name}: could not reconcile staged attachment`);
      }
      continue;
    }

    if (LEGACY_STAGED_DELETE_PATTERN.test(name)) {
      try {
        if (!dryRun) await unlink(entryPath);
        result.removedStaged.push(name);
      } catch {
        result.errors.push(`${name}: could not remove legacy staged attachment`);
      }
      continue;
    }

    if (!FILE_PATTERN.test(name)) {
      result.unknown.push(name);
      continue;
    }

    const storageKey = `${STORAGE_KEY_PREFIX}${name}`;
    if (referenced.has(storageKey)) {
      result.kept.push(name);
      continue;
    }

    try {
      if (!dryRun) await unlink(entryPath);
      result.removedOrphans.push(name);
    } catch {
      result.errors.push(`${name}: could not remove orphaned attachment`);
    }
  }

  return result;
}
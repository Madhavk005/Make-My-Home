import test from "node:test";
import assert from "node:assert/strict";
import { mkdtemp, readdir, readFile, rm, stat, utimes, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import {
  purgeStagedLocalAttachment,
  readLocalAttachment,
  reconcileLocalAttachments,
  removeLocalAttachment,
  resolveLocalAttachmentPath,
  restoreStagedLocalAttachment,
  stageLocalAttachmentDelete,
  storeLocalAttachment,
  AttachmentStorageError,
} from "../src/lib/local-attachment-storage-core";

const bytes = Buffer.from([0xff, 0xd8, 0xff, 0x00, 0x01]);
const payload = {
  fileName: "../../site-photo.jpg",
  mimeType: "image/jpeg",
  sizeBytes: bytes.length,
  dataBase64: bytes.toString("base64"),
};

test("stores under a random private path and supports read, staged delete, and restore", async () => {
  const root = await mkdtemp(path.join(os.tmpdir(), "mmh-attachments-"));
  try {
    const stored = await storeLocalAttachment(payload, root);
    assert.match(stored.storageKey, /^local:attachments\/[0-9a-f-]{36}\.jpg$/i);

    const filePath = resolveLocalAttachmentPath(root, stored.storageKey);
    assert.equal(filePath.startsWith(path.join(process.cwd(), "public") + path.sep), false);
    assert.equal((await stat(path.join(root, "attachments"))).mode & 0o777, 0o700);
    assert.equal((await stat(filePath)).mode & 0o777, 0o600);
    assert.deepEqual(await readFile(filePath), bytes);
    assert.deepEqual(await readLocalAttachment(stored.storageKey, "image/jpeg", root), bytes);

    const staged = await stageLocalAttachmentDelete(stored.storageKey, root);
    assert.match(staged, /^\.deleting-[0-9a-f-]{36}\.jpg\.tmp$/i);
    await assert.rejects(readLocalAttachment(stored.storageKey, "image/jpeg", root));
    await restoreStagedLocalAttachment(stored.storageKey, staged, root);
    assert.deepEqual(await readLocalAttachment(stored.storageKey, "image/jpeg", root), bytes);

    const finalStage = await stageLocalAttachmentDelete(stored.storageKey, root);
    await purgeStagedLocalAttachment(finalStage, root);
    await assert.rejects(readLocalAttachment(stored.storageKey, "image/jpeg", root));
  } finally {
    await rm(root, { recursive: true, force: true });
  }
});

test("rejects traversal keys and roots inside public", () => {
  const root = path.join(os.tmpdir(), "mmh-storage-test");
  assert.throws(
    () => resolveLocalAttachmentPath(root, "local:attachments/../../secret.pdf"),
    AttachmentStorageError,
  );
  assert.throws(
    () => resolveLocalAttachmentPath(path.join(process.cwd(), "public", "uploads"), "local:attachments/00000000-0000-4000-8000-000000000000.pdf"),
    AttachmentStorageError,
  );
});

test("refuses local uploads on Vercel's ephemeral filesystem", async () => {
  const previous = process.env.VERCEL;
  process.env.VERCEL = "1";
  try {
    await assert.rejects(
      storeLocalAttachment(payload),
      (error: unknown) => error instanceof AttachmentStorageError && error.httpStatus === 503,
    );
  } finally {
    if (previous === undefined) delete process.env.VERCEL;
    else process.env.VERCEL = previous;
  }
});

test("removes a local attachment idempotently", async () => {
  const root = await mkdtemp(path.join(os.tmpdir(), "mmh-attachments-"));
  try {
    const stored = await storeLocalAttachment(payload, root);
    await removeLocalAttachment(stored.storageKey, root);
    await removeLocalAttachment(stored.storageKey, root);
    await assert.rejects(readLocalAttachment(stored.storageKey, "image/jpeg", root));
  } finally {
    await rm(root, { recursive: true, force: true });
  }
});

test("reconciliation restores staged deletes still referenced by the database", async () => {
  const root = await mkdtemp(path.join(os.tmpdir(), "mmh-attachments-"));
  try {
    const stored = await storeLocalAttachment(payload, root);
    const staged = await stageLocalAttachmentDelete(stored.storageKey, root);
    const summary = await reconcileLocalAttachments({
      referencedStorageKeys: [stored.storageKey],
      explicitRoot: root,
      minAgeMs: 0,
      now: Date.now() + 1000,
    });
    assert.deepEqual(summary.restored, [staged]);
    assert.deepEqual(await readLocalAttachment(stored.storageKey, "image/jpeg", root), bytes);
  } finally {
    await rm(root, { recursive: true, force: true });
  }
});

test("reconciliation removes unreferenced attachments, staged deletes, and stale tmp files", async () => {
  const root = await mkdtemp(path.join(os.tmpdir(), "mmh-attachments-"));
  try {
    const referenced = await storeLocalAttachment(payload, root);
    const orphan = await storeLocalAttachment(payload, root);
    const stagedSource = await storeLocalAttachment(payload, root);
    const stagedGone = await stageLocalAttachmentDelete(stagedSource.storageKey, root);

    const directory = path.join(root, "attachments");
    const unknownPath = path.join(directory, "notes.txt");
    const legacyStagedName = ".deleting-00000000-0000-4000-8000-000000000000.tmp";
    const legacyPath = path.join(directory, legacyStagedName);
    await writeFile(unknownPath, "keep me");
    await writeFile(legacyPath, "old staged");

    const old = new Date(Date.now() - 2 * 60 * 60 * 1000);
    for (const name of await readdir(directory)) {
      await utimes(path.join(directory, name), old, old);
    }

    const dryRun = await reconcileLocalAttachments({
      referencedStorageKeys: [referenced.storageKey],
      explicitRoot: root,
      minAgeMs: 60_000,
      dryRun: true,
    });
    assert.deepEqual(dryRun.removedStaged.sort(), [legacyStagedName, stagedGone].sort());
    assert.deepEqual(dryRun.removedOrphans, [path.basename(resolveLocalAttachmentPath(root, orphan.storageKey))]);
    assert.deepEqual(dryRun.unknown, ["notes.txt"]);
    assert.deepEqual(dryRun.kept, [path.basename(resolveLocalAttachmentPath(root, referenced.storageKey))]);
    assert.equal((await stat(legacyPath)).isFile(), true);

    const applied = await reconcileLocalAttachments({
      referencedStorageKeys: [referenced.storageKey],
      explicitRoot: root,
      minAgeMs: 60_000,
    });
    assert.deepEqual(applied.errors, []);
    assert.deepEqual(applied.removedStaged.sort(), [legacyStagedName, stagedGone].sort());
    assert.deepEqual(applied.removedOrphans, [path.basename(resolveLocalAttachmentPath(root, orphan.storageKey))]);
    assert.deepEqual(await readLocalAttachment(referenced.storageKey, "image/jpeg", root), bytes);
    await assert.rejects(stat(legacyPath));
    await assert.rejects(stat(resolveLocalAttachmentPath(root, orphan.storageKey)));
    assert.equal((await stat(unknownPath)).isFile(), true);
  } finally {
    await rm(root, { recursive: true, force: true });
  }
});

test("reconciliation skips recent files so in-flight uploads and deletes are not touched", async () => {
  const root = await mkdtemp(path.join(os.tmpdir(), "mmh-attachments-"));
  try {
    const recentOrphan = await storeLocalAttachment(payload, root);
    const stagedSource = await storeLocalAttachment(payload, root);
    const staged = await stageLocalAttachmentDelete(stagedSource.storageKey, root);
    const summary = await reconcileLocalAttachments({
      referencedStorageKeys: [],
      explicitRoot: root,
      minAgeMs: 60_000,
      now: Date.now(),
    });
    assert.deepEqual(
      summary.skippedRecent.sort(),
      [path.basename(resolveLocalAttachmentPath(root, recentOrphan.storageKey)), staged].sort(),
    );
    assert.deepEqual(summary.removedStaged, []);
    assert.deepEqual(summary.removedOrphans, []);
  } finally {
    await rm(root, { recursive: true, force: true });
  }
});
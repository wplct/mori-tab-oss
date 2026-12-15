import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, readFileSync, rmSync, existsSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import {
  issueRecovery,
  digest,
  reconcileRecovery,
  mirror,
} from "../server/files.ts";
import { initial } from "../shared/desk.ts";

test("旧恢复码摘要全部保留，明文只写新增码，核销后重启不会重新补发", (t) => {
  const dir = mkdtempSync(join(tmpdir(), "mori-codes-"));
  t.after(() => rmSync(dir, { recursive: true }));
  const old = Array.from({ length: 6 }, (_, i) => digest("old" + i));
  const hashes = issueRecovery(dir, old);
  assert.deepEqual(hashes.slice(0, 6), old);
  const read = () =>
    readFileSync(dir + "/recovery-codes.txt", "utf8")
      .trim()
      .split("\n");
  const plain = read();
  assert.deepEqual(plain.map(digest), hashes.slice(6));
  const remaining = hashes.slice(0, -1);
  reconcileRecovery(dir, remaining);
  reconcileRecovery(dir, remaining);
  assert.deepEqual(read(), plain.slice(0, -1));
});
test("图片缺失时保留当前桌面，恢复后可以重试，同版本不会覆盖其他历史记录", (t) => {
  const dir = mkdtempSync(join(tmpdir(), "mori-snapshot-"));
  t.after(() => rmSync(dir, { recursive: true }));
  const original = { version: 2, desk: initial };
  mirror(dir, original, () => undefined);
  const read = () =>
    JSON.parse(readFileSync(dir + "/sync/desktop.json", "utf8"));
  const newer = {
    version: 3,
    desk: {
      ...initial,
      prefs: { ...initial.prefs, wall: crypto.randomUUID() },
    },
  };
  assert.throws(() => mirror(dir, newer, () => undefined));
  assert.deepEqual(read(), original);
  mirror(dir, newer, () => new Uint8Array([1, 2, 3]));
  assert.deepEqual(read(), newer);
  assert(existsSync(dir + "/sync/history/00000002.json"));
  assert.throws(() =>
    mirror(dir, { ...original, version: 3 }, () => undefined),
  );
  assert.deepEqual(read(), newer);
});

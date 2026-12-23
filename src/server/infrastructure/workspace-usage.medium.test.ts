import { afterEach, beforeEach, describe, expect, test } from "bun:test";
import {
  mkdirSync,
  mkdtempSync,
  rmSync,
  symlinkSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { createWorkspaceMeter } from "@/server/infrastructure/workspace-usage";

let base: string;

beforeEach(() => {
  base = mkdtempSync(join(tmpdir(), "workspace-usage-"));
});

afterEach(() => {
  rmSync(base, { recursive: true, force: true });
});

const ENV = { PATH: process.env["PATH"] ?? "/usr/bin:/bin" };

function folderWith(name: string, bytes: number): string {
  const dir = join(base, name);
  mkdirSync(dir);
  writeFileSync(join(dir, "file"), new Uint8Array(bytes));
  return dir;
}

describe("createWorkspaceMeter", () => {
  test("measures the folders together", async () => {
    const dirs = [
      folderWith("repos", 100_000),
      folderWith("runs", 100_000),
      folderWith("scratch", 100_000),
    ];

    const bytes = await createWorkspaceMeter({
      dirs,
      env: ENV,
      timeoutMs: 10_000,
    }).measure();

    // 使っている量(ブロック単位)を数えるので、中身の大きさ以上になる。
    expect(bytes).toBeGreaterThanOrEqual(300_000);
  });

  test("measures what a symbolic link to a folder points to", async () => {
    const real = folderWith("real", 100_000);
    const link = join(base, "link");
    symlinkSync(real, link);

    const bytes = await createWorkspaceMeter({
      dirs: [link],
      env: ENV,
      timeoutMs: 10_000,
    }).measure();

    expect(bytes).toBeGreaterThanOrEqual(100_000);
  });

  test("still answers when one of the folders is missing", async () => {
    const dirs = [folderWith("repos", 100_000), join(base, "missing")];

    const bytes = await createWorkspaceMeter({
      dirs,
      env: ENV,
      timeoutMs: 10_000,
    }).measure();

    expect(bytes).toBeGreaterThanOrEqual(100_000);
  });

  test("returns null when no folder can be measured", async () => {
    const bytes = await createWorkspaceMeter({
      dirs: [join(base, "missing")],
      env: ENV,
      timeoutMs: 10_000,
    }).measure();

    expect(bytes).toBeNull();
  });

  test("returns null when the command does not finish in time", async () => {
    const bytes = await createWorkspaceMeter({
      dirs: [base],
      env: ENV,
      timeoutMs: 200,
      // 眠りが終わっても、同じ null になる。止めなければ、テストの上限を超えて落ちるよう、長く眠る。
      command: ["/bin/sh", "-c", "sleep 60", "sh"],
    }).measure();

    expect(bytes).toBeNull();
  });

  test("returns null when the command cannot start", async () => {
    const bytes = await createWorkspaceMeter({
      dirs: [base],
      env: ENV,
      timeoutMs: 10_000,
      command: [join(base, "no-such-command")],
    }).measure();

    expect(bytes).toBeNull();
  });
});

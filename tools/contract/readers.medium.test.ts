import { expect, test } from "bun:test";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { createProcessRegistry } from "@/server/infrastructure/process/process-registry";

import { readFake } from "./readers";
import { failureLines } from "./report";

// 読み出しを足して、偽の `gh` に答えを足し忘れると、本物との比べは GitHub に向けて流すまで気づけない。ここで先に見つける。
test("the fake gh answers every read that is sent to it", async () => {
  const root = mkdtempSync(join(tmpdir(), "afk-contract-readers-"));
  try {
    const results = await readFake(root, {
      registry: createProcessRegistry(),
      log: () => {},
    });

    expect(failureLines(results)).toEqual([]);
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
}, 60_000);

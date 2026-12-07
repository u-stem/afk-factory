import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import {
  chmod,
  mkdir,
  mkdtemp,
  readFile,
  rm,
  writeFile,
} from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { openUrl } from "@/cli/opener";

// 本物のブラウザは開かない。PATH の先頭に置いた偽の `open` が、渡された引数を記録する。
let root = "";
let bin = "";
let record = "";

async function stub(name: string, body: string) {
  const path = join(bin, name);
  await writeFile(path, `#!/bin/sh\n${body}\n`);
  await chmod(path, 0o755);
}

beforeAll(async () => {
  root = await mkdtemp(join(tmpdir(), "afkctl-opener-"));
  bin = join(root, "bin");
  record = join(root, "record");
  await mkdir(bin);
  await stub("open", `printf '%s\\n' "$#" "$1" > '${record}'`);
  await stub("xdg-open", "exit 3");
});

afterAll(async () => {
  await rm(root, { recursive: true, force: true });
});

describe("openUrl with a stand-in for the opener", () => {
  test("gives the URL to the opener as its only argument", async () => {
    const result = await openUrl("http://127.0.0.1:23500/items/x", {
      platform: "darwin",
      env: { PATH: bin },
    });

    expect([result, await readFile(record, "utf8")]).toEqual([
      { kind: "ok" },
      "1\nhttp://127.0.0.1:23500/items/x\n",
    ]);
  });

  test("reports an opener that fails", async () => {
    const result = await openUrl("http://127.0.0.1:23500", {
      platform: "linux",
      env: { PATH: bin },
    });

    expect(result).toEqual({ kind: "failed", command: "xdg-open" });
  });

  test("reports an opener that is not on the PATH", async () => {
    const result = await openUrl("http://127.0.0.1:23500", {
      platform: "darwin",
      env: { PATH: join(root, "nowhere") },
    });

    expect(result).toEqual({ kind: "missing", command: "open" });
  });
});

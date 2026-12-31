import { afterEach, beforeEach, describe, expect, test } from "bun:test";
import {
  existsSync,
  lstatSync,
  mkdirSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  rmSync,
  symlinkSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

import type { RunOutput } from "@/server/application/run-paths";
import { createRunOutputs } from "@/server/infrastructure/run-outputs";

const outputs = createRunOutputs();

let folder: string;
let output: RunOutput;

beforeEach(() => {
  folder = mkdtempSync(join(tmpdir(), "run-outputs-"));
  output = {
    written: join(folder, "out", "report.json"),
    kept: join(folder, "report.json"),
  };
});

afterEach(() => {
  rmSync(folder, { recursive: true, force: true });
});

describe("prepare", () => {
  test("makes the folder where the command writes", async () => {
    await outputs.prepare(output);

    expect(readdirSync(join(folder, "out"))).toEqual([]);
  });

  // 前の報告や録画が残ると、今回のものと取り違える。コマンドが、同じ名前のフォルダを作っていることもある。
  test("removes what is left in both places", async () => {
    mkdirSync(join(output.written, "inner"), { recursive: true });
    writeFileSync(output.kept, "old");

    await outputs.prepare(output);

    expect([existsSync(output.written), existsSync(output.kept)]).toEqual([
      false,
      false,
    ]);
  });
});

describe("take", () => {
  test("moves what the command wrote to where it is kept", async () => {
    await outputs.prepare(output);
    writeFileSync(output.written, "new");

    await outputs.take(output);

    expect([
      readFileSync(output.kept, "utf8"),
      existsSync(output.written),
    ]).toEqual(["new", false]);
  });

  test("keeps nothing when the command wrote nothing", async () => {
    await outputs.prepare(output);

    await outputs.take(output);

    expect(existsSync(output.kept)).toBe(false);
  });

  // リンクの先は、コマンドの中からは読めない場所でもよい。読む側は、リンクをたどらない。
  test("moves a link without touching what it points to", async () => {
    const other = join(folder, "other");
    writeFileSync(other, "other");
    await outputs.prepare(output);
    symlinkSync(other, output.written);

    await outputs.take(output);

    expect([
      lstatSync(output.kept).isSymbolicLink(),
      readFileSync(other, "utf8"),
    ]).toEqual([true, "other"]);
  });
});

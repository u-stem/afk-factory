import { afterEach, beforeEach, describe, expect, test } from "bun:test";
import { mkdirSync, mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { placeFakeCommand } from "@tools/test-support/fake-command.test-support";

import { resolveBetterleaks } from "@/server/infrastructure/betterleaks/resolve-command";

const TIMEOUT_MS = 30_000;

let root: string;

beforeEach(() => {
  root = mkdtempSync(join(tmpdir(), "resolve-betterleaks-"));
});

afterEach(() => {
  rmSync(root, { recursive: true, force: true });
});

// 偽の mise だけがある PATH で、道具の場所を求める。`script` がなければ、mise もない。
function resolveWith(script?: string): string {
  const bin = join(root, "bin");
  mkdirSync(bin);
  if (script !== undefined) placeFakeCommand(join(bin, "mise"), script);
  return resolveBetterleaks("/checkout", { PATH: bin }, TIMEOUT_MS);
}

describe("resolveBetterleaks", () => {
  test("asks mise for the tool of the checkout", () => {
    expect(resolveWith('echo "$@"')).toBe("-C /checkout which betterleaks");
  });

  test.each([
    ["fails", "echo /somewhere; exit 1"],
    ["answers nothing", "true"],
    ["is not on the PATH", undefined],
  ])("falls back to the name when mise %s", (_case, script) => {
    expect(resolveWith(script)).toBe("betterleaks");
  });
});

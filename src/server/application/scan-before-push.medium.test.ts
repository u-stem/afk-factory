import { describe, expect, test } from "bun:test";

import { createRunControl } from "@/server/application/run-control";
import {
  scanMergeCommit,
  scanProseSources,
} from "@/server/application/scan-before-push";
import { COMMIT_TRAILER } from "@/server/domain/commit-signature";
import { omissionSources } from "@/server/domain/pr-omissions";
import { createBetterleaksScanner } from "@/server/infrastructure/betterleaks/betterleaks-scanner";
import { realBetterleaks } from "@/server/infrastructure/betterleaks/betterleaks-scanner.test-support";

const CHARS = "0123456789abcdefghijklmnopqrstuvwxyzABCDEFGHIJKLMNOPQRSTUVWXYZ";
// stripe-access-token のルールに当たる値。ソースに続けて書くと、リポジトリ自身の betterleaks に当たるので、実行時に組み立てる。
// このルールは、値の前後に区切りを要る。メールアドレスの `@` の前では、区切りに足りない。
const TOKEN = [
  "sk",
  "live",
  Array.from({ length: 24 }, (_, i) => CHARS[(i * 7 + 3) % CHARS.length]).join(
    "",
  ),
].join("_");

function commitObject(name: string, email: string): string {
  const ident = `${name} <${email}> 1700000000 +0900`;
  return [
    "tree 4b825dc642cb6eb9a060e54bf8d69288fbee4904",
    "parent 1111111111111111111111111111111111111111",
    "parent 2222222222222222222222222222222222222222",
    `author ${ident}`,
    `committer ${ident}`,
    "",
    "Merge branch 'trunk' into feature",
    "",
    COMMIT_TRAILER,
    "",
  ].join("\n");
}

function realScan() {
  const leaks = createBetterleaksScanner({
    command: realBetterleaks(),
    reposDir: "/nonexistent",
    env: { PATH: process.env.PATH },
    timeoutMs: 30_000,
    checkTimeoutMs: 30_000,
  });
  return { leaks, stop: createRunControl().begin("p1") };
}

async function scan(name: string, email: string) {
  const { leaks, stop } = realScan();
  return scanMergeCommit(leaks, stop, commitObject(name, email));
}

// 鍵の値らしい、ばらばらの文字。上の `TOKEN` と同じ理由で、実行時に組み立てる。
function value(length: number): string {
  return Array.from(
    { length },
    (_, i) => CHARS[(i * 17 + ((i * i) % 23) + 5) % CHARS.length],
  ).join("");
}

// 記号を整えた後の本文では、記号の間にバックスラッシュとコードの範囲の印が入り、見つからない形。
describe("scanProseSources with betterleaks", () => {
  test.each([
    ["a quoted value and a word", `api_key="${value(40)} production"`],
    ["a quoted value and a note", `client_secret='${value(40)} (検証用)'`],
    [
      "a value with a closing parenthesis",
      `password=${value(12)})${value(12)}`,
    ],
    ["a quoted key", `"api_key": "${value(40)}"`],
  ])("finds %s in a reason", async (_case, reason) => {
    const { leaks, stop } = realScan();
    const sources = omissionSources([
      { part: "x", reason, decidedBy: "agent" },
    ]);

    expect((await scanProseSources(leaks, stop, sources)).kind).toBe("found");
  });
});

describe("scanMergeCommit with betterleaks", () => {
  test("reports a clean merge commit as clean", async () => {
    expect(await scan("Reviewer", "reviewer@example.com")).toEqual({
      kind: "clean",
    });
  });

  test("finds a secret in the name of the author", async () => {
    expect((await scan(TOKEN, "reviewer@example.com")).kind).toBe("found");
  });

  test("finds a secret in the local part of the email address", async () => {
    expect((await scan("Reviewer", `${TOKEN}@example.com`)).kind).toBe("found");
  });
});

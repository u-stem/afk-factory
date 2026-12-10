import { describe, expect, test } from "bun:test";

import { createRunControl } from "@/server/application/run-control";
import { scanMergeCommit } from "@/server/application/scan-before-push";
import { COMMIT_TRAILER } from "@/server/domain/run";
import { createGitleaksScanner } from "@/server/infrastructure/gitleaks/gitleaks-scanner";

const CHARS = "0123456789abcdefghijklmnopqrstuvwxyzABCDEFGHIJKLMNOPQRSTUVWXYZ";
// stripe-access-token のルールに当たる値。ソースに続けて書くと、リポジトリ自身の gitleaks に当たるので、実行時に組み立てる。
// このルールは、値の前後に区切りを要る。メールアドレスの `@` の前では、区切りに足りない。
const TOKEN = [
  "sk",
  "live",
  Array.from({ length: 24 }, (_, i) => CHARS[(i * 7 + 3) % CHARS.length]).join(
    "",
  ),
].join("_");

function realGitleaks(): string {
  const found = Bun.which("gitleaks");
  if (found === null) throw new Error("gitleaks is not on the PATH");
  return found;
}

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

async function scan(name: string, email: string) {
  const leaks = createGitleaksScanner({
    command: realGitleaks(),
    reposDir: "/nonexistent",
    env: { PATH: process.env.PATH },
    timeoutMs: 30_000,
    checkTimeoutMs: 30_000,
  });
  const stop = createRunControl().begin("p1");
  return scanMergeCommit(leaks, stop, commitObject(name, email));
}

describe("scanMergeCommit with gitleaks", () => {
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

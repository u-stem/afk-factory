import { afterEach, beforeEach, describe, expect, test } from "bun:test";
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { createGhCiExposure } from "@/server/infrastructure/gh/gh-ci-exposure";

// テストの上限。テストの全体を流す負荷の下でも、すぐ終わる偽の gh が間に合う長さにする。
const TIMEOUT_MS = 5000;
// 期限で諦めることを確かめるテストの上限。遅い偽の gh は、これより十分長く眠る。
const DEADLINE_MS = 500;

let folder: string;

beforeEach(() => {
  folder = mkdtempSync(join(tmpdir(), "gh-ci-exposure-"));
});

afterEach(() => {
  rmSync(folder, { recursive: true, force: true });
});

// 一時フォルダに偽の gh を置き、そのパスを返す。実物の gh とネットワークには出ない。
// 受けた引数を1行ずつ `calls` に足し、パス(2つ目の引数)ごとに `cases` の答えを出す。知らないパスは 2 で終わる。
function fakeGh(cases: string): string {
  const path = join(folder, "gh");
  writeFileSync(
    path,
    [
      "#!/bin/sh",
      `printf '%s\\n' "$*" >> '${join(folder, "calls")}'`,
      'case "$2" in',
      cases,
      '  *) echo "fake gh: unexpected $*" >&2; exit 2 ;;',
      "esac",
      "",
    ].join("\n"),
    { mode: 0o755 },
  );
  return path;
}

// 個人のリポジトリ。secrets は2ページにわたり、ワークフローの権限は読めない。
// `?` はシェルの case のワイルドカードなので、`?` を含むパスは引用符で囲む。
const USER_REPOSITORY = [
  `  repos/acme/web/actions/permissions) echo '{"enabled":true}' ;;`,
  `  repos/acme/web) echo '{"owner":{"type":"User"}}' ;;`,
  `  "repos/acme/web/actions/secrets?per_page=100") echo '[{"secrets":[{"name":"A"}]},{"secrets":[{"name":"B"}]}]' ;;`,
  `  "repos/acme/web/environments?per_page=100") echo '[{"total_count":0,"environments":[]}]' ;;`,
  `  repos/acme/web/actions/permissions/workflow) echo 'gh: Must have admin rights to Repository. (HTTP 403)' >&2; exit 1 ;;`,
].join("\n");

function callsOf(): string[] {
  return readFileSync(join(folder, "calls"), "utf8").trim().split("\n").sort();
}

describe("createGhCiExposure", () => {
  test("reads the settings through gh", async () => {
    const source = createGhCiExposure({
      command: fakeGh(USER_REPOSITORY),
      timeoutMs: TIMEOUT_MS,
    });

    expect(await source.read("acme/web")).toEqual({
      ok: true,
      value: {
        actionsEnabled: true,
        repositorySecrets: ["A", "B"],
        organizationSecrets: null,
        environments: [],
        workflowPermissions: "unreadable",
      },
    });
  });

  test("asks gh for every page of a list in one call", async () => {
    const source = createGhCiExposure({
      command: fakeGh(USER_REPOSITORY),
      timeoutMs: TIMEOUT_MS,
    });

    await source.read("acme/web");

    expect(callsOf()).toEqual([
      "api repos/acme/web",
      "api repos/acme/web/actions/permissions",
      "api repos/acme/web/actions/permissions/workflow",
      "api repos/acme/web/actions/secrets?per_page=100 --paginate --slurp",
      "api repos/acme/web/environments?per_page=100 --paginate --slurp",
    ]);
  });

  test("answers that gh is missing", async () => {
    const source = createGhCiExposure({
      command: join(folder, "missing"),
      timeoutMs: TIMEOUT_MS,
    });

    expect(await source.read("acme/web")).toEqual({
      ok: false,
      failure: "gh_missing",
    });
  });

  test("gives up at the deadline", async () => {
    const source = createGhCiExposure({
      command: fakeGh("  *) sleep 5 ;;"),
      timeoutMs: DEADLINE_MS,
    });

    expect(await source.read("acme/web")).toEqual({
      ok: false,
      failure: "gh_timeout",
    });
  });
});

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
  `  graphql) echo '{"data":{"repository":{"object":null}}}' ;;`,
].join("\n");

// 保護したブランチだけに絞った Environment を持つ、個人のリポジトリ。classic なルールは main だけで、ruleset はない。
const PROTECTED_REPOSITORY = [
  `  repos/acme/web/actions/permissions) echo '{"enabled":true}' ;;`,
  `  repos/acme/web) echo '{"owner":{"type":"User"}}' ;;`,
  `  "repos/acme/web/actions/secrets?per_page=100") echo '[{"secrets":[]}]' ;;`,
  `  "repos/acme/web/environments?per_page=100") echo '[{"environments":[{"name":"production","deployment_branch_policy":{"protected_branches":true,"custom_branch_policies":false}}]}]' ;;`,
  `  graphql) case "$*" in *branchProtectionRules*) echo '{"data":{"repository":{"branchProtectionRules":{"totalCount":1,"nodes":[{"pattern":"main"}]}}}}' ;; *) echo '{"data":{"repository":{"object":null}}}' ;; esac ;;`,
  `  "repos/acme/web/rulesets?per_page=100") echo '[[]]' ;;`,
  `  repos/acme/web/actions/permissions/workflow) echo '{"default_workflow_permissions":"read","can_approve_pull_request_reviews":false}' ;;`,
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
        branchProtection: null,
        workflowPermissions: "unreadable",
        workflows: [],
      },
    });
  });

  test("asks gh for every page of a list in one call", async () => {
    const source = createGhCiExposure({
      command: fakeGh(USER_REPOSITORY),
      timeoutMs: TIMEOUT_MS,
    });

    await source.read("acme/web");

    expect(callsOf().filter((call) => !call.startsWith("api graphql"))).toEqual(
      [
        "api repos/acme/web",
        "api repos/acme/web/actions/permissions",
        "api repos/acme/web/actions/permissions/workflow",
        "api repos/acme/web/actions/secrets?per_page=100 --paginate --slurp",
        "api repos/acme/web/environments?per_page=100 --paginate --slurp",
      ],
    );
  });

  test("reads the branch protection through gh", async () => {
    const source = createGhCiExposure({
      command: fakeGh(PROTECTED_REPOSITORY),
      timeoutMs: TIMEOUT_MS,
    });

    expect(await source.read("acme/web")).toEqual({
      ok: true,
      value: {
        actionsEnabled: true,
        repositorySecrets: [],
        organizationSecrets: null,
        environments: [{ name: "production", restriction: "restricted" }],
        branchProtection: { classicPatterns: ["main"], rulesetPatterns: [] },
        workflowPermissions: { tokenWrite: false, canApproveReviews: false },
        workflows: [],
      },
    });
  });

  test("asks GraphQL for the rules by the owner and the name", async () => {
    const source = createGhCiExposure({
      command: fakeGh(PROTECTED_REPOSITORY),
      timeoutMs: TIMEOUT_MS,
    });

    await source.read("acme/web");

    expect(
      callsOf()
        .filter((call) => call.includes("branchProtectionRules"))
        .map((call) =>
          call.replace(
            /^api graphql -f query=.* -f owner=/,
            "api graphql -f query=<query> -f owner=",
          ),
        ),
    ).toEqual(["api graphql -f query=<query> -f owner=acme -f name=web"]);
  });

  test("reads the base-context triggers of a workflow through gh", async () => {
    const source = createGhCiExposure({
      command: fakeGh(
        [
          `  repos/acme/web/actions/permissions) echo '{"enabled":true}' ;;`,
          `  repos/acme/web) echo '{"owner":{"type":"User"}}' ;;`,
          `  "repos/acme/web/actions/secrets?per_page=100") echo '[{"secrets":[]}]' ;;`,
          `  "repos/acme/web/environments?per_page=100") echo '[{"total_count":0,"environments":[]}]' ;;`,
          `  repos/acme/web/actions/permissions/workflow) echo '{"default_workflow_permissions":"read","can_approve_pull_request_reviews":false}' ;;`,
          `  graphql) case "$*" in *"object(oid:"*) echo '{"data":{"repository":{"f0":{"text":"on: pull_request_target","isTruncated":false}}}}' ;; *) echo '{"data":{"repository":{"object":{"entries":[{"name":"preview.yml","type":"blob","mode":33188,"object":{"oid":"abc","byteSize":24,"isBinary":false}}]}}}}' ;; esac ;;`,
        ].join("\n"),
      ),
      timeoutMs: TIMEOUT_MS,
    });

    const answer = await source.read("acme/web");

    expect(
      answer.ok && answer.value.actionsEnabled !== false
        ? answer.value.workflows
        : undefined,
    ).toEqual([
      {
        path: ".github/workflows/preview.yml",
        triggers: ["pull_request_target"],
        writePermissions: [],
      },
    ]);
  });

  test("reads only the workflows through gh, without the other settings", async () => {
    const source = createGhCiExposure({
      command: fakeGh(
        `  graphql) case "$*" in *"object(oid:"*) echo '{"data":{"repository":{"f0":{"text":"on: issue_comment","isTruncated":false}}}}' ;; *) echo '{"data":{"repository":{"object":{"entries":[{"name":"bot.yml","type":"blob","mode":33188,"object":{"oid":"abc","byteSize":24,"isBinary":false}}]}}}}' ;; esac ;;`,
      ),
      timeoutMs: TIMEOUT_MS,
    });

    expect(await source.readWorkflows("acme/web")).toEqual({
      ok: true,
      value: [
        {
          path: ".github/workflows/bot.yml",
          triggers: ["issue_comment"],
          writePermissions: [],
        },
      ],
    });
  });

  test("reads the workflows of a commit through gh, with the commit as variables", async () => {
    const commit = "1".repeat(40);
    const source = createGhCiExposure({
      command: fakeGh(
        `  graphql) echo '{"data":{"repository":{"revision":{"oid":"${commit}"},"object":null}}}' ;;`,
      ),
      timeoutMs: TIMEOUT_MS,
    });

    const answer = await source.readWorkflows("acme/web", commit);

    expect([answer, callsOf()[0]?.includes(`revision=${commit}`)]).toEqual([
      { ok: true, value: [] },
      true,
    ]);
  });

  test("calls gh for the workflows only through GraphQL", async () => {
    const source = createGhCiExposure({
      command: fakeGh(
        `  graphql) echo '{"data":{"repository":{"object":null}}}' ;;`,
      ),
      timeoutMs: TIMEOUT_MS,
    });

    await source.readWorkflows("acme/web");

    expect(callsOf().map((call) => call.split(" ")[1])).toEqual(["graphql"]);
  });

  test("answers that the workflows cannot be read", async () => {
    const source = createGhCiExposure({
      command: fakeGh(
        `  graphql) echo '{"errors":[{"type":"FORBIDDEN"}],"data":null}' ;;`,
      ),
      timeoutMs: TIMEOUT_MS,
    });

    expect(await source.readWorkflows("acme/web")).toEqual({
      ok: true,
      value: "unreadable",
    });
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

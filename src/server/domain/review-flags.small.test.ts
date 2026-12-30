import { describe, expect, test } from "bun:test";

import {
  changedTestFiles,
  type FileChange,
  NO_CONTENT_SCAN,
  NO_TEST_SCAN,
  type ReviewFlagKind,
  reviewFlagReason,
  reviewFlags as reviewFlagsOf,
  touchedFlagKinds,
} from "@/server/domain/review-flags";

const NO_CLOSING = { references: [], unread: [] };

// 中身を読んで確かめた結果は、指定しなければ、当たるものがないものとする。
function reviewFlags(
  changes: Parameters<typeof reviewFlagsOf>[0],
  protectedPaths: Parameters<typeof reviewFlagsOf>[1],
  ciPaths: Parameters<typeof reviewFlagsOf>[2],
  closing: Parameters<typeof reviewFlagsOf>[3],
  testScan: Parameters<typeof reviewFlagsOf>[4] = NO_TEST_SCAN,
  contentScan: Parameters<typeof reviewFlagsOf>[5] = NO_CONTENT_SCAN,
) {
  return reviewFlagsOf(
    changes,
    protectedPaths,
    ciPaths,
    closing,
    testScan,
    contentScan,
  );
}

// `deletedLines` を省くと、消した行の数を数えていない変更になる。
function modified(path: string, deletedLines?: number | null): FileChange {
  return deletedLines === undefined
    ? { status: "M", path }
    : { status: "M", path, deleted: deletedLines };
}

function added(path: string): FileChange {
  return { status: "A", path };
}

function deleted(path: string): FileChange {
  return { status: "D", path };
}

describe("reviewFlags", () => {
  test("returns no flags for ordinary changes", () => {
    const changes = [modified("src/app.ts"), deleted("src/old.ts")];

    expect(reviewFlags(changes, [], [], NO_CLOSING)).toEqual([]);
  });

  test.each([
    [
      "root CLAUDE.md",
      "CLAUDE.md",
      "エージェントへの指示（CLAUDE.md、AGENTS.md）を変えた",
    ],
    [
      "nested CLAUDE.md",
      "docs/CLAUDE.md",
      "エージェントへの指示（CLAUDE.md、AGENTS.md）を変えた",
    ],
    [
      "root AGENTS.md",
      "AGENTS.md",
      "エージェントへの指示（CLAUDE.md、AGENTS.md）を変えた",
    ],
    [
      "nested AGENTS.md",
      "packages/web/AGENTS.md",
      "エージェントへの指示（CLAUDE.md、AGENTS.md）を変えた",
    ],
    [
      ".claude",
      ".claude/settings.json",
      "Claude Code の設定（.claude/）を変えた",
    ],
    [
      "nested .claude",
      "app/.claude/skills/x/SKILL.md",
      "Claude Code の設定（.claude/）を変えた",
    ],
    [".mcp.json", ".mcp.json", "MCP の設定（.mcp.json）を変えた"],
    [
      ".afktory",
      ".afktory/config.json",
      "ファクトリーの設定（.afktory/）を変えた",
    ],
    ["bunfig", "bunfig.toml", "テスト、lint、カバレッジ、型検査の設定を変えた"],
    [
      "oxlint",
      ".oxlintrc.json",
      "テスト、lint、カバレッジ、型検査の設定を変えた",
    ],
    [
      "eslint flat config",
      "eslint.config.mjs",
      "テスト、lint、カバレッジ、型検査の設定を変えた",
    ],
    [
      "eslintrc",
      "web/.eslintrc.cjs",
      "テスト、lint、カバレッジ、型検査の設定を変えた",
    ],
    [
      "vitest",
      "vitest.config.ts",
      "テスト、lint、カバレッジ、型検査の設定を変えた",
    ],
    [
      "jest",
      "jest.config.js",
      "テスト、lint、カバレッジ、型検査の設定を変えた",
    ],
    [
      "tsconfig",
      "packages/a/tsconfig.build.json",
      "テスト、lint、カバレッジ、型検査の設定を変えた",
    ],
    ["biome", "biome.json", "テスト、lint、カバレッジ、型検査の設定を変えた"],
    ["knip", "knip.json", "テスト、lint、カバレッジ、型検査の設定を変えた"],
  ])("flags a changed file (%s)", (_case, path, reason) => {
    expect(reviewFlags([modified(path)], [], [], NO_CLOSING)).toEqual([
      { kind: expect.any(String), reason, paths: [path] },
    ]);
  });

  test.each([
    ["test", "src/a.test.ts"],
    ["spec", "src/a.spec.tsx"],
    ["e2e", "e2e/interactions/a.e2e.ts"],
    ["__tests__", "src/__tests__/a.ts"],
  ])("flags a deleted test file (%s)", (_case, path) => {
    expect(reviewFlags([deleted(path)], [], [], NO_CLOSING)).toEqual([
      {
        kind: "test_deleted",
        reason: "テストのファイルを消した",
        paths: [path],
      },
    ]);
  });

  test.each([
    ["root package.json", "package.json"],
    ["nested lockfile", "apps/web/bun.lock"],
    ["tool versions", ".tool-versions"],
  ])("flags a dependency file: %s", (_name, path) => {
    expect(reviewFlags([modified(path)], [], [], NO_CLOSING)).toEqual([
      {
        kind: "dependencies",
        reason: "依存の宣言かロックファイルを変えた",
        paths: [path],
      },
    ]);
  });

  test.each([
    ["vercel.json"],
    ["apps/web/netlify.toml"],
    ["fly.toml"],
    ["render.yaml"],
    ["Procfile"],
    ["Dockerfile"],
    ["services/api/Dockerfile.prod"],
    ["docker-compose.yml"],
    ["docker-compose.override.yaml"],
    ["compose.yml"],
    ["compose.yaml"],
    ["wrangler.toml"],
    ["apps/edge/wrangler.jsonc"],
    ["firebase.json"],
    ["services/api/app.yaml"],
    ["serverless.yml"],
  ])("flags a deploy file: %s", (path) => {
    expect(reviewFlags([modified(path)], [], [], NO_CLOSING)).toEqual([
      {
        kind: "deploy_config",
        reason: "デプロイの設定を変えた",
        paths: [path],
      },
    ]);
  });

  test.each([
    ["db/migrations/0001_init.sql"],
    ["migrations/0002.sql"],
    ["prisma/schema.prisma"],
    ["packages/db/schema.prisma"],
    ["prisma/migrations/20240101_init/migration.sql"],
    ["drizzle/0000_init.sql"],
    ["db/migrate/20240101_create_users.rb"],
    ["alembic/versions/abc_add_column.py"],
  ])("flags a migration or a schema definition: %s", (path) => {
    expect(reviewFlags([modified(path)], [], [], NO_CLOSING)).toEqual([
      {
        kind: "migrations",
        reason: "DB の migration かスキーマの定義を変えた",
        paths: [path],
      },
    ]);
  });

  test.each([
    ["main.tf"],
    ["infra/prod/vars.tfvars"],
    [".terraform.lock.hcl"],
    ["charts/api/Chart.yaml"],
    ["charts/api/values.yaml"],
    ["charts/api/values-prod.yaml"],
    ["deploy/kustomization.yaml"],
    ["k8s/deployment.yaml"],
    ["deploy/kubernetes/service.yaml"],
    ["ops/helm/templates/ingress.yaml"],
  ])("flags an infrastructure definition: %s", (path) => {
    expect(reviewFlags([modified(path)], [], [], NO_CLOSING)).toEqual([
      {
        kind: "infra_config",
        reason: "インフラの定義（Terraform、Helm、Kubernetes など）を変えた",
        paths: [path],
      },
    ]);
  });

  test.each([
    ["my-package.json"],
    ["src/package.json.bak"],
    ["notmigrations/x.sql"],
    ["MyDockerfile"],
    ["xcompose.yml"],
    ["src/migrations.ts"],
    ["src/main.tf.ts"],
    ["docs/k8s-notes.md"],
    ["src/helmet.ts"],
    ["myvalues.yaml"],
    ["src/db/schema.ts"],
    ["my-firebase.json"],
  ])("does not flag a lookalike path: %s", (path) => {
    expect(reviewFlags([modified(path)], [], [], NO_CLOSING)).toEqual([]);
  });

  test("does not flag a test file whose lines were rewritten", () => {
    expect(
      reviewFlags([modified("src/a.test.ts", 2)], [], [], NO_CLOSING),
    ).toEqual([]);
  });

  test("flags a test file that gained a skip marker", () => {
    expect(
      reviewFlags([added("src/a.test.ts")], [], [], NO_CLOSING, {
        skipped: ["src/a.test.ts"],
        unread: [],
      }),
    ).toEqual([
      {
        kind: "test_skipped",
        reason:
          "テストを飛ばす書き方（`.skip`、`.only`、`.todo`、`xit` など）を追加した",
        paths: ["src/a.test.ts"],
      },
    ]);
  });

  test("does not flag a skip marker in a file that is not a test file", () => {
    expect(
      reviewFlags([added("src/app.ts")], [], [], NO_CLOSING, {
        skipped: ["src/app.ts"],
        unread: [],
      }),
    ).toEqual([]);
  });

  test("does not flag a skip marker in a deleted test file", () => {
    expect(
      reviewFlags([deleted("src/a.test.ts")], [], [], NO_CLOSING, {
        skipped: ["src/a.test.ts"],
        unread: [],
      }).map((flag) => flag.kind),
    ).toEqual(["test_deleted"]);
  });

  test("flags a test file that could not be read", () => {
    expect(
      reviewFlags([added("src/a.test.ts")], [], [], NO_CLOSING, {
        skipped: [],
        unread: ["src/a.test.ts"],
      }),
    ).toEqual([
      {
        kind: "test_unread",
        reason: "テストのファイルを読めず、飛ばす書き方を確認していない",
        paths: ["src/a.test.ts"],
      },
    ]);
  });

  test("does not flag an unread path that is not a test file", () => {
    expect(
      reviewFlags([added("src/app.ts")], [], [], NO_CLOSING, {
        skipped: [],
        unread: ["src/app.ts"],
      }),
    ).toEqual([]);
  });

  test("does not flag an unread path of a deleted test file as unread", () => {
    expect(
      reviewFlags([deleted("src/a.test.ts")], [], [], NO_CLOSING, {
        skipped: [],
        unread: ["src/a.test.ts"],
      }).map((flag) => flag.kind),
    ).toEqual(["test_deleted"]);
  });

  test("flags the files that added a hidden character, and those that the diff does not show", () => {
    expect(
      reviewFlags([added("src/a.ts")], [], [], NO_CLOSING, NO_TEST_SCAN, {
        hidden: ["src/a.ts"],
        unread: ["src/b.ts"],
      }),
    ).toEqual([
      {
        kind: "hidden_characters",
        reason: "画面に出ない文字（ゼロ幅の文字、異体字選択子など）を追加した",
        paths: ["src/a.ts"],
      },
      {
        kind: "contents_unread",
        reason:
          "差分で中身を確認できないファイルを変えた（バイナリとして扱われたコードなど）",
        paths: ["src/b.ts"],
      },
    ]);
  });

  test("puts the kinds of the contents right after ci_files", () => {
    expect(
      reviewFlags(
        [],
        [],
        [".github/workflows/ci.yml"],
        { references: ["#1"], unread: [] },
        NO_TEST_SCAN,
        { hidden: ["a.ts"], unread: ["b.ts"] },
      ).map((flag) => flag.kind),
    ).toEqual([
      "ci_files",
      "hidden_characters",
      "contents_unread",
      "closing_reference",
    ]);
  });

  test("puts the test kinds right after test_deleted", () => {
    expect(
      reviewFlags(
        [
          deleted("src/a.test.ts"),
          modified("src/b.test.ts"),
          added("src/c.test.ts"),
          modified("tsconfig.json"),
        ],
        [],
        [],
        NO_CLOSING,
        { skipped: ["src/b.test.ts"], unread: ["src/c.test.ts"] },
      ).map((flag) => flag.kind),
    ).toEqual([
      "test_deleted",
      "test_skipped",
      "test_unread",
      "tooling_config",
    ]);
  });

  test.each<[string, ReviewFlagKind]>([
    ["CLAUDE.md", "agent_instructions"],
    [".claude/settings.json", "claude_settings"],
    [".mcp.json", "mcp_config"],
    [".vscode/tasks.json", "implicit_commands"],
    ["apps/web/.vscode/settings.json", "implicit_commands"],
    ["app.code-workspace", "implicit_commands"],
    [".cursor/hooks.json", "implicit_commands"],
    [".gemini/settings.json", "implicit_commands"],
    [".codex/config.toml", "implicit_commands"],
    [".windsurf/hooks.json", "implicit_commands"],
    [".zed/tasks.json", "implicit_commands"],
    [".devcontainer/devcontainer.json", "implicit_commands"],
    [".devcontainer.json", "implicit_commands"],
    [".husky/pre-commit", "implicit_commands"],
    [".githooks/pre-push", "implicit_commands"],
    ["lefthook.yml", "implicit_commands"],
    [".lefthook.toml", "implicit_commands"],
    ["lefthook.jsonc", "implicit_commands"],
    [".lefthook/pre-commit/check.sh", "implicit_commands"],
    [".lefthook-local/pre-commit/check.sh", "implicit_commands"],
    ["lefthook-local.yml", "implicit_commands"],
    [".pre-commit-config.yaml", "implicit_commands"],
    [".envrc", "implicit_commands"],
    ["Mise.toml", "implicit_commands"],
    [".mise.toml", "implicit_commands"],
    ["mise.local.toml", "implicit_commands"],
    [".mise.local.toml", "implicit_commands"],
    [".mise/config.toml", "implicit_commands"],
    [".config/mise/config.toml", "implicit_commands"],
    [".config/mise/config.local.toml", "implicit_commands"],
    ["mise/conf.d/tools.toml", "implicit_commands"],
    [".npmrc", "implicit_commands"],
    [".yarnrc", "implicit_commands"],
    [".yarnrc.yml", "implicit_commands"],
    [".yarn/releases/yarn-4.cjs", "implicit_commands"],
    [".yarn/plugins/plugin.cjs", "implicit_commands"],
    [".pnpmfile.cjs", "implicit_commands"],
    [".VSCode/Tasks.json", "implicit_commands"],
    [".Claude/settings.json", "claude_settings"],
    [".MCP.json", "mcp_config"],
    [".afktory/config.json", "factory_config"],
    [".afk-factory/config.json", "factory_config"],
    ["tsconfig.json", "tooling_config"],
    ["package.json", "dependencies"],
    ["Dockerfile", "deploy_config"],
    ["db/migrations/0001.sql", "migrations"],
    ["main.tf", "infra_config"],
  ])("gives the stable kind to a changed file (%s)", (path, kind) => {
    expect(
      reviewFlags([modified(path)], [], [], NO_CLOSING).map(
        (flag) => flag.kind,
      ),
    ).toEqual([kind]);
  });

  test.each([
    "src/vscode/tasks.json",
    "docs/lefthook.md",
    "src/mise/index.ts",
    "npmrc.ts",
    ".yarn/cache/left-pad.zip",
    "docs/agents.md",
    "src/dockerfile.ts",
  ])("leaves out a file that no tool runs by itself (%s)", (path) => {
    expect(reviewFlags([modified(path)], [], [], NO_CLOSING)).toEqual([]);
  });

  test("counts mise.toml both as a setting that runs commands and as a dependency", () => {
    expect(
      reviewFlags([modified("mise.toml")], [], [], NO_CLOSING).map(
        (flag) => flag.kind,
      ),
    ).toEqual(["implicit_commands", "dependencies"]);
  });

  test("tells the letter case apart in protectedPaths", () => {
    expect(
      reviewFlags([modified("Infra/main.ts")], ["infra/**"], [], NO_CLOSING),
    ).toEqual([]);
  });

  test("gives the test_deleted kind to a deleted test file", () => {
    expect(
      reviewFlags([deleted("src/a.test.ts")], [], [], NO_CLOSING).map(
        (flag) => flag.kind,
      ),
    ).toEqual(["test_deleted"]);
  });

  test("gives the protected_paths kind to a protected path", () => {
    expect(
      reviewFlags(
        [modified("infra/main.ts")],
        ["infra/**"],
        [],
        NO_CLOSING,
      ).map((flag) => flag.kind),
    ).toEqual(["protected_paths"]);
  });

  test("gives the ci_files, closing_reference and unread_commits kinds, in that order", () => {
    expect(
      reviewFlags([], [], [".github/workflows/ci.yml"], {
        references: ["#1"],
        unread: ["c".repeat(40)],
      }).map((flag) => flag.kind),
    ).toEqual(["ci_files", "closing_reference", "unread_commits"]);
  });

  test("returns the reason that every flag carries for its kind", () => {
    const flags = reviewFlags([modified("CLAUDE.md")], [], [], NO_CLOSING);

    expect(flags.map((flag) => flag.reason)).toEqual(
      flags.map((flag) => reviewFlagReason(flag.kind)),
    );
  });

  test("flags a path in protectedPaths", () => {
    const changes = [modified("infra/prod/main.ts")];

    expect(reviewFlags(changes, ["infra/**"], [], NO_CLOSING)).toEqual([
      {
        kind: "protected_paths",
        reason: "protectedPaths に書いたパスを変えた",
        paths: ["infra/prod/main.ts"],
      },
    ]);
  });

  test("lists every matching path once per reason, in the order of the rules", () => {
    const changes = [
      modified(".mcp.json"),
      modified("CLAUDE.md"),
      { status: "A", path: "docs/CLAUDE.md" } satisfies FileChange,
    ];

    expect(reviewFlags(changes, ["*.json"], [], NO_CLOSING)).toEqual([
      {
        kind: "agent_instructions",
        reason: "エージェントへの指示（CLAUDE.md、AGENTS.md）を変えた",
        paths: ["CLAUDE.md", "docs/CLAUDE.md"],
      },
      {
        kind: "mcp_config",
        reason: "MCP の設定（.mcp.json）を変えた",
        paths: [".mcp.json"],
      },
      {
        kind: "protected_paths",
        reason: "protectedPaths に書いたパスを変えた",
        paths: [".mcp.json"],
      },
    ]);
  });

  test("puts the CI files first", () => {
    expect(
      reviewFlags(
        [{ status: "M", path: "CLAUDE.md" }],
        [],
        [".github/workflows/ci.yml"],
        NO_CLOSING,
      ).map((flag) => flag.reason),
    ).toEqual([
      "CI のファイル（ワークフロー、action、シンボリックリンク）を変えた",
      "エージェントへの指示（CLAUDE.md、AGENTS.md）を変えた",
    ]);
  });

  test("flags the references that the commit messages close, after the CI files", () => {
    expect(
      reviewFlags(
        [{ status: "M", path: "CLAUDE.md" }],
        [],
        [".github/workflows/ci.yml"],
        { references: ["#12", "acme/api#3"], unread: [] },
      ),
    ).toEqual([
      {
        kind: "ci_files",
        reason:
          "CI のファイル（ワークフロー、action、シンボリックリンク）を変えた",
        paths: [".github/workflows/ci.yml"],
      },
      {
        kind: "closing_reference",
        reason:
          "コミットのメッセージに閉じる語があり、マージすると Issue か PR が閉じる",
        paths: ["#12", "acme/api#3"],
      },
      {
        kind: "agent_instructions",
        reason: "エージェントへの指示（CLAUDE.md、AGENTS.md）を変えた",
        paths: ["CLAUDE.md"],
      },
    ]);
  });

  test("flags the references even when no file needs a review", () => {
    expect(
      reviewFlags([modified("src/app.ts")], [], [], {
        references: ["#12"],
        unread: [],
      }),
    ).toEqual([
      {
        kind: "closing_reference",
        reason:
          "コミットのメッセージに閉じる語があり、マージすると Issue か PR が閉じる",
        paths: ["#12"],
      },
    ]);
  });

  test("flags the commits whose messages were too long to read", () => {
    expect(
      reviewFlags([modified("src/app.ts")], [], [], {
        references: [],
        unread: ["b".repeat(40)],
      }),
    ).toEqual([
      {
        kind: "unread_commits",
        reason: "コミットのメッセージが長く、閉じる語をすべては読めていない",
        paths: ["bbbbbbb"],
      },
    ]);
  });
});

describe("changedTestFiles", () => {
  test("returns the test files that lost a line, in the order of the changes", () => {
    expect(
      changedTestFiles([
        modified("src/b.test.ts", 1),
        modified("src/app.ts", 1),
        modified("src/__tests__/a.ts", 3),
      ]),
    ).toEqual(["src/b.test.ts", "src/__tests__/a.ts"]);
  });

  test("leaves out the test files that only gained lines", () => {
    expect(changedTestFiles([modified("src/a.test.ts", 0)])).toEqual([]);
  });

  test("keeps the test files whose deleted lines are not known", () => {
    expect(changedTestFiles([modified("src/a.test.ts")])).toEqual([
      "src/a.test.ts",
    ]);
  });

  test("leaves out the added and the deleted test files", () => {
    expect(
      changedTestFiles([added("src/a.test.ts"), deleted("src/b.test.ts")]),
    ).toEqual([]);
  });
});

describe("touchedFlagKinds", () => {
  test("names the kinds that the place of a file decides", () => {
    expect([...touchedFlagKinds(["drizzle/0001_add.sql"])]).toContain(
      "migrations",
    );
  });

  test("leaves out the kinds that need more than the path", () => {
    expect([...touchedFlagKinds(["src/a.test.ts"])]).toEqual([]);
  });

  test("names nothing for a file in no special place", () => {
    expect([...touchedFlagKinds(["src/app.ts"])]).toEqual([]);
  });
});

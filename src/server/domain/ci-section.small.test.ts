import { describe, expect, test } from "bun:test";

import type { CiFinding } from "@/server/domain/ci-exposure";
import { ciSection } from "@/server/domain/ci-section";

const POLICY_NOTICE = [
  "既定の `workflowChanges`（`hold`）はエージェントが人の承認なしにワークフローを変えることを防ぎます。既にあるワークフローがエージェントの push したコードを CI の secrets や権限とともに動かすことは防ぎません。",
  "この方針は設定のファイルの `workflowChanges` で変えられます。",
].join("\n\n");

const FOUND_INTRO =
  "エージェントが push したコードは CI で次のものに触れる可能性があります。secrets はこの PR が公開でも名前が漏れないよう、名前を書かず件数だけを書きます。";

const UNREADABLE_INTRO =
  "次の設定は読めなかったため、エージェントが触れるものがほかにもあるかもしれません。";

const UNREADABLE_ONLY_INTRO =
  "次の設定は読めなかったため、エージェントが push したコードが CI で触れるものは分かっていません。";

function lines(section: string): string[] {
  return section.split("\n");
}

describe("ciSection", () => {
  test("starts with the CI heading", () => {
    expect(ciSection([]).startsWith("#### CI\n\n")).toBe(true);
  });

  test("says that nothing was found when there are no findings", () => {
    expect(ciSection([])).toBe(
      [
        "#### CI",
        "エージェントが push したコードが CI で触れる secrets や権限は見つかりませんでした。",
        POLICY_NOTICE,
      ].join("\n\n"),
    );
  });

  test("says that the settings could not be read when the read failed", () => {
    expect(ciSection(null)).toBe(
      [
        "#### CI",
        "CI の設定を GitHub から読めなかったため、エージェントが push したコードが CI で触れるものは分かっていません。",
        POLICY_NOTICE,
      ].join("\n\n"),
    );
  });

  test("counts the repository secrets", () => {
    const section = ciSection([
      { kind: "repository_secret", name: "NPM_TOKEN" },
      { kind: "repository_secret", name: "DEPLOY_KEY" },
      { kind: "repository_secret", name: "SENTRY_DSN" },
    ]);

    expect(lines(section)).toContain("- リポジトリの secrets: 3件");
  });

  test("counts the organization secrets", () => {
    const section = ciSection([
      { kind: "organization_secret", name: "ORG_TOKEN" },
    ]);

    expect(lines(section)).toContain("- 組織の secrets: 1件");
  });

  test("counts the environment secrets and the environments", () => {
    const section = ciSection([
      { kind: "environment_secret", environment: "preview", name: "API_KEY" },
      { kind: "environment_secret", environment: "preview", name: "DB_URL" },
      { kind: "environment_secret", environment: "staging", name: "API_KEY" },
      { kind: "environment_secret", environment: "prod", name: "API_KEY" },
    ]);

    expect(lines(section)).toContain(
      "- Environment の secrets: 4件（3個の Environment）",
    );
  });

  test("says that the token can write", () => {
    expect(lines(ciSection([{ kind: "token_write" }]))).toContain(
      "- `GITHUB_TOKEN` の既定の権限が書き込みです",
    );
  });

  test("says that the workflows can approve reviews", () => {
    expect(lines(ciSection([{ kind: "can_approve_reviews" }]))).toContain(
      "- ワークフローが PR の承認をできます",
    );
  });

  test("keeps a path in its code span when an image address is taken out of it", () => {
    const section = ciSection([
      {
        kind: "base_context_workflow",
        path: ".github/workflows/github.com/user-attachments/assets/a`x.yml",
        trigger: "status",
      },
    ]);

    expect(section).toContain("``.github/workflows/`x.yml``: `status`");
  });

  test("writes the path and the triggers of a base-context workflow in code spans", () => {
    const section = ciSection([
      {
        kind: "base_context_workflow",
        path: ".github/workflows/preview.yml",
        trigger: "pull_request_target",
      },
      {
        kind: "base_context_workflow",
        path: ".github/workflows/preview.yml",
        trigger: "workflow_run",
      },
      {
        kind: "base_context_workflow",
        path: ".github/workflows/label.yml",
        trigger: "issue_comment",
      },
    ]);

    expect(
      lines(section).filter((line) => line.includes("ワークフロー `")),
    ).toEqual([
      "- 既定のブランチの立場（secrets と権限を持つ）で動くワークフロー `.github/workflows/preview.yml`: `pull_request_target`, `workflow_run`",
      "- 既定のブランチの立場（secrets と権限を持つ）で動くワークフロー `.github/workflows/label.yml`: `issue_comment`",
    ]);
  });

  test("writes the path and the permissions of a write-permission workflow in code spans", () => {
    const section = ciSection([
      {
        kind: "workflow_write_permissions",
        path: ".github/workflows/ci.yml",
        permissions: ["contents", "id-token"],
      },
    ]);

    expect(lines(section)).toContain(
      "- 書き込みの権限で動くワークフロー `.github/workflows/ci.yml`: `contents`, `id-token`",
    );
  });

  test("does not say that nothing was found when a workflow has write permissions", () => {
    const section = ciSection([
      {
        kind: "workflow_write_permissions",
        path: ".github/workflows/ci.yml",
        permissions: ["contents"],
      },
    ]);

    expect(section).not.toContain("見つかりませんでした");
  });

  test("puts the write-permission lines after the base-context lines", () => {
    const section = ciSection([
      {
        kind: "workflow_write_permissions",
        path: ".github/workflows/ci.yml",
        permissions: ["contents"],
      },
      {
        kind: "base_context_workflow",
        path: ".github/workflows/ci.yml",
        trigger: "status",
      },
    ]);

    expect(
      lines(section).filter((line) => line.includes("ワークフロー `")),
    ).toEqual([
      "- 既定のブランチの立場（secrets と権限を持つ）で動くワークフロー `.github/workflows/ci.yml`: `status`",
      "- 書き込みの権限で動くワークフロー `.github/workflows/ci.yml`: `contents`",
    ]);
  });

  test("keeps a permission name that has a backtick inside a code span", () => {
    const section = ciSection([
      {
        kind: "workflow_write_permissions",
        path: ".github/workflows/ci.yml",
        permissions: ["a`b"],
      },
    ]);

    expect(section).toContain("``a`b``");
  });

  test("keeps a path that has a backtick inside a code span", () => {
    const section = ciSection([
      {
        kind: "base_context_workflow",
        path: ".github/workflows/a`b.yml",
        trigger: "status",
      },
    ]);

    expect(section).toContain("``.github/workflows/a`b.yml``");
  });

  test("puts the introduction and the lines of the findings before the policy notice", () => {
    expect(ciSection([{ kind: "token_write" }])).toBe(
      [
        "#### CI",
        FOUND_INTRO,
        "- `GITHUB_TOKEN` の既定の権限が書き込みです",
        POLICY_NOTICE,
      ].join("\n\n"),
    );
  });

  test("lists the findings in the order of the kinds", () => {
    const section = ciSection([
      { kind: "token_write" },
      { kind: "repository_secret", name: "NPM_TOKEN" },
      { kind: "can_approve_reviews" },
      { kind: "organization_secret", name: "ORG_TOKEN" },
    ]);

    expect(lines(section).filter((line) => line.startsWith("- "))).toEqual([
      "- リポジトリの secrets: 1件",
      "- 組織の secrets: 1件",
      "- `GITHUB_TOKEN` の既定の権限が書き込みです",
      "- ワークフローが PR の承認をできます",
    ]);
  });

  test.each<[string, CiFinding, string]>([
    [
      "Actions",
      { kind: "unreadable", source: "actions_permissions", environment: null },
      "Actions が有効かどうか",
    ],
    [
      "repository secrets",
      { kind: "unreadable", source: "secrets", environment: null },
      "リポジトリの secrets",
    ],
    [
      "organization secrets",
      { kind: "unreadable", source: "organization_secrets", environment: null },
      "組織の secrets",
    ],
    [
      "environments",
      { kind: "unreadable", source: "environments", environment: null },
      "Environment の一覧",
    ],
    [
      "workflow permissions",
      { kind: "unreadable", source: "workflow_permissions", environment: null },
      "ワークフローの権限（`GITHUB_TOKEN` と PR の承認）",
    ],
    [
      "branch protection rules",
      {
        kind: "unreadable",
        source: "branch_protection_rules",
        environment: null,
      },
      "ブランチの保護のルール",
    ],
    [
      "branch rulesets",
      { kind: "unreadable", source: "branch_rulesets", environment: null },
      "ブランチの ruleset",
    ],
    [
      "environment branch policies",
      {
        kind: "unreadable",
        source: "environment_branch_policies",
        environment: "preview",
      },
      "Environment の使えるブランチの絞り方",
    ],
    [
      "environment secrets",
      {
        kind: "unreadable",
        source: "environment_secrets",
        environment: "preview",
      },
      "Environment の secrets",
    ],
    [
      "workflow files",
      {
        kind: "unreadable",
        source: "workflow_files",
        environment: null,
        path: ".github/workflows/ci.yml",
      },
      "ワークフローのファイル `.github/workflows/ci.yml`",
    ],
  ])("names the unreadable settings (%s)", (_case, finding, label) => {
    expect(ciSection([finding])).toBe(
      ["#### CI", UNREADABLE_ONLY_INTRO, `- ${label}`, POLICY_NOTICE].join(
        "\n\n",
      ),
    );
  });

  test("names an unreadable setting once", () => {
    const section = ciSection([
      {
        kind: "unreadable",
        source: "environment_secrets",
        environment: "preview",
      },
      {
        kind: "unreadable",
        source: "environment_secrets",
        environment: "staging",
      },
    ]);

    expect(
      lines(section).filter((line) => line === "- Environment の secrets"),
    ).toHaveLength(1);
  });

  test("writes the unreadable settings after the findings", () => {
    expect(
      ciSection([
        { kind: "repository_secret", name: "NPM_TOKEN" },
        { kind: "unreadable", source: "branch_rulesets", environment: null },
      ]),
    ).toBe(
      [
        "#### CI",
        FOUND_INTRO,
        "- リポジトリの secrets: 1件",
        UNREADABLE_INTRO,
        "- ブランチの ruleset",
        POLICY_NOTICE,
      ].join("\n\n"),
    );
  });

  test("never writes the name of a secret or an environment", () => {
    const section = ciSection([
      { kind: "repository_secret", name: "REPO_SECRET_NAME" },
      { kind: "organization_secret", name: "ORG_SECRET_NAME" },
      {
        kind: "environment_secret",
        environment: "ENVIRONMENT_NAME",
        name: "ENV_SECRET_NAME",
      },
      {
        kind: "unreadable",
        source: "environment_secrets",
        environment: "UNREADABLE_ENVIRONMENT_NAME",
      },
      {
        kind: "unreadable",
        source: "environment_branch_policies",
        environment: "UNREADABLE_ENVIRONMENT_NAME",
      },
    ]);

    expect(section).not.toMatch(/SECRET_NAME|ENVIRONMENT_NAME/);
  });
});

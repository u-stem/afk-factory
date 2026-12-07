import { describe, expect, test } from "bun:test";

import type {
  CiFinding,
  RecheckFailure,
} from "@/client/features/products/api/products-api";
import {
  CI_ACCEPT_TITLE,
  CI_CHOICES,
  CI_DECIDED_LEAD,
  CI_EXPOSURE_GUIDANCE,
  CI_HELD_TEXT,
  ciAcceptedAtText,
  ciAcceptLabel,
  ciChangeChoiceLabel,
  ciChoiceNotes,
  type CiFindingItem,
  ciFindingItems,
  ciRecheckLabel,
  recheckFailureMessage,
} from "@/client/features/products/lib/ci-exposure-text";
import type { TextPart } from "@/client/lib/text-parts";

// 片をつなぎ、名前の片をバッククォートで囲んだ文にする。どの片が名前かも確かめるため。
function text(parts: readonly TextPart[]): string {
  return parts
    .map((part) => (part.code ? `\`${part.text}\`` : part.text))
    .join("");
}

// 項目を、見出しの文と子の文にする。
function itemText(item: CiFindingItem): {
  readonly parts: string;
  readonly children: readonly string[];
} {
  return { parts: text(item.parts), children: item.children.map(text) };
}

describe("ciFindingItems single finding", () => {
  test.each<[string, CiFinding, string]>([
    [
      "repository secret",
      { kind: "repository_secret", name: "NPM_TOKEN" },
      "リポジトリの secret: `NPM_TOKEN`",
    ],
    [
      "organization secret",
      { kind: "organization_secret", name: "NPM_TOKEN" },
      "組織の secret: `NPM_TOKEN`",
    ],
    [
      "environment secret",
      { kind: "environment_secret", environment: "preview", name: "API_KEY" },
      "Environment `preview` の secret: `API_KEY`（エージェントのブランチからも使える）",
    ],
    [
      "write token",
      { kind: "token_write" },
      "`GITHUB_TOKEN` の既定の権限が write",
    ],
    [
      "approving reviews",
      { kind: "can_approve_reviews" },
      "ワークフローに PR の承認を許している",
    ],
    [
      "Actions",
      { kind: "unreadable", source: "actions_permissions", environment: null },
      "Actions が有効かを読めませんでした",
    ],
    [
      "secrets",
      { kind: "unreadable", source: "secrets", environment: null },
      "Actions の secrets を読めませんでした",
    ],
    [
      "organization secrets",
      { kind: "unreadable", source: "organization_secrets", environment: null },
      "組織の secrets を読めませんでした",
    ],
    [
      "environments",
      { kind: "unreadable", source: "environments", environment: null },
      "Environment の一覧を読めませんでした",
    ],
    [
      "branch names",
      {
        kind: "unreadable",
        source: "environment_branch_policies",
        environment: "preview",
      },
      "Environment `preview` の使えるブランチを読めませんでした",
    ],
    [
      "environment secrets",
      {
        kind: "unreadable",
        source: "environment_secrets",
        environment: "preview",
      },
      "Environment `preview` の secrets を読めませんでした",
    ],
    [
      "workflow permissions",
      { kind: "unreadable", source: "workflow_permissions", environment: null },
      "`GITHUB_TOKEN` の既定の権限を読めませんでした",
    ],
    [
      "branch protection rules",
      {
        kind: "unreadable",
        source: "branch_protection_rules",
        environment: null,
      },
      "ブランチの保護のルールを読めませんでした",
    ],
    [
      "branch rulesets",
      { kind: "unreadable", source: "branch_rulesets", environment: null },
      "ブランチの ruleset を読めませんでした",
    ],
    [
      "base-context workflow",
      {
        kind: "base_context_workflow",
        path: ".github/workflows/a.yml",
        trigger: "pull_request_target",
      },
      "既定のブランチの立場で動くワークフロー: `.github/workflows/a.yml`（`pull_request_target`）",
    ],
    [
      "unreadable workflow file",
      {
        kind: "unreadable",
        source: "workflow_files",
        environment: null,
        path: ".github/workflows/a.yml",
      },
      "ワークフローのファイル `.github/workflows/a.yml` を読めませんでした",
    ],
    [
      "unreadable workflow folder",
      {
        kind: "unreadable",
        source: "workflow_files",
        environment: null,
        path: ".github/workflows",
      },
      "ワークフローのフォルダ `.github/workflows` を読めませんでした",
    ],
  ])("describes a finding (%s)", (_case, finding, expected) => {
    expect(ciFindingItems([finding]).map(itemText)).toEqual([
      { parts: expected, children: [] },
    ]);
  });
});

describe("ciAcceptedAtText", () => {
  // 時刻は、実行する場所の時間帯で組み立てる。書き出す文字も同じ時間帯のものなので、どの時間帯でも同じ結果になる。
  const acceptedAt = new Date(2026, 11, 5, 9, 5).toISOString();

  test("tells when it was accepted, without the year in this year", () => {
    expect(ciAcceptedAtText(acceptedAt, new Date(2026, 11, 6))).toBe(
      "12月5日 9:05 に受け入れました",
    );
  });

  test("adds the year when it was accepted in another year", () => {
    expect(ciAcceptedAtText(acceptedAt, new Date(2027, 0, 6))).toBe(
      "2026年12月5日 9:05 に受け入れました",
    );
  });
});

describe("recheckFailureMessage", () => {
  test.each<
    [string, Exclude<RecheckFailure, { readonly reason: "not_found" }>, string]
  >([
    [
      "rate limit",
      { ok: false, reason: "gh", code: "gh_rate_limited" },
      "GitHub への問い合わせの回数が上限に達しました。",
    ],
    [
      "no gh login",
      { ok: false, reason: "gh", code: "gh_unauthenticated" },
      "gh でログインできていません。gh auth login でログインしてから、もう一度お試しください。",
    ],
    [
      "network",
      { ok: false, reason: "network" },
      "サーバーに接続できませんでした。もう一度お試しください。",
    ],
  ])("describes why it could not check (%s)", (_case, failure, expected) => {
    expect(recheckFailureMessage(failure)).toBe(expected);
  });
});

describe("CI_EXPOSURE_GUIDANCE", () => {
  test("ends the sentence so the link after it does not run on", () => {
    expect(text(CI_EXPOSURE_GUIDANCE)).toBe(
      "secrets を既定のブランチに限った Environment に移し、`GITHUB_TOKEN` を read にしてください。",
    );
  });
});

describe("ciRecheckLabel", () => {
  test("names the repository and keeps the visible text", () => {
    expect(ciRecheckLabel("acme/blog-api")).toBe(
      "acme/blog-api の CI を確かめ直す",
    );
  });
});

describe("ciAcceptLabel", () => {
  test("names the repository and keeps the visible text", () => {
    expect(ciAcceptLabel("acme/blog-api")).toBe(
      "acme/blog-api の CI を分かったうえで進める",
    );
  });
});

describe("CI_CHOICES", () => {
  test("puts holding the CI files first", () => {
    expect(CI_CHOICES).toEqual(["hold_ci_files", "accept"]);
  });
});

describe("CI_HELD_TEXT", () => {
  test("names the choice that holds only the workflow changes", () => {
    expect(CI_HELD_TEXT).toBe("ワークフローの変更だけ止めています");
  });
});

describe("CI_DECIDED_LEAD", () => {
  test("says what the opened list is", () => {
    expect(CI_DECIDED_LEAD).toBe("分かったうえで進めている、CI の危険");
  });
});

describe("CI_ACCEPT_TITLE", () => {
  test("asks to go on knowing the risk", () => {
    expect(CI_ACCEPT_TITLE).toBe("CI の危険を分かったうえで進めますか？");
  });
});

describe("ciFindingItems tight parens", () => {
  test("marks only the parens that touch the trigger name", () => {
    const parts = ciFindingItems([
      {
        kind: "base_context_workflow",
        path: ".github/workflows/a.yml",
        trigger: "pull_request_target",
      },
    ]).flatMap((item) => item.parts);

    expect(parts.filter((part) => part.tight).map((part) => part.text)).toEqual(
      ["（", "）"],
    );
  });
});

describe("ciFindingItems nesting", () => {
  const WORKFLOW: CiFinding = {
    kind: "base_context_workflow",
    path: ".github/workflows/a.yml",
    trigger: "pull_request_target",
  };

  test.each<[string, readonly CiFinding[], ReturnType<typeof itemText>[]]>([
    [
      "repository secrets",
      [
        { kind: "repository_secret", name: "CLAUDE_CODE_OAUTH_TOKEN" },
        { kind: "repository_secret", name: "PROJECT_PAT" },
        { kind: "repository_secret", name: "REBASE_PAT" },
      ],
      [
        {
          parts: "リポジトリの secrets",
          children: [
            "`CLAUDE_CODE_OAUTH_TOKEN`",
            "`PROJECT_PAT`",
            "`REBASE_PAT`",
          ],
        },
      ],
    ],
    [
      "organization secrets",
      [
        { kind: "organization_secret", name: "NPM_TOKEN" },
        { kind: "organization_secret", name: "SENTRY_DSN" },
      ],
      [{ parts: "組織の secrets", children: ["`NPM_TOKEN`", "`SENTRY_DSN`"] }],
    ],
    [
      "secrets of different environments",
      [
        { kind: "environment_secret", environment: "preview", name: "A" },
        { kind: "environment_secret", environment: "staging", name: "B" },
        { kind: "environment_secret", environment: "preview", name: "C" },
      ],
      [
        {
          parts:
            "Environment `preview` の secrets（エージェントのブランチからも使える）",
          children: ["`A`", "`C`"],
        },
        {
          parts:
            "Environment `staging` の secret: `B`（エージェントのブランチからも使える）",
          children: [],
        },
      ],
    ],
    [
      "repository and organization secrets of the same name",
      [
        { kind: "repository_secret", name: "NPM_TOKEN" },
        { kind: "organization_secret", name: "NPM_TOKEN" },
      ],
      [
        { parts: "リポジトリの secret: `NPM_TOKEN`", children: [] },
        { parts: "組織の secret: `NPM_TOKEN`", children: [] },
      ],
    ],
    [
      "workflows",
      [
        WORKFLOW,
        { ...WORKFLOW, trigger: "workflow_run" },
        { ...WORKFLOW, path: ".github/workflows/b.yml" },
      ],
      [
        {
          parts: "既定のブランチの立場で動くワークフロー",
          children: [
            "`.github/workflows/a.yml`（`pull_request_target`）",
            "`.github/workflows/a.yml`（`workflow_run`）",
            "`.github/workflows/b.yml`（`pull_request_target`）",
          ],
        },
      ],
    ],
    [
      "order of first appearance",
      [
        { kind: "token_write" },
        { kind: "repository_secret", name: "A" },
        WORKFLOW,
        { kind: "repository_secret", name: "B" },
        { kind: "can_approve_reviews" },
      ],
      [
        { parts: "`GITHUB_TOKEN` の既定の権限が write", children: [] },
        { parts: "リポジトリの secrets", children: ["`A`", "`B`"] },
        {
          parts:
            "既定のブランチの立場で動くワークフロー: `.github/workflows/a.yml`（`pull_request_target`）",
          children: [],
        },
        { parts: "ワークフローに PR の承認を許している", children: [] },
      ],
    ],
    [
      "unreadable findings",
      [
        { kind: "unreadable", source: "secrets", environment: null },
        { kind: "unreadable", source: "environments", environment: null },
      ],
      [
        { parts: "Actions の secrets を読めませんでした", children: [] },
        { parts: "Environment の一覧を読めませんでした", children: [] },
      ],
    ],
  ])(
    "nests same-scope findings under one heading (%s)",
    (_case, findings, expected) => {
      expect(ciFindingItems(findings).map(itemText)).toEqual(expected);
    },
  );
});

describe("ciChoiceNotes", () => {
  const SECRET: CiFinding = { kind: "repository_secret", name: "NPM_TOKEN" };
  const PREVIEW: CiFinding = {
    kind: "base_context_workflow",
    path: ".github/workflows/preview.yml",
    trigger: "pull_request_target",
  };

  test.each<
    [string, "hold_ci_files" | "accept", readonly CiFinding[], string, string]
  >([
    [
      "hold",
      "hold_ci_files",
      [SECRET],
      "防げること: ワークフローや action を書き換えて、secrets や権限を新しく使うこと",
      "防げないこと: 今あるワークフローの中で、エージェントのコードが secrets に届くこと",
    ],
    [
      "hold with base-context workflows",
      "hold_ci_files",
      [
        SECRET,
        PREVIEW,
        { ...PREVIEW, trigger: "workflow_run" },
        { ...PREVIEW, path: ".github/workflows/b.yml" },
      ],
      "防げること: ワークフローや action を書き換えて、secrets や権限を新しく使うこと",
      "防げないこと: 今あるワークフローの中で、エージェントのコードが secrets に届くこと。既定のブランチの立場で動く `.github/workflows/preview.yml`、`.github/workflows/b.yml` が、PR のコードを動かすこと",
    ],
    [
      "accept",
      "accept",
      [SECRET, PREVIEW],
      "防げること: なし。CI のファイルの変更は、PR の記録に印を付けるだけです",
      "防げないこと: ワークフローを書き換えて、secrets や権限を新しく使うこと",
    ],
  ])(
    "tells what the choice prevents and misses (%s)",
    (_case, choice, findings, prevents, misses) => {
      const notes = ciChoiceNotes(choice, findings);

      expect([text(notes.prevents), text(notes.misses)]).toEqual([
        prevents,
        misses,
      ]);
    },
  );
});

describe("ciChangeChoiceLabel", () => {
  test("names the repository and keeps the visible text", () => {
    expect(ciChangeChoiceLabel("acme/web")).toBe(
      "acme/web の CI の進め方を変える",
    );
  });
});

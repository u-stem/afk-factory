import { describe, expect, test } from "bun:test";

import type {
  CiFinding,
  CiRecheckFailure,
} from "@/client/features/products/api/products-api";
import {
  CI_ACCEPT_TITLE,
  CI_CHOICES,
  CI_EXPOSURE_GUIDANCE,
  ciAcceptedAtText,
  ciAcceptLabel,
  ciChangeChoiceLabel,
  ciChoiceNotes,
  ciFindingParts,
  ciRecheckFailureMessage,
  ciRecheckLabel,
  type TextPart,
} from "@/client/features/products/lib/ci-exposure-text";

// 片をつなぎ、名前の片をバッククォートで囲んだ文にする。どの片が名前かも確かめるため。
function text(parts: readonly TextPart[]): string {
  return parts
    .map((part) => (part.code ? `\`${part.text}\`` : part.text))
    .join("");
}

describe("ciFindingParts", () => {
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
    expect(text(ciFindingParts(finding))).toBe(expected);
  });
});

describe("ciAcceptedAtText", () => {
  test("tells when it was accepted", () => {
    // 時刻は、実行する場所の時間帯で組み立てる。書き出す文字も同じ時間帯のものなので、どの時間帯でも同じ結果になる。
    const acceptedAt = new Date(2026, 11, 5, 9, 5).toISOString();

    expect(ciAcceptedAtText(acceptedAt)).toBe(
      "2026年12月5日 9:05 に受け入れました",
    );
  });
});

describe("ciRecheckFailureMessage", () => {
  test.each<
    [
      string,
      Exclude<CiRecheckFailure, { readonly reason: "not_found" }>,
      string,
    ]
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
    expect(ciRecheckFailureMessage(failure)).toBe(expected);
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

describe("CI_ACCEPT_TITLE", () => {
  test("asks to go on knowing the risk", () => {
    expect(CI_ACCEPT_TITLE).toBe("CI の危険を分かったうえで進めますか？");
  });
});

describe("ciFindingParts tight parens", () => {
  test("marks only the parens that touch the trigger name", () => {
    const parts = ciFindingParts({
      kind: "base_context_workflow",
      path: ".github/workflows/a.yml",
      trigger: "pull_request_target",
    });

    expect(parts.filter((part) => part.tight).map((part) => part.text)).toEqual(
      ["（", "）"],
    );
  });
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

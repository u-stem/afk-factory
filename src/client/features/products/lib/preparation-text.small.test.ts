import { describe, expect, test } from "bun:test";

import {
  accessGuidance,
  approvalRowLabels,
  commandNoteParts,
  draftFailureGuidance,
  draftFailureText,
  draftUsageText,
  excludedNoteParts,
  excludedSummaryText,
  noticeOutput,
  PREPARATION_STALE_MESSAGE,
  preparationActionLabel,
  preparationApproveLabel,
  preparationFailureMessage,
  preparationLead,
  preparationNoticeText,
  removedChecksParts,
  truncatedPathsText,
} from "@/client/features/products/lib/preparation-text";
import { connectionFailureMessage } from "@/client/lib/form-errors";
import {
  code,
  codeAfterBreak,
  plain,
  quotedLabel,
} from "@/client/lib/text-parts";

describe("preparationLead", () => {
  test("names only the config file without a CLAUDE.md draft", () => {
    expect(preparationLead(false)).toEqual([
      plain("エージェントがリポジトリを読んで作った "),
      code(".afk-factory/config.json"),
      plain(
        " の案です。理由と出どころはエージェントの説明で、ファクトリーは確かめていません。",
      ),
    ]);
  });

  test("names both files with a CLAUDE.md draft", () => {
    expect(preparationLead(true)).toEqual([
      plain("エージェントがリポジトリを読んで作った "),
      code(".afk-factory/config.json"),
      plain(" と "),
      code("CLAUDE.md"),
      plain(
        " の案です。理由と出どころはエージェントの説明で、ファクトリーは確かめていません。",
      ),
    ]);
  });
});

describe("commandNoteParts", () => {
  test("marks a command the person edited instead of giving a reason", () => {
    expect(
      commandNoteParts({ source: null, reason: null, edited: true }),
    ).toEqual([plain("直したもの")]);
  });

  test("says nothing without a reason", () => {
    expect(
      commandNoteParts({ source: null, reason: null, edited: false }),
    ).toEqual([]);
  });

  test("names the file and key, then the reason", () => {
    expect(
      commandNoteParts({
        source: { path: "package.json", key: "scripts.test" },
        reason: "テストを流すため",
        edited: false,
      }),
    ).toEqual([
      code("package.json"),
      plain(" の "),
      codeAfterBreak("scripts.test"),
      plain(" から"),
      plain("\u00a0· "),
      plain("テストを流すため"),
    ]);
  });

  test("names only the file when no key is given", () => {
    expect(
      commandNoteParts({
        source: { path: "bun.lock", key: null },
        reason: "依存",
        edited: false,
      }),
    ).toEqual([
      code("bun.lock"),
      plain(" から"),
      plain("\u00a0· "),
      plain("依存"),
    ]);
  });

  test("shows only the reason without a source", () => {
    expect(
      commandNoteParts({ source: null, reason: "依存", edited: false }),
    ).toEqual([plain("依存")]);
  });
});

describe("excludedNoteParts", () => {
  test("shows the agent's reason", () => {
    expect(
      excludedNoteParts({
        by: "agent",
        run: "x",
        reason: "secrets が要るため",
      }),
    ).toEqual([plain("secrets が要るため")]);
  });

  test.each([
    [
      "shell_symbols",
      "シェルの記号を含むので、ファクトリーが外しました。必要なら手で足してください。",
    ],
    [
      "no_op",
      "検証はコミット済みのきれいな作業ツリーで流れ、何も確かめないので、ファクトリーが外しました。",
    ],
  ] as const)("explains the factory's exclusion (%s)", (rule, text) => {
    expect(
      excludedNoteParts({ by: "factory", rule, run: "x", reason: "流れ" }),
    ).toEqual([plain(text)]);
  });
});

describe("removedChecksParts", () => {
  test("lists the removed checks in code", () => {
    expect(removedChecksParts(["test", "lint"])).toEqual([
      plain("消えた検証: "),
      code("test"),
      plain("、"),
      code("lint"),
    ]);
  });
});

describe("excludedSummaryText", () => {
  test("counts the excluded commands", () => {
    expect(excludedSummaryText(2)).toBe("入れなかったコマンド（2 件）");
  });
});

describe("draftFailureText", () => {
  test.each([
    ["timed_out", "時間の上限に達しました。"],
    ["budget_exceeded", "金額の上限に達しました。"],
    ["agent_error", "エージェントが失敗しました。"],
    ["extension_mismatch", "エージェントの起動の確かめが合いませんでした。"],
    ["worktree_changed", "読むだけの場所が書き換えられました。"],
    ["worktree_unavailable", "読むだけの場所を作れませんでした。"],
    ["access_not_found", "リポジトリが GitHub で見つかりませんでした。"],
    [
      "access_owner_outside",
      "リポジトリが、あなたか所属する組織の下にありませんでした。",
    ],
    ["access_no_push", "リポジトリに push できませんでした。"],
    ["access_archived", "リポジトリがアーカイブされていました。"],
    [
      "access_renamed",
      "リポジトリの名前が、GitHub で別のリポジトリのものになっていました。",
    ],
    ["access_unchecked", "GitHub でリポジトリを確かめられませんでした。"],
    ["invalid_draft", "案が決まった形に合いませんでした。"],
    ["no_checks", "このリポジトリには、流せる検証が見つかりませんでした。"],
    ["interrupted", "途中で止まることが続きました。"],
    [
      "unexpected_error",
      "思わぬ失敗が起きました。サーバーのログを確かめてください。",
    ],
  ] as const)("explains the failure (%s)", (kind, text) => {
    expect(draftFailureText(kind)).toBe(text);
  });
});

describe("draftFailureGuidance", () => {
  test("tells to remove the repository or add a check when none was found", () => {
    expect(draftFailureGuidance("no_checks")).toEqual([
      plain(
        "このリポジトリをプロダクトから外すか、リポジトリに検証を足してから、",
      ),
      quotedLabel("作り直す"),
      plain("を押してください。"),
    ]);
  });

  test.each([
    ["access_not_found", "not_found"],
    ["access_owner_outside", "owner_outside"],
    ["access_no_push", "no_push"],
    ["access_archived", "archived"],
  ] as const)(
    "tells how to fix the repository and redraft (%s)",
    (kind, denial) => {
      expect(draftFailureGuidance(kind)).toEqual(
        accessGuidance(denial, quotedLabel("作り直す")),
      );
    },
  );

  test("tells to check the name and redraft after a rename", () => {
    expect(draftFailureGuidance("access_renamed")).toEqual([
      plain("リポジトリの名前が、今も同じリポジトリを指すかを確かめてから、"),
      quotedLabel("作り直す"),
      plain("を押してください。"),
    ]);
  });

  test.each([
    "timed_out",
    "budget_exceeded",
    "agent_error",
    "extension_mismatch",
    "worktree_changed",
    "worktree_unavailable",
    "access_unchecked",
    "invalid_draft",
    "interrupted",
    "unexpected_error",
  ] as const)("gives no guidance beside the redraft button (%s)", (kind) => {
    expect(draftFailureGuidance(kind)).toBeNull();
  });
});

describe("draftUsageText", () => {
  test.each([
    [{ activeMs: 240_000, costUsd: 0.31 }, "案作り 4 分\u00a0· $0.31"],
    [{ activeMs: 30_000, costUsd: 1.5 }, "案作り 1 分未満\u00a0· $1.50"],
    [{ activeMs: 3_900_000, costUsd: null }, "案作り 1 時間 5 分"],
    [{ activeMs: 0, costUsd: 0.1 }, "案作り 1 分未満\u00a0· $0.10"],
  ])("writes the time and the cost like a run header (%o)", (usage, text) => {
    expect(draftUsageText(usage)).toBe(text);
  });
});

describe("preparationActionLabel", () => {
  test.each([
    ["draft", "acme/web の設定の案を作る"],
    ["redraft", "acme/web の設定の案を作り直す"],
    ["dismiss", "acme/web の設定の案をやめる"],
    ["cancel", "acme/web の設定の確かめを中止"],
  ] as const)(
    "names the repository for screen readers (%s)",
    (action, label) => {
      expect(preparationActionLabel("acme/web", action)).toBe(label);
    },
  );
});

describe("preparationFailureMessage", () => {
  test.each([
    ["stale", PREPARATION_STALE_MESSAGE],
    ["not_found", "このリポジトリは、もうプロダクトにありません。"],
    [
      "invalid",
      "送った値を、サーバーが受け付けませんでした。もう一度お試しください。",
    ],
    ["network", connectionFailureMessage("network")],
    ["server", connectionFailureMessage("server")],
  ] as const)("explains the failure (%s)", (reason, message) => {
    expect(preparationFailureMessage(reason)).toBe(message);
  });
});

describe("preparationApproveLabel", () => {
  test("names the repository for screen readers", () => {
    expect(preparationApproveLabel("acme/web")).toBe(
      "acme/web の設定の案を確かめて PR にする",
    );
  });
});

// 知らせごとの、何が起きたかの文と、次にすることの案内。
const APPROVE = quotedLabel("確かめて PR にする");
const RETRY = [APPROVE, plain("を押すと、やり直します。")];
const REMOVE_VALUE = [
  plain("見つかった値を外してから、"),
  APPROVE,
  plain("を押してください。"),
];

describe("preparationNoticeText", () => {
  test.each([
    [
      "a setup command",
      {
        kind: "check_failed",
        phase: "setup",
        name: null,
        run: "bun install",
        outputTail: "",
      },
      [
        plain("確かめで、"),
        code("setup"),
        plain(" のコマンドが通りませんでした。"),
      ],
    ],
    [
      "a check",
      {
        kind: "check_failed",
        phase: "checks",
        name: "test",
        run: "bun test",
        outputTail: "",
      },
      [plain("確かめで、検証 "), code("test"), plain(" が通りませんでした。")],
    ],
  ] as const)("names the failed command (%s)", (_, notice, summary) => {
    expect(preparationNoticeText(notice).summary).toEqual(summary);
  });

  test("offers to edit the command or redraft with the output", () => {
    expect(
      preparationNoticeText({
        kind: "check_failed",
        phase: "checks",
        name: "test",
        run: "bun test",
        outputTail: "",
      }).guidance,
    ).toEqual([
      APPROVE,
      plain("でコマンドを直すか、"),
      quotedLabel("作り直す"),
      plain("で、この出力を渡して作り直させてください。"),
    ]);
  });

  test.each(["setup", "checks"] as const)(
    "says what was left in the working tree (%s)",
    (phase) => {
      expect(
        preparationNoticeText({
          kind: "leftover",
          phase,
          paths: ["dist/"],
          truncated: false,
        }).summary,
      ).toEqual([
        plain("確かめで、"),
        code(phase),
        plain(" の後に、作業ツリーに変更が残りました。"),
      ]);
    },
  );

  test("asks to ignore the leftover paths on the default branch", () => {
    expect(
      preparationNoticeText({
        kind: "leftover",
        phase: "setup",
        paths: ["dist/"],
        truncated: false,
      }).guidance,
    ).toEqual([
      plain("残ったパスを、既定のブランチの "),
      code(".gitignore"),
      plain(" に足してから、"),
      APPROVE,
      plain("を押してください。"),
    ]);
  });

  test.each([
    [
      "changed",
      { kind: "changed", paths: ["package.json"], truncated: false },
      [plain("案を作った後に、既定のブランチで次のパスが変わりました。")],
      [
        plain("古い中身から作った案なので、"),
        quotedLabel("作り直す"),
        plain("で作り直してください。"),
      ],
    ],
    [
      "interrupted",
      { kind: "interrupted" },
      [plain("確かめが途中で止まりました。")],
      [APPROVE, plain("を押すと、流し直します。")],
    ],
    [
      "unsynced",
      { kind: "unsynced" },
      [plain("既定のブランチを取り込めませんでした。")],
      RETRY,
    ],
    [
      "unexpected",
      { kind: "unexpected" },
      [plain("確かめで思わぬ失敗が起きました。")],
      [plain("サーバーのログを確かめてください。")],
    ],
  ] as const)(
    "explains why the draft came back (%s)",
    (_, notice, summary, guidance) => {
      expect(preparationNoticeText(notice)).toEqual({ summary, guidance });
    },
  );

  test.each([
    ["commit_failed", "コミットを作れず、PR にできませんでした。", RETRY],
    [
      "access_not_found",
      "リポジトリが GitHub で見つからないので、PR にしませんでした。",
      [
        plain(
          "リポジトリが消えていないか、gh のログインで見えるかを確かめてから、",
        ),
        APPROVE,
        plain("を押してください。"),
      ],
    ],
    [
      "access_owner_outside",
      "リポジトリが、あなたか所属する組織の下にないので、PR にしませんでした。",
      [
        plain(
          "gh のログインを、リポジトリの owner か、owner の組織のメンバーのユーザーにしてから、",
        ),
        APPROVE,
        plain("を押してください。"),
      ],
    ],
    [
      "access_no_push",
      "リポジトリに push できないので、PR にしませんでした。",
      [
        plain(
          "gh のログインのユーザーに、書き込みの権限（Write 以上）を付けてから、",
        ),
        APPROVE,
        plain("を押してください。"),
      ],
    ],
    [
      "access_archived",
      "リポジトリがアーカイブされているので、PR にしませんでした。",
      [plain("アーカイブを解いてから、"), APPROVE, plain("を押してください。")],
    ],
    [
      "access_renamed",
      "この案を作ったときのリポジトリの名前が、GitHub で別のリポジトリのものになっているので、PR にしませんでした。",
      [
        quotedLabel("作り直す"),
        plain("で、今の名前から案を作り直してください。"),
      ],
    ],
    [
      "leak_found",
      "設定のファイルに秘密の値が見つかったので、PR にしませんでした。",
      REMOVE_VALUE,
    ],
    [
      "leak_scan_failed",
      "秘密の値を走査できず、PR にできませんでした。",
      RETRY,
    ],
    [
      "ci_blocked",
      "CI の確かめで止めたので、PR にしませんでした。",
      [
        plain(
          "CI の判断が、このリポジトリを登録しているすべてのプロダクトで済むと、自動でやり直します。",
        ),
      ],
    ],
    ["push_failed", "push できず、PR にできませんでした。", RETRY],
    ["pr_failed", "push しましたが、PR を作れませんでした。", RETRY],
    [
      "text_leak",
      "PR の題か本文に秘密の値が見つかったので、PR にしませんでした。",
      [
        ...REMOVE_VALUE,
        plain("エージェントが書いた文の中の値なら、"),
        quotedLabel("作り直す"),
        plain("で作り直させてください。"),
      ],
    ],
  ] as const)(
    "explains why no pull request was opened (%s)",
    (reason, summary, guidance) => {
      expect(
        preparationNoticeText({ kind: "publish_failed", reason, detail: null }),
      ).toEqual({ summary: [plain(summary)], guidance });
    },
  );
  test.each([
    [
      "gh_unauthenticated",
      "gh でログインできていません",
      [
        code("gh auth login"),
        plain("でログインしてから、"),
        APPROVE,
        plain("を押してください。"),
      ],
    ],
    [
      "gh_token_rejected",
      "GH_TOKEN または GITHUB_TOKEN のトークンを GitHub が受け付けませんでした",
      [plain("トークンを確かめてから、"), APPROVE, plain("を押してください。")],
    ],
    [
      "gh_missing",
      "gh が見つかりません",
      [plain("gh を入れてから、"), APPROVE, plain("を押してください。")],
    ],
    ["gh_network", "GitHub につながりません", RETRY],
    ["gh_timeout", "GitHub に問い合わせられません（時間切れ）", RETRY],
    [
      "gh_rate_limited",
      "GitHub への問い合わせの回数が上限に達しました",
      [plain("しばらく待ってから、"), APPROVE, plain("を押してください。")],
    ],
    ["gh_unexpected", "GitHub の答えを読めませんでした", RETRY],
    ["an unknown value", "GitHub の答えを読めませんでした", RETRY],
    ["no detail", "GitHub の答えを読めませんでした", RETRY],
  ] as const)(
    "explains why the repository could not be checked (%s)",
    (detail, cause, guidance) => {
      expect(
        preparationNoticeText({
          kind: "publish_failed",
          reason: "access_unchecked",
          detail: detail === "no detail" ? null : detail,
        }),
      ).toEqual({
        summary: [
          plain(`${cause}。リポジトリを確かめられず、PR にできませんでした。`),
        ],
        guidance,
      });
    },
  );
});

describe("noticeOutput", () => {
  test("shows the tail of the failed command's output", () => {
    expect(
      noticeOutput({
        kind: "check_failed",
        phase: "checks",
        name: "test",
        run: "bun test",
        outputTail: "1 fail",
      }),
    ).toEqual({ output: "1 fail" });
  });

  test("says the failed command printed nothing", () => {
    expect(
      noticeOutput({
        kind: "check_failed",
        phase: "checks",
        name: "test",
        run: "bun test",
        outputTail: " \n",
      }),
    ).toBe("no_output");
  });

  test("shows the detail of a publish failure", () => {
    expect(
      noticeOutput({
        kind: "publish_failed",
        reason: "push_failed",
        detail: "rejected",
      }),
    ).toEqual({ output: "rejected" });
  });

  test("shows no output for the gh failure of a repository check", () => {
    expect(
      noticeOutput({
        kind: "publish_failed",
        reason: "access_unchecked",
        detail: "gh_network",
      }),
    ).toBeNull();
  });

  test.each([
    { kind: "publish_failed", reason: "ci_blocked", detail: null },
    { kind: "interrupted" },
  ] as const)("shows nothing without an output (%o)", (notice) => {
    expect(noticeOutput(notice)).toBeNull();
  });
});

describe("preparationNoticeText when the CI could not be checked", () => {
  test("tells to press the button again, since nothing will retry by itself", () => {
    expect(
      preparationNoticeText({
        kind: "publish_failed",
        reason: "ci_blocked",
        detail: "could not check the CI: gh_unauthenticated",
      }).guidance,
    ).toEqual([
      plain("CI の表示を確かめてから、"),
      APPROVE,
      plain("を押してください。"),
    ]);
  });
});

describe("truncatedPathsText", () => {
  test("says only the first paths are listed", () => {
    expect(truncatedPathsText(20)).toBe("最初の 20 件だけを並べています。");
  });
});

describe("approvalRowLabels", () => {
  test.each([
    [
      "a setup command",
      "setup",
      "",
      {
        field: "2 番目のコマンド",
        remove: "2 番目のコマンドを消す",
      },
    ],
    [
      "a protected path",
      "protectedPaths",
      "",
      {
        field: "2 番目のパス",
        remove: "2 番目のパスを消す",
      },
    ],
    [
      "a check without a name",
      "checks",
      " ",
      {
        field: "2 番目の検証のコマンド",
        name: "2 番目の検証の名前",
        remove: "2 番目の検証を消す",
      },
    ],
    [
      "a named check",
      "checks",
      "test",
      {
        field: "2 番目の検証 test のコマンド",
        name: "2 番目の検証の名前",
        remove: "2 番目の検証 test を消す",
      },
    ],
  ] as const)("names the fields of %s", (_case, list, name, expected) => {
    expect(approvalRowLabels(list, 1, name)).toEqual(expected);
  });
});

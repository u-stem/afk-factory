import { describe, expect, test } from "bun:test";
import { join } from "node:path";

import { COMMANDS } from "@/cli/commands/index";
import {
  DOC_CHAPTERS,
  findDocPage,
} from "@/client/features/docs/lib/doc-pages";
import { mcpClientEntries } from "@/client/features/settings/lib/mcp-clients";
import { LIST_SECTION_LABELS } from "@/client/features/work-items/lib/list-sections";
import type { FactorySettings } from "@/server/domain/factory-settings";
import type { AttentionEntry } from "@/shared/attention-text";
import {
  ADDABLE_KINDS,
  KIND_LABELS,
  STATUS_LABELS,
} from "@/shared/work-item-labels";

import { inlineCodes } from "./references";

// 画面の「ドキュメント」のページが、今の仕様と食い違っていないかと、足した機能を書き忘れていないかを確かめる。
// 決まりと限界は docs/ui/docs.md の「更新漏れを防ぐ」にある。
//
// 落ちたときは、テストを緩めず、ページを今の仕様に直す。
// 設定、コマンド、MCP のツールを足して落ちたときは、下の `…_PLACES` の表に、書く場所を1行足す。

/** 機能を、どこに書くか。 */
type Place =
  /** 画面に出ているページ。`mention` の文字が、そのページにあることを確かめる。 */
  | { readonly page: string; readonly mention: string }
  /** 細かいので、`docs/reference/` だけに書く。 */
  | "reference";

function written(page: string, mention: string): Place {
  return { page, mention };
}

// 工程ごとの上限は、画面の1つの行なので、ガイドでも1つの行で書く。
const STAGE_LIMITS_PLACE = written("auto-run", "| 工程ごとの上限 ");

// 設定の項目。足すと、型の検査が、ここに足すまで落ちる。
const SETTING_PLACES: Record<keyof FactorySettings, Place> = {
  autoRun: written("overview", "自動進行"),
  keepAwake: written("auto-run", "「スリープの防止」"),
  timeLimitMinutes: written("auto-run", "1回の実行に使える時間と金額"),
  budgetUsd: written("auto-run", "1回の実行に使える時間と金額"),
  requirementsBudgetUsd: STAGE_LIMITS_PLACE,
  requirementsTimeMinutes: STAGE_LIMITS_PLACE,
  designBudgetUsd: STAGE_LIMITS_PLACE,
  designTimeMinutes: STAGE_LIMITS_PLACE,
  refutationBudgetUsd: STAGE_LIMITS_PLACE,
  refutationTimeMinutes: STAGE_LIMITS_PLACE,
  refutationAnswerBudgetUsd: STAGE_LIMITS_PLACE,
  refutationAnswerTimeMinutes: STAGE_LIMITS_PLACE,
  mockupBudgetUsd: STAGE_LIMITS_PLACE,
  mockupTimeMinutes: STAGE_LIMITS_PLACE,
  prePrReviewBudgetUsd: STAGE_LIMITS_PLACE,
  prePrReviewTimeMinutes: STAGE_LIMITS_PLACE,
  prePrReviewTotalBudgetUsd: STAGE_LIMITS_PLACE,
  prePrReviewTotalTimeMinutes: STAGE_LIMITS_PLACE,
  prePrFixBudgetUsd: STAGE_LIMITS_PLACE,
  prePrFixTimeMinutes: STAGE_LIMITS_PLACE,
  claimCheckBudgetUsd: STAGE_LIMITS_PLACE,
  claimCheckTimeMinutes: STAGE_LIMITS_PLACE,
  findingFixLimit: written("pull-requests", "「指摘の自動修正を続ける回数」"),
  rereviewLimit: written("auto-run", "「自動の再レビューを続ける回数」"),
  ciFixLimit: written("auto-run", "「CI の失敗の修正の回数」"),
  automatedRevisionLimit: written(
    "pull-requests",
    "「人の依頼を挟まない修正の回数」",
  ),
  gateRedoLimit: written("auto-run", "| 要件と設計のやり直しの回数 "),
  mockupRedoLimit: written("auto-run", "| モックアップの直しの回数 "),
  mcpOpenItemLimit: written("mcp", "「MCP から追加できる数」"),
  mcpDocumentApproval: written("mcp", "「要件と設計の承認」"),
  mcpResultAnswers: written("mcp", "「結果の確認と回答」"),
  mcpWorkRequests: written("mcp", "「作業の依頼」"),
  mcpGithubWrites: written("mcp", "「GitHub への書き込み」"),
  mcpWorkflowApproval: written("mcp", "「ワークフローの変更の承認」"),
  issueOpenItemLimit: written("issues", "「Issue から追加できる数」"),
  pullRequestOpenItemLimit: written(
    "troubleshooting",
    "「PR から追加できる数」",
  ),
  reportedInvestigationLimit: written("auto-run", "| 確認待ちの調査の上限 "),
  improvementOpenItemLimit: written(
    "auto-run",
    "「終わっていない再発防止の数」",
  ),
  auditOpenItemLimit: written("auto-run", "「終わっていない監査の数」"),
  auditDailySampleLimit: written("auto-run", "「監査の抜き取りの1日の数」"),
  usageThresholdPercent: written("auto-run", "5時間の枠は 80%"),
  weeklyUsageThresholdPercent: written("auto-run", "週の枠は 90%"),
  reviewBacklogLimit: written("auto-run", "| PR の確認待ちの上限 "),
  parallelRuns: written("auto-run", "| 同時に進める数 "),
  parallelWrites: written("auto-run", "| 同じリポジトリで書く数 "),
  parallelDockerRuns: written("auto-run", "| Docker を使う作業の数 "),
  canceledWorkDays: written("data", "「中止した作業を残す期間」"),
  agentModel: written("auto-run", "「基本」を選ぶと"),
  planModel: written("auto-run", "| 要件と設計 "),
  reviewModel: written("auto-run", "| レビュー "),
  textModel: written("auto-run", "| PR の本文と回答 "),
  readinessModel: written("auto-run", "| 進め方の判断 "),
  agentEffort: written("auto-run", "「effort」は"),
  reviewEffort: written("auto-run", "effort の「レビュー」"),
  issueIntake: written("issues", "「Issue からの追加」"),
  issueLabelPrefix: written("issues", "「Issue と PR のラベル」"),
  pullRequestReview: written("pull-requests", "「PR のレビュー」"),
  pullRequestReviewPosting: written("pull-requests", "「レビューの投稿」"),
  reviewDraft: written("pull-requests", "「レビューの投稿方法」"),
  reviewFindingFix: written("pull-requests", "「指摘の自動修正」"),
  prePrReview: written("pull-requests", "「PR 前のレビュー」"),
  commitSignature: written("pull-requests", "「コミットの署名」"),
  mergedAudit: "reference",
  auditItemDestination: "reference",
  autoUpdate: written("upgrading", "「自動で更新する」を有効にすると"),
  autoUpdateIntervalHours: written("upgrading", "「更新の間隔」"),
};

// CLI のコマンド。足すと、下のテストが、ここに足すまで落ちる。
const COMMAND_PLACES: Readonly<Record<string, Place>> = {
  list: written("cli", "afktory list"),
  show: written("cli", "afktory show"),
  wait: written("cli", "afktory wait"),
  open: written("cli", "afktory open"),
  add: written("cli", "afktory add"),
  check: written("cli", "afktory check"),
  hold: written("cli", "afktory hold"),
  release: written("cli", "release"),
  pause: written("cli", "afktory pause"),
  resume: written("cli", "続けるのは `resume`"),
  cancel: written("cli", "afktory cancel"),
  uncancel: written("cli", "uncancel"),
  retry: written("cli", "afktory retry"),
  continue: written("cli", "afktory continue"),
  status: written("cli", "afktory status"),
  auto: written("cli", "afktory auto on"),
  setup: written("cli", "afktory setup"),
  service: written("cli", "afktory service status"),
  completion: written("cli", "afktory completion"),
  version: written("cli", "afktory version"),
  update: written("upgrading", "afktory update --check"),
  intake: written("issues", "afktory intake"),
  "request-changes": written("pull-requests", "afktory request-changes"),
  "resolve-conflict": written("pull-requests", "afktory resolve-conflict"),
  products: "reference",
  edit: "reference",
  move: "reference",
  "withdraw-change-request": "reference",
  "close-and-retry": written("cli", "close-and-retry"),
  "close-and-cancel": written("cli", "close-and-cancel"),
  confirm: "reference",
  "post-review": "reference",
  "request-rereview": "reference",
  "request-audit": "reference",
  "complete-no-change": "reference",
  "mark-issue-seen": "reference",
  "leftover-issues": written("issues", "afktory leftover-issues"),
  "close-issue": written("issues", "afktory close-issue"),
  "keep-issue": written("issues", "afktory keep-issue"),
  delete: "reference",
  restore: "reference",
  metrics: written("cli", "afktory metrics"),
  failures: "reference",
  audits: "reference",
  history: "reference",
};

// 通知する人の出番。値は、「通知」のページの「通知が出るとき」の表の、1列目である。足すと、型の検査が、ここに足すまで落ちる。
const NOTICE_ROWS: Record<AttentionEntry["kind"], string> = {
  start_blocked: "着手が止まった",
  review_backlog: "着手が止まった",
  decision_needed: "答えを待っている",
  input_needed: "答えを待っている",
  repeated_failure: "失敗が続いた",
  change_request_failed: "修正依頼が終わった",
  change_request_answered: "修正依頼が終わった",
  change_request_declined: "修正依頼が終わった",
  comment_intake_paused: "自動の処理が止まった",
  reply_held: "自動の処理が止まった",
  pull_request_conflicting: "PR が衝突した",
  pull_request_ci_failed: "PR の CI が失敗した",
  investigation_reported: "内容の確認を待つ",
  review_reported: "内容の確認を待つ",
  scheduled_check_stopped: "点検が止まった",
  phone_registered: "デバイスを登録した",
  internal_error_surge: "内部エラーが増えた",
  post_merge_problem: "マージした後",
  issue_changed: "元の Issue",
};

// MCP の入口のツール。足すと、下のテストが、ここに足すまで落ちる。
const TOOL_PLACES: Readonly<Record<string, Place>> = {
  add_work_item: written("mcp", "タスクを追加し"),
  update_work_item: written("mcp", "直し、並べ替える"),
  move_work_item: written("mcp", "並べ替える"),
  list_work_items: written("mcp", "一覧と"),
  list_finished_work_items: written("mcp", "一覧と"),
  get_work_item: written("mcp", "進み具合と"),
  get_factory_status: written("mcp", "afktory の状態を教えて"),
  get_metrics: written("mcp", "期間の数字を読む"),
  get_metrics_series: written("mcp", "期間の数字を読む"),
  hold_work_item: written("mcp", "保留、"),
  release_work_item: written("mcp", "保留、"),
  pause_work_item: written("mcp", "一時停止、"),
  resume_work_item: written("mcp", "再開、"),
  cancel_work_item: written("mcp", "中止、"),
  uncancel_work_item: written("mcp", "中止、"),
  retry_work_item: written("mcp", "やり直しをする"),
  read_github_now: written("mcp", "すぐに読ませる"),
  stop_auto_run: written("mcp", "自動進行を止める"),
  delete_work_item: written("mcp", "タスクを消す"),
  restore_work_item: "reference",
  check_work_item: "reference",
  list_products: "reference",
  get_repeated_failures: "reference",
  get_waiting_document: written("mcp", "確認を待つ要件か設計を読ませる"),
  get_design_mockup: written("mcp", "画面のモックアップ"),
  approve_document: written("mcp", "承認か、"),
  redo_document: written("mcp", "やり直しを依頼"),
  redo_mockup: written("mcp", "やり直しを依頼"),
  get_waiting_result: written("mcp", "調査やレビューの結果を読んで"),
  confirm_result: written("mcp", "確認して完了にする"),
  continue_work_item: written("mcp", "補足を渡して続ける"),
  complete_without_change: written("mcp", "変更が不要だと確認して、完了にする"),
  confirm_issue_changes: written("mcp", "元の Issue の変化の知らせ"),
  request_changes: written("mcp", "PR の修正を依頼する"),
  withdraw_change_request: written("mcp", "修正の依頼を取り下げる"),
  resolve_conflict: written("mcp", "PR の衝突の解消を依頼する"),
  request_rereview: written("mcp", "省いた再レビューを依頼する"),
  request_audit: written("mcp", "完了したタスクの監査を依頼する"),
  start_auto_run: written("mcp", "自動進行を始める"),
  close_pull_request: written("mcp", "確認待ちの PR を閉じて"),
  post_review: written("mcp", "投稿していないレビューを、GitHub に投稿する"),
  list_leftover_issues: written("mcp", "残っている Issue"),
  decide_leftover_issue: written("mcp", "残っている Issue を、閉じるか、残す"),
  get_waiting_workflow_changes: written("mcp", "変更を読んで承認する"),
  approve_workflow_changes: written("mcp", "変更を読んで承認する"),
};

const ROOT = join(import.meta.dir, "..", "..");

// `docs/reference/mcp.md` の表の1列目。表が入口のツールと同じことは、`src/entry-parity.medium.test.ts` が確かめる。
const toolNames = [
  ...new Set(
    Array.from(
      (await Bun.file(join(ROOT, "docs/reference/mcp.md")).text()).matchAll(
        /^\| `([a-z_]+)` +\|/gm,
      ),
    ).map((match) => match[1] ?? ""),
  ),
];

const pages = DOC_CHAPTERS.flatMap((chapter) => chapter.pages);

function bodyOf(slug: string): string {
  return findDocPage(slug)?.body ?? "";
}

// 見出しの下の、最初の表の、1列目。
function firstColumn(slug: string, heading: string): string[] {
  const section = bodyOf(slug).split(`## ${heading}\n`)[1] ?? "";
  const lines = section.split("\n");
  const start = lines.findIndex((line) => line.startsWith("|"));
  const rows = lines.slice(start);
  const end = rows.findIndex((line) => !line.startsWith("|"));
  // 先頭の2行は、列の名前と区切りである。
  return rows
    .slice(2, end === -1 ? undefined : end)
    .map((row) => row.split("|")[1]?.trim() ?? "");
}

describe("the tables of the guide pages", () => {
  // 終わった状態は、区切りの表の「最近終了したもの」が説明する。
  test("explain every state of a work item", () => {
    const { done: _done, canceled: _canceled, ...open } = STATUS_LABELS;

    expect(firstColumn("work-items", "状態の意味").toSorted()).toEqual(
      [...new Set(Object.values(open))].toSorted(),
    );
  });

  test("explain every section of the list, in the order of the screen", () => {
    expect(firstColumn("work-items", "どこから見ればよいか")).toEqual(
      Object.values(LIST_SECTION_LABELS),
    );
  });

  test("explain every kind of work, in the order of the screen", () => {
    expect(firstColumn("overview", "何を依頼できるか")).toEqual(
      ADDABLE_KINDS.map((kind) => KIND_LABELS[kind]),
    );
  });

  test("explain every moment that sends a notification", () => {
    expect(firstColumn("notifications", "通知が出るとき").toSorted()).toEqual(
      [...new Set(Object.values(NOTICE_ROWS))].toSorted(),
    );
  });

  test("list every kind of work that afktory add takes", () => {
    const kinds = ADDABLE_KINDS.map((kind) => KIND_LABELS[kind]).join("、");

    expect(bodyOf("cli")).toContain(`${kinds}のどれかを書きます`);
  });

  test("name every agent that the settings screen can register", () => {
    const names = mcpClientEntries("http://127.0.0.1/mcp", "").map(
      (client) => client.label,
    );

    // 後ろの文まで比べる。最後の名前を消したときに、短い並びが一部に当たって通るのを防ぐため。
    expect(bodyOf("mcp")).toContain(`${names.join("、")} から選べます`);
  });
});

// 画面と、画面が使う言葉のコード。コメントは除く。消えたボタンの名前が、コメントにだけ残ることがあるため。
const screenCode = (
  await Promise.all(
    ["src/client/**/*.{ts,tsx}", "src/shared/**/*.ts"]
      .flatMap((pattern) =>
        Array.from(new Bun.Glob(pattern).scanSync({ cwd: ROOT })),
      )
      .filter((file) => !/\.test(?:-support)?\./.test(file))
      .map((file) => Bun.file(join(ROOT, file)).text()),
  )
)
  .join("\n")
  .replace(/\/\*[\s\S]*?\*\//g, "")
  .replace(/^\s*\/\/.*$/gm, "");

// 画面のコードにある、まるごとの文言。文字列、JSX の中の文、1行を占める JSX の文から集める。
// 部分の一致では、「再開」のような短い名前が、別の文に当たって通ってしまうため。
const screenWords = new Set(
  [
    ...Array.from(screenCode.matchAll(/["`]([^"`\n]+)["`]/g)),
    ...Array.from(screenCode.matchAll(/>([^<>{}\n]+)</g)),
    ...Array.from(screenCode.matchAll(/^\s*([^\s<>{}"'`;][^<>{}"'`;\n]*)$/gm)),
  ].map((match) => (match[1] ?? "").trim()),
);

describe.each(pages.map((page) => [page.slug, page] as const))(
  "the guide page %s",
  (_slug, page) => {
    test("quotes only words that the screen shows", () => {
      const text = [page.title, page.lead, page.body].join("\n");
      const gone = Array.from(text.matchAll(/「([^」]+)」/g))
        .map((match) => match[1] ?? "")
        .filter((words) => !screenWords.has(words));

      expect(gone).toEqual([]);
    });

    test("names only commands and options that the CLI has", () => {
      const lines = [
        ...inlineCodes(page.body),
        ...Array.from(
          page.body.matchAll(/^\s*(?:eval "\$\()?(afktory [!-~].*)$/gm),
        ).map((match) => match[1] ?? ""),
      ].filter((code) => /^afktory [!-~]/.test(code));
      const unknown = lines.filter((line) => {
        const [, name = "", ...rest] = line.split(/\s+/);
        if (name === "help") return false;
        const command = COMMANDS.find((entry) => entry.name === name);
        if (command === undefined) return true;
        return rest
          .filter((word) => word.startsWith("--"))
          .some((word) => !Object.hasOwn(command.options, word.slice(2)));
      });

      expect(unknown).toEqual([]);
    });

    // コマンドを添えずに書いたオプション(`--hold`)は、どれかのコマンドが持てばよい。
    test("names only options that some command has", () => {
      const known = new Set([
        "--help",
        ...COMMANDS.flatMap((command) =>
          Object.keys(command.options).map((name) => `--${name}`),
        ),
      ]);
      const unknown = inlineCodes(page.body).filter(
        (code) => code.startsWith("--") && !known.has(code),
      );

      expect(unknown).toEqual([]);
    });
  },
);

const places: readonly (readonly [string, Place])[] = [
  ...Object.entries(SETTING_PLACES),
  ...Object.entries(COMMAND_PLACES),
  ...Object.entries(TOOL_PLACES),
];

describe("the places of the features", () => {
  test("cover every command of the CLI", () => {
    expect(Object.keys(COMMAND_PLACES).toSorted()).toEqual(
      COMMANDS.map((command) => command.name).toSorted(),
    );
  });

  test("cover every tool of the MCP entry", () => {
    expect(Object.keys(TOOL_PLACES).toSorted()).toEqual(toolNames.toSorted());
  });

  test("point to pages that mention the feature", () => {
    const missing = places.filter(
      ([, place]) =>
        typeof place === "object" &&
        !bodyOf(place.page).includes(place.mention),
    );

    expect(missing).toEqual([]);
  });
});

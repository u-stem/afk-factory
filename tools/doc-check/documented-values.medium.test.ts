import { describe, expect, test } from "bun:test";
import { join } from "node:path";

import {
  CI_FILE_TIME_LIMIT_MS,
  FILE_TIME_TARGET_MS,
} from "@tools/coverage/file-times";

import { DEFAULT_URL } from "@/cli/client";
import { FAILURE_LIMIT } from "@/cli/commands/intake";
import { TOOLTIP_FAILURE_LIMIT } from "@/client/features/factory/lib/github-sync";
import { ACTIVITY_WINDOW_MS } from "@/client/lib/notification-activity";
import type { PreviousReview } from "@/server/application/ports/pull-request-review-store";
import { rereviewPrompt } from "@/server/application/run-work-item-review-prompts";
import { MAX_FIXES } from "@/server/application/run-work-item-verify";
import { ASSISTANT_LIMITS } from "@/server/domain/assistant";
import { REPLY_BODY_MAX_LENGTH } from "@/server/domain/change-request";
import { LARGE_CHANGE_LINES } from "@/server/domain/change-size";
import { CI_FIX_LIMIT } from "@/server/domain/ci-repair";
import { AUTOMATED_REVISION_LIMIT } from "@/server/domain/comment-intake";
import {
  CI_RECHECK_MS,
  CI_REGISTER_GRACE_MS,
  CI_WAIT_CAP_MS,
} from "@/server/domain/commit-checks";
import { CONFIG_LIMITS } from "@/server/domain/config-rules";
import {
  COUNT_LIMIT_RULES,
  DEFAULT_COUNT_LIMIT_SETTINGS,
} from "@/server/domain/count-limits";
import { DESIGN_LIMITS } from "@/server/domain/design";
import { DESIGN_REFUTATION_LIMITS } from "@/server/domain/design-refutation";
import {
  DEFAULT_FACTORY_SETTINGS,
  PARALLEL_DOCKER_RUNS,
  PARALLEL_RUNS,
  PARALLEL_WRITES,
} from "@/server/domain/factory-settings";
import { FIX_LIMITS } from "@/server/domain/fix-limits";
import { GATE_REDO_LIMITS } from "@/server/domain/gate-document";
import { INTAKE_QUIET_PERIOD_MS } from "@/server/domain/github-comment";
import { IMPROVEMENT_OPEN_ITEM_LIMIT } from "@/server/domain/improvement-proposal";
import { INTERNAL_ERROR_SURGE_LIMITS } from "@/server/domain/internal-error-surge";
import { INVESTIGATION_REPORTED_LIMIT } from "@/server/domain/investigation";
import { ISSUE_IMAGE_TIME_LIMITS } from "@/server/domain/issue-image";
import {
  ISSUE_OPEN_ITEM_LIMIT,
  ISSUE_SETTLE_WINDOW_MS,
} from "@/server/domain/issue-intake";
import { LEFTOVER_CHECK_DELAY_MS } from "@/server/domain/issue-leftover";
import {
  AUDIT_DAILY_SAMPLE_LIMIT,
  AUDIT_OPEN_ITEM_LIMIT,
} from "@/server/domain/merged-audit";
import { MUTATION_TEST_LIMITS } from "@/server/domain/mutation-test";
import { PATTERN_ROUTING_LIMITS } from "@/server/domain/pattern-routing";
import { POST_WINDOW_MS } from "@/server/domain/post-attempt";
import { POST_MERGE_CI_PENDING_ATTENTION_AFTER_MS } from "@/server/domain/post-merge";
import { PRE_PR_REVIEW_LIMITS } from "@/server/domain/pre-pr-review";
import {
  FINDING_FIX_LIMIT,
  REREVIEW_LIMIT,
  REVIEW_OPEN_ITEM_LIMIT,
  REVIEW_REPORT_LIMITS,
} from "@/server/domain/pull-request-review";
import { RECORDING_LIMITS } from "@/server/domain/recording";
import { REQUIREMENTS_LIMITS } from "@/server/domain/requirements";
import {
  CANCELED_WORK_DAYS,
  KEPT_DATABASE_BACKUPS,
  purgeThreshold,
} from "@/server/domain/retention";
import { MAX_REVIEW_INLINE_COMMENTS } from "@/server/domain/review-post";
import { REREVIEW_REPLIES_MAX } from "@/server/domain/review-reply";
import { SCREEN_LOOK_LIMITS } from "@/server/domain/screen-look";
import { SCREENSHOT_LIMITS } from "@/server/domain/screenshots";
import { SIGN_IN_CODE_TTL_MS } from "@/server/domain/sign-in";
import { START_AFTER_MAX_AHEAD_MS } from "@/server/domain/start-after";
import { UPDATE_CHECK_INTERVAL_MS } from "@/server/domain/update-status";
import { MCP_OPEN_ITEM_LIMIT } from "@/server/domain/work-item";
import { WORK_ITEM_IMAGE_LIMITS } from "@/server/domain/work-item-image";
import {
  READINESS_LIMITS,
  READINESS_MCP_LIMIT,
} from "@/server/domain/work-item-readiness";
import {
  DEVELOPMENT_PORT,
  PRODUCTION_PORT,
  WORKTREE_PORT_COUNT,
} from "@/server/infrastructure/listen-port";
import { COUNT_LIMIT_TEXTS } from "@/shared/count-limit-text";
import { GITHUB_INTAKE_FAILURE_TEXTS } from "@/shared/github-intake-failure-text";
import { START_BLOCKER_LABELS } from "@/shared/run-labels";

// 文書が、コードの値を写して書いた数を、コードの値から作った文と突き合わせる。
// 文書は、人が読む数をそのまま書く。定数の名前に置き換えない。
// 守るのは、この表に挙げた写しだけである。決まりと限界は docs/development/testing.md の「文書の数」にある。

const REPO_ROOT = join(import.meta.dir, "..", "..");

const MS_PER_SECOND = 1000;
const MS_PER_MINUTE = 60 * MS_PER_SECOND;
const MS_PER_HOUR = 60 * MS_PER_MINUTE;

const seconds = READINESS_LIMITS.timeoutMs / MS_PER_SECOND;
const budget = READINESS_LIMITS.budgetUsd;
const hours = READINESS_MCP_LIMIT.windowMs / MS_PER_HOUR;
const checks = READINESS_MCP_LIMIT.calls;
const mcpSeconds = READINESS_MCP_LIMIT.timeoutMs / MS_PER_SECOND;
const openItems = MCP_OPEN_ITEM_LIMIT;
const issueOpenItems = ISSUE_OPEN_ITEM_LIMIT;

const ciWaitMinutes = CI_WAIT_CAP_MS / MS_PER_MINUTE;
const ciRecheckMinutes = CI_RECHECK_MS / MS_PER_MINUTE;
const ciGraceMinutes = CI_REGISTER_GRACE_MS / MS_PER_MINUTE;

const mutationMinutes = MUTATION_TEST_LIMITS.capMs / MS_PER_MINUTE;
// コマンドを流すのに要る、実行の時間の残り(`hasTimeForMutationTest`)。
const mutationNeedsMinutes =
  mutationMinutes +
  (PRE_PR_REVIEW_LIMITS.capMs + PRE_PR_REVIEW_LIMITS.reserveMs) / MS_PER_MINUTE;

const recordingMinutes = RECORDING_LIMITS.capMs / MS_PER_MINUTE;
const recordingMib = RECORDING_LIMITS.maxBytes / (1024 * 1024);

const screenshotMinutes = SCREENSHOT_LIMITS.capMs / MS_PER_MINUTE;
const screenshotMib = SCREENSHOT_LIMITS.imageBytes / (1024 * 1024);
const screenshotSide = SCREENSHOT_LIMITS.imageSide.toLocaleString("en-US");
const screenshotListKib = SCREENSHOT_LIMITS.listBytes / 1024;
// 画像は、画面ごとに、広い幅と狭い幅の2枚である。
const screenshotCount = SCREENSHOT_LIMITS.screens * 2;
const screenshotTotalMib = screenshotCount * screenshotMib;

const imageMib = WORK_ITEM_IMAGE_LIMITS.bytes / (1024 * 1024);

const production = PRODUCTION_PORT;
const development = DEVELOPMENT_PORT;
// worktree のポートの範囲は、`tools/dev/port.ts` の `WORKTREE_PORTS` と同じ式で出す。
// 同じ範囲の定数は、tools/ の別のフォルダから import できない(`no-relative-parent-imports`)ので、ここで計算する。
// 本物のファクトリーのポートの最後は、worktree のポートの最後である。
const firstWorktree = DEVELOPMENT_PORT + 1;
const lastPort = DEVELOPMENT_PORT + WORKTREE_PORT_COUNT;

// 文字数は、前のレビューの区切りの中の文を、実際に作って数える。
// 指摘を上限まで並べ、どの指摘も、本文と答えを上限より長くして、切られる場合の最悪を作る。
const PREVIOUS_REVIEW_BLOCK =
  /<previous-review-n1>\n([\s\S]*?)\n<\/previous-review-n1>/;

function longestPrevious(): PreviousReview {
  const headSha = "c".repeat(40);
  const findings = Array.from(
    { length: REVIEW_REPORT_LIMITS.findings },
    (_, index) => ({
      path: "src/a.ts",
      line: index + 1,
      label: "imo" as const,
      depth: null,
      aspect: null,
      title: `Finding ${index}`,
      body: "b".repeat(REVIEW_REPORT_LIMITS.findingBody),
      checked: [],
    }),
  );
  return {
    reviewId: "review-1",
    trusted: false,
    ranCode: false,
    changes: null,
    // 見出しがいちばん長い種別(質問への回答)の答えを、すべての指摘に付ける。
    answers: new Map(
      findings.map((_finding, index) => [
        index,
        { kind: "answer", body: "y".repeat(REPLY_BODY_MAX_LENGTH) } as const,
      ]),
    ),
    headSha,
    report: {
      outcome: "reviewed",
      stopReason: null,
      summary: "s",
      findings,
      unverified: [],
      checked: [],
      ciFailed: false,
      aspects: null,
      headSha,
      mode: "read_only",
      executed: false,
      ranPrCode: null,
      previous: null,
      unstructured: false,
      truncated: false,
    },
  };
}

// 前のレビューの区切りの中の長さ(コードポイント)。
function carriedLength(trigger: "reply" | "fix"): number {
  const text = rereviewPrompt(
    {
      trigger,
      mode: "read_only",
      previous: longestPrevious(),
      replies: [],
    },
    () => "n1",
  );
  const block = PREVIOUS_REVIEW_BLOCK.exec(text)?.[1];
  if (block === undefined) {
    throw new Error(
      "The delimiter of the previous review in the re-review prompt has changed shape: update PREVIOUS_REVIEW_BLOCK in this test.",
    );
  }
  return Array.from(block).length;
}

// 答えを渡さない再レビューの長さが、前のレビューの結果の上限である。
const previousLimit = carriedLength("reply");
// 答えを渡す再レビューは、答えの行すべての分だけ広がる。これが最悪の長さである。
const worstLength = carriedLength("fix");
const answersLength = worstLength - previousLimit;
const answerLineLength = answersLength / REVIEW_REPORT_LIMITS.findings;

const MS_PER_DAY = 24 * MS_PER_HOUR;
const startAfterMaxDays = START_AFTER_MAX_AHEAD_MS / MS_PER_DAY;

const defaults = DEFAULT_FACTORY_SETTINGS;
const retentionDays = -purgeThreshold(new Date(0)) / MS_PER_DAY;
const canceledWorkDays = CANCELED_WORK_DAYS.map((days) => `${days}日`).join(
  "、",
);

// 見に行く間隔は、`src/server/main.ts` の中だけの定数である。読み込むとサーバーが起きるので、文字から読む。
const mainSource = await Bun.file(join(REPO_ROOT, "src/server/main.ts")).text();

function intervalOf(name: string): number {
  const factors = new RegExp(`^const ${name} = ([\\d *]+);$`, "m").exec(
    mainSource,
  )?.[1];
  if (factors === undefined) {
    throw new Error(`src/server/main.ts has no interval named ${name}`);
  }
  return factors.split("*").reduce((product, factor) => product * +factor, 1);
}

const issueIntakeMinutes =
  intervalOf("ISSUE_INTAKE_INTERVAL_MS") / MS_PER_MINUTE;

// 文書のパスと、そこに書いてあるはずの文。文は、コードの値から作る。
// 別の上限が同じ数を持つことがあるので、文は、その値の意味が分かる長さまで書く。
const COPIES: ReadonlyArray<readonly [string, string]> = [
  // PR 前のレビューの指摘を直した後の、画面の確かめの上限(`SCREEN_LOOK_LIMITS`)
  [
    "docs/reference/pull-request-reviews.md",
    `直した後の画面の確かめは、これとは別に、${SCREEN_LOOK_LIMITS.capUsd}米ドルと${SCREEN_LOOK_LIMITS.capMs / MS_PER_MINUTE}分まで使います`,
  ],
  [
    "docs/reference/pull-request-reviews.md",
    `見られる画面が残っていれば、${SCREEN_LOOK_LIMITS.rounds}回まで、見てから先に進ませます`,
  ],
  // 内部エラーの急増の境(`INTERNAL_ERROR_SURGE_LIMITS`)
  [
    "docs/factory/limits.md",
    `境は、${INTERNAL_ERROR_SURGE_LIMITS.minThreshold}件と、ふだんの2時間あたりの平均の${INTERNAL_ERROR_SURGE_LIMITS.usualFactor}倍の、大きいほうである`,
  ],
  [
    "docs/factory/limits.md",
    `ふだんは、その前の${INTERNAL_ERROR_SURGE_LIMITS.usualHours / 24}日の平均である`,
  ],
  [
    "docs/factory/limits.md",
    `平均を割る長さは、${INTERNAL_ERROR_SURGE_LIMITS.minUsualHours}時間より短くしない`,
  ],
  [
    "docs/factory/limits.md",
    `直近の${INTERNAL_ERROR_SURGE_LIMITS.calmHours}つの区切りで`,
  ],
  // 開始日時に選べる、いちばん先(`START_AFTER_MAX_AHEAD_MS`)。
  // 画面と端末の誤りの文は、domain を読めない `src/shared` にあるので、文書と同じく照らす。
  [
    "docs/factory/limits.md",
    `今より後で、${startAfterMaxDays}日先までの日時だけである`,
  ],
  ["docs/reference/cli.md", `${startAfterMaxDays}日より先の日時は、断ります`],
  ["docs/reference/mcp.md", `${startAfterMaxDays}日より先の日時は`],
  [
    "docs/guide/mcp.md",
    `MCP から追加できる、終わっていないタスクは、初めは${openItems}件までです`,
  ],
  [
    "src/shared/field-error-text.ts",
    `今より後で、${startAfterMaxDays}日以内の日時`,
  ],
  // 確かめの上限(`READINESS_LIMITS`、`READINESS_MCP_LIMIT`)
  [
    "docs/reference/cli.md",
    `エージェントは、${seconds}秒と${budget}米ドルを目安に止まります`,
  ],
  [
    "docs/reference/mcp.md",
    `${mcpSeconds}秒と${budget}米ドルを超えると、エージェントを止めます`,
  ],
  [
    "docs/reference/mcp.md",
    `MCP の入口からは、${hours}時間に${checks}回までです`,
  ],
  [
    "docs/reference/safety.md",
    `1回が${mcpSeconds}秒と${budget}米ドルを目安に止まり`,
  ],
  [
    "docs/reference/safety.md",
    `MCP の入口から頼めるのは、${hours}時間に${checks}回までです`,
  ],
  [
    "docs/factory/limits.md",
    `1回の確かめは、${seconds}秒と、${budget}米ドルを目安に、エージェントを止める`,
  ],
  ["docs/factory/limits.md", `直近${hours}時間に、${checks}回までである`],
  [
    "docs/factory/limits.md",
    `MCP の入口から頼んだ確かめは、${mcpSeconds}秒で止める`,
  ],
  [
    "docs/factory/limits.md",
    `答えまで${seconds}秒近くかかるので、サーバーは待ちの時間の上限を外す`,
  ],
  [
    "docs/development/entries.md",
    `${hours}時間に${checks}回までで、超えたら \`too_many_checks\` の失敗を返す`,
  ],
  [
    "docs/factory/pipeline.md",
    `時間の上限（${seconds}秒）に達した: \`timed_out\``,
  ],

  // アシスタントの上限(`ASSISTANT_LIMITS`)
  [
    "docs/factory/limits.md",
    `1問は、${ASSISTANT_LIMITS.timeoutMs / MS_PER_SECOND}秒と、${ASSISTANT_LIMITS.budgetUsd}米ドルを目安に、エージェントを止める`,
  ],
  [
    "docs/factory/limits.md",
    `質問は、${ASSISTANT_LIMITS.question.toLocaleString("en-US")}字までである`,
  ],
  [
    "docs/factory/limits.md",
    `今までの会話は、${ASSISTANT_LIMITS.turns}往復まで、1つの文は${ASSISTANT_LIMITS.turnText.toLocaleString("en-US")}字までである`,
  ],
  [
    "docs/factory/limits.md",
    `終わっていないタスクの一覧は、${ASSISTANT_LIMITS.listedItems}件までである`,
  ],
  [
    "docs/factory/limits.md",
    `道具を引けるのは、1問で${ASSISTANT_LIMITS.toolCalls}回までである`,
  ],
  [
    "docs/reference/safety.md",
    `それまでの質問と答え（直近の${ASSISTANT_LIMITS.turns}往復まで）`,
  ],

  // タスクの画像の上限(`WORK_ITEM_IMAGE_LIMITS`)
  [
    "docs/factory/limits.md",
    `1つのタスクに付けられる画像は、${WORK_ITEM_IMAGE_LIMITS.count}枚までである`,
  ],
  ["docs/factory/limits.md", `1枚の大きさは、${imageMib} MiB までである`],
  [
    "docs/reference/data.md",
    `1つのタスクに${WORK_ITEM_IMAGE_LIMITS.count}枚まで、1枚は ${imageMib} MiB までなので、1件で最大 ${WORK_ITEM_IMAGE_LIMITS.count * imageMib} MiB 増えます`,
  ],

  [
    "docs/reference/issues.md",
    `1つのタスクに${WORK_ITEM_IMAGE_LIMITS.count}枚まで、1枚は ${imageMib} MiB までです`,
  ],
  [
    "docs/reference/issues.md",
    `${WORK_ITEM_IMAGE_LIMITS.count + 1}枚目からの添付された画像は、取り込みません`,
  ],
  [
    "docs/guide/issues.md",
    `本文に添付した画像も、${WORK_ITEM_IMAGE_LIMITS.count}枚まで、タスクの画像として保存します`,
  ],

  // Issue の画像を取る時間の上限(`ISSUE_IMAGE_TIME_LIMITS`)
  [
    "docs/factory/limits.md",
    `Issue の画像は、1枚を${ISSUE_IMAGE_TIME_LIMITS.imageMs / 1000}秒まで待つ`,
  ],
  [
    "docs/factory/limits.md",
    `画像を待つ時間は、合わせて${ISSUE_IMAGE_TIME_LIMITS.roundMs / 1000}秒までである`,
  ],
  [
    "docs/reference/issues.md",
    `1枚を${ISSUE_IMAGE_TIME_LIMITS.imageMs / 1000}秒待っても取れない画像`,
  ],

  [
    "docs/guide/work-items.md",
    `1つのタスクに${WORK_ITEM_IMAGE_LIMITS.count}枚まで、1枚は ${imageMib} MB までです`,
  ],

  // 画面の「ドキュメント」に出すページの数。
  [
    "docs/guide/setup.md",
    `${SIGN_IN_CODE_TTL_MS / MS_PER_MINUTE}分以内に、1回だけ使えます`,
  ],
  [
    "docs/guide/first-work-item.md",
    `画面に出るまで、${intervalOf("PULL_REQUEST_INTERVAL_MS") / MS_PER_MINUTE}分ほどかかります`,
  ],
  [
    "docs/guide/auto-run.md",
    `次の調査を控えるか | ${INVESTIGATION_REPORTED_LIMIT}件 |`,
  ],
  [
    "docs/guide/auto-run.md",
    `${defaults.timeLimitMinutes}分、${defaults.budgetUsd}米ドル`,
  ],
  [
    "docs/guide/auto-run.md",
    `5時間の枠は ${defaults.usageThresholdPercent}%、週の枠は ${defaults.weeklyUsageThresholdPercent}%`,
  ],
  [
    "docs/guide/auto-run.md",
    `待つタスクが何件で控えるか | ${defaults.reviewBacklogLimit}件 |`,
  ],
  [
    "docs/guide/auto-run.md",
    `同時に進める実行の数。${Math.max(...PARALLEL_RUNS)}件まで | ${defaults.parallelRuns}件 |`,
  ],
  [
    "docs/guide/auto-run.md",
    `同時に PR を書く数。${Math.max(...PARALLEL_WRITES)}件まで | ${defaults.parallelWrites}件 |`,
  ],
  [
    "docs/guide/auto-run.md",
    `同時に進める作業の数。${Math.max(...PARALLEL_DOCKER_RUNS)}件まで | ${defaults.parallelDockerRuns}件 |`,
  ],
  [
    "docs/guide/pull-requests.md",
    `初めは${AUTOMATED_REVISION_LIMIT}回で、設定の「人の依頼を挟まない修正の回数」`,
  ],
  [
    "docs/guide/pull-requests.md",
    `本体のコードを${LARGE_CHANGE_LINES}行以上変えた`,
  ],
  [
    "docs/guide/pull-requests.md",
    `初めは${REVIEW_OPEN_ITEM_LIMIT}件で、設定の「PR から追加できる数」`,
  ],
  [
    "docs/guide/pull-requests.md",
    `初めは続けて${FINDING_FIX_LIMIT}回まで直します`,
  ],
  [
    "docs/guide/stage-review.md",
    `続けて直すのは、初めは${FINDING_FIX_LIMIT}回までです`,
  ],
  [
    "docs/guide/stage-review.md",
    `本体のコードを${LARGE_CHANGE_LINES}行以上変えた`,
  ],
  [
    "docs/reference/audit.md",
    `本体のコードを${LARGE_CHANGE_LINES}行以上変えた`,
  ],
  [
    "docs/reference/pull-request-reviews.md",
    `本体のコードを${LARGE_CHANGE_LINES}行以上変えた`,
  ],
  [
    "docs/guide/stage-implementation.md",
    `直させるのは、${MAX_FIXES}回までです`,
  ],
  [
    "docs/guide/stage-implementation.md",
    `整形だけの直しは、${FIX_LIMITS.formatRounds}回まで`,
  ],
  [
    "docs/guide/stage-requirements.md",
    `依頼できるのは、初めの設定では${GATE_REDO_LIMITS.limit}回までです`,
  ],
  [
    "docs/guide/stage-design.md",
    `依頼できるのは、初めの設定では${GATE_REDO_LIMITS.limit}回までです`,
  ],
  ...(
    [
      ["docs/guide/stage-requirements.md", REQUIREMENTS_LIMITS],
      ["docs/guide/stage-design.md", DESIGN_LIMITS],
    ] as const
  ).map(
    ([page, { capMs, capUsd }]) =>
      [
        page,
        `使えるのは、${capMs / MS_PER_MINUTE}分と${capUsd}米ドルまでです`,
      ] as const,
  ),
  [
    "docs/guide/stage-design.md",
    `反証には、別に${DESIGN_REFUTATION_LIMITS.capMs / MS_PER_MINUTE}分と${DESIGN_REFUTATION_LIMITS.capUsd}米ドルまで使えます`,
  ],
  [
    "docs/guide/stage-design.md",
    `反論への答えには、別に${DESIGN_REFUTATION_LIMITS.answerMs / MS_PER_MINUTE}分と${DESIGN_REFUTATION_LIMITS.answerUsd}米ドルまで使えます`,
  ],
  [
    "docs/guide/pull-requests.md",
    `レビューが終わってから${POST_WINDOW_MS / MS_PER_DAY}日を過ぎて送ると`,
  ],
  [
    "docs/guide/issues.md",
    `ファクトリーは、${issueIntakeMinutes}分ごとに Issue を読みます`,
  ],
  ["docs/guide/issues.md", `${issueIntakeMinutes}分を待たずに読ませるには`],
  [
    "docs/guide/issues.md",
    `ラベルを付ける直前の${ISSUE_SETTLE_WINDOW_MS / MS_PER_MINUTE}分にも`,
  ],
  [
    "docs/guide/issues.md",
    `初めは${issueOpenItems}件で、設定の「Issue から追加できる数」`,
  ],
  [
    "docs/guide/issues.md",
    `マージしてから${LEFTOVER_CHECK_DELAY_MS / MS_PER_MINUTE}分以上たった後です`,
  ],
  [
    "docs/guide/notifications.md",
    `${POST_MERGE_CI_PENDING_ATTENTION_AFTER_MS / MS_PER_HOUR}時間たっても終わらない`,
  ],
  [
    "docs/guide/notifications.md",
    `操作が${ACTIVITY_WINDOW_MS / MS_PER_SECOND}秒ないか`,
  ],
  [
    "docs/guide/architecture.md",
    `| 始められるタスク | ${intervalOf("START_INTERVAL_MS") / MS_PER_SECOND}秒ごと |`,
  ],
  ...[
    "PULL_REQUEST_INTERVAL_MS",
    "COMMENT_INTAKE_INTERVAL_MS",
    "POST_MERGE_INTERVAL_MS",
  ].map(
    (name) =>
      [
        "docs/guide/architecture.md",
        `| PR のマージとコメント、マージ後の CI | ${intervalOf(name) / MS_PER_MINUTE}分ごと |`,
      ] as const,
  ),
  ...["ISSUE_INTAKE_INTERVAL_MS", "PULL_REQUEST_REVIEW_INTERVAL_MS"].map(
    (name) =>
      [
        "docs/guide/architecture.md",
        `| ラベルを付けた Issue と PR | ${intervalOf(name) / MS_PER_MINUTE}分ごと |`,
      ] as const,
  ),
  [
    "docs/guide/architecture.md",
    `| 点検のための、既定のブランチの CI | ${intervalOf("DEFAULT_BRANCH_CI_INTERVAL_MS") / MS_PER_MINUTE}分ごと |`,
  ],
  [
    "docs/reference/scheduled-checks.md",
    `- ${intervalOf("DEFAULT_BRANCH_CI_INTERVAL_MS") / MS_PER_MINUTE}分ごとに確認します`,
  ],
  [
    "docs/guide/architecture.md",
    `コメントは、${INTAKE_QUIET_PERIOD_MS / MS_PER_MINUTE}分ほど待ってから`,
  ],
  ["docs/guide/data.md", `| 削除したタスク | ${retentionDays}日を過ぎると`],
  ["docs/guide/data.md", `設定の期間（初めは${defaults.canceledWorkDays}日）`],
  ["docs/guide/data.md", `${canceledWorkDays}から選べます`],
  ["docs/reference/data.md", `選べるのは、${canceledWorkDays}です`],
  ["docs/reference/data.md", `初めは${defaults.canceledWorkDays}日です`],
  ["docs/guide/data.md", `削除したタスクは、${retentionDays}日の間は戻せます`],
  [
    "docs/guide/data.md",
    `新しい${KEPT_DATABASE_BACKUPS}個を残して、更新のとき`,
  ],
  ["docs/guide/data.md", `新しい${KEPT_DATABASE_BACKUPS}個だけが残るので`],
  ["docs/reference/data.md", `新しいものから${KEPT_DATABASE_BACKUPS}個です`],
  ["docs/reference/data.md", `合わせて${KEPT_DATABASE_BACKUPS}個にします`],
  ["docs/reference/upgrading.md", `新しい${KEPT_DATABASE_BACKUPS}個が残り`],
  ["docs/development/database.md", `新しいものから${KEPT_DATABASE_BACKUPS}個`],
  [
    "docs/guide/data.md",
    `空きが増えるのは、${retentionDays}日を過ぎて、完全に消えた後です`,
  ],
  [
    "docs/guide/upgrading.md",
    `「更新の間隔」の時間（初めは${defaults.autoUpdateIntervalHours}時間）`,
  ],
  [
    "docs/reference/upgrading.md",
    `- 既定は${defaults.autoUpdateIntervalHours}時間です`,
  ],
  [
    "docs/factory/limits.md",
    `既定は${defaults.autoUpdateIntervalHours}時間で、0 は空けない`,
  ],
  [
    "docs/ui/settings.md",
    `初めの値は「${defaults.autoUpdateIntervalHours}時間」である`,
  ],
  [
    "docs/development/database.md",
    `0は空けない。既定値 ${defaults.autoUpdateIntervalHours} `,
  ],
  [
    "docs/guide/upgrading.md",
    `その後は${UPDATE_CHECK_INTERVAL_MS / MS_PER_MINUTE}分ごとに確認します`,
  ],
  ["docs/guide/setup.md", `http://127.0.0.1:${production}`],
  ["docs/guide/safety.md", `access-keys/${production}`],

  // MCP の入口から足せる、終わっていないタスクの上限(`MCP_OPEN_ITEM_LIMIT`)
  [
    "docs/reference/mcp.md",
    `初めは${openItems}件で、設定の「上限」の「MCP から追加できる数」`,
  ],
  [
    "docs/factory/limits.md",
    `既定の${openItems}件なら、${openItems * PATTERN_ROUTING_LIMITS.budgetUsd}米ドルほどである`,
  ],

  // Issue から足せる、終わっていないタスクの上限(`ISSUE_OPEN_ITEM_LIMIT`)
  [
    "docs/reference/issues.md",
    `初めは${issueOpenItems}件で、設定の「Issue から追加できる数」`,
  ],

  // 回数と件数の上限の、初めの値(`count-limits.ts`)
  [
    "docs/reference/pull-request-reviews.md",
    `初めは${REVIEW_OPEN_ITEM_LIMIT}件で、設定の「PR から追加できる数」`,
  ],
  [
    "docs/reference/pull-request-reviews.md",
    `初めは${REREVIEW_LIMIT}回で、設定の「自動の再レビューを続ける回数」`,
  ],
  [
    "docs/reference/pull-request-reviews.md",
    `初めは${FINDING_FIX_LIMIT}回で、設定の「指摘の自動修正を続ける回数」`,
  ],
  [
    "docs/reference/safety.md",
    `初めは${CI_FIX_LIMIT}回で、設定の「CI の失敗の修正の回数」`,
  ],
  [
    "docs/reference/safety.md",
    `初めは${REREVIEW_LIMIT}回で、設定の「自動の再レビューを続ける回数」`,
  ],
  [
    "docs/reference/safety.md",
    `初めは${FINDING_FIX_LIMIT}回で、設定の「指摘の自動修正を続ける回数」`,
  ],
  [
    "docs/reference/safety.md",
    `初めは${AUTOMATED_REVISION_LIMIT}回で、設定の「人の依頼を挟まない修正の回数」`,
  ],
  [
    "docs/reference/safety.md",
    `終わっていない再発防止のタスクは、初めは${IMPROVEMENT_OPEN_ITEM_LIMIT}件までです`,
  ],
  [
    "docs/reference/safety.md",
    `終わっていない監査は、初めは${AUDIT_OPEN_ITEM_LIMIT}件までです`,
  ],
  [
    "docs/reference/safety.md",
    `抜き取りの監査は、初めは1日に${AUDIT_DAILY_SAMPLE_LIMIT}件です`,
  ],
  [
    "docs/reference/change-requests.md",
    `初めは${AUTOMATED_REVISION_LIMIT}回で、設定の「人の依頼を挟まない修正の回数」`,
  ],
  [
    "docs/reference/change-requests.md",
    `初めは${FINDING_FIX_LIMIT}回で、設定の「指摘の自動修正を続ける回数」`,
  ],
  [
    "docs/reference/change-requests.md",
    `初めは${CI_FIX_LIMIT}回で、設定の「CI の失敗の修正の回数」`,
  ],
  [
    "docs/reference/notifications.md",
    `初めは${CI_FIX_LIMIT}回で、設定の「CI の失敗の修正の回数」`,
  ],
  [
    "docs/reference/investigation.md",
    `初めは${INVESTIGATION_REPORTED_LIMIT}件で、設定の「確認待ちの調査の上限」`,
  ],
  [
    "docs/reference/audit.md",
    `初めは${AUDIT_OPEN_ITEM_LIMIT}件で、設定の「終わっていない監査の数」`,
  ],
  [
    "docs/reference/audit.md",
    `抜き取りは、初めは1日に${AUDIT_DAILY_SAMPLE_LIMIT}件です`,
  ],
  [
    "docs/reference/audit.md",
    `設定の「監査の抜き取りの1日の数」で、${COUNT_LIMIT_RULES.find((rule) => rule.field === "auditDailySampleLimit")?.max}件まで変えられます`,
  ],

  // 読めなかったものを1行ずつ出す件数(`TOOLTIP_FAILURE_LIMIT`、`FAILURE_LIMIT`)
  [
    "docs/reference/issues.md",
    `先頭の${TOOLTIP_FAILURE_LIMIT}件までを出し、残りは「ほか2件」のように件数だけを出します`,
  ],
  [
    "docs/ui/list.md",
    `1件ずつの行は、先頭の${TOOLTIP_FAILURE_LIMIT}件までにする`,
  ],
  [
    "docs/reference/cli.md",
    `先頭の${FAILURE_LIMIT}件までを出し、残りは「ほか2件」のように件数だけを出します`,
  ],

  // サーバーのポート(`listen-port.ts`)
  ["CLAUDE.md", `本物のファクトリーのポート（${production} から ${lastPort}）`],
  [
    "docs/development/preview.md",
    `本物のファクトリーのポート（${production} から ${lastPort}）`,
  ],
  [
    "docs/development/testing.md",
    `本物のポート（${production} から ${lastPort}）を避ける`,
  ],
  [
    "docs/reference/running.md",
    `\`bun start\` は \`http://127.0.0.1:${production}\` で待ち受けます`,
  ],
  [
    "docs/reference/running.md",
    `メインの checkout では \`http://127.0.0.1:${development}\` で待ち受けます`,
  ],
  [
    "docs/reference/running.md",
    `git の worktree では ${firstWorktree} から ${lastPort} の最初の空きポートで待ち受けます`,
  ],
  [
    "docs/reference/running.md",
    `\`bun start\` は、${production} が使用中なら止まります`,
  ],
  [
    "docs/reference/running.md",
    `メインの checkout の \`bun dev\` は、${development} が使用中なら止まります`,
  ],
  [
    "docs/reference/running.md",
    `git の worktree の \`bun dev\` は、${firstWorktree} から ${lastPort} のすべてが使用中のときだけ止まります`,
  ],
  [
    "docs/reference/notifications.md",
    `\`bun start\`（${production}）と \`bun dev\`（${development} など）`,
  ],
  [
    "docs/reference/cli.md",
    `接続先の既定は \`http://127.0.0.1:${production}\`（\`bun start\` のポート）です`,
  ],
  [
    "docs/reference/cli.md",
    `AFKTORY_URL=http://127.0.0.1:${development} afktory list`,
  ],
  [
    "docs/ui/principles.md",
    `サイトのオリジン（\`127.0.0.1:${development}\` など）`,
  ],

  // 設定のファイルの上限(`CONFIG_LIMITS`)
  [
    "docs/factory/pipeline.md",
    `コマンドは、印字できる ASCII の1行で、${CONFIG_LIMITS.commandLength}字までである`,
  ],
  [
    "docs/factory/pipeline.md",
    `\`setup\` は${CONFIG_LIMITS.setupCommands}件まで、\`checks\` は${CONFIG_LIMITS.checks}件まで、\`protectedPaths\` は${CONFIG_LIMITS.protectedPaths}件まで`,
  ],
  [
    "docs/factory/pipeline.md",
    `だけの${CONFIG_LIMITS.checkNameLength}字までで、重ならない`,
  ],
  [
    "docs/factory/pipeline.md",
    `パスは、制御文字を含まない${CONFIG_LIMITS.pathLength}字まで`,
  ],

  // レビューの行のコメントの上限(`MAX_REVIEW_INLINE_COMMENTS`)
  [
    "docs/reference/pull-request-reviews.md",
    `1つのレビューに、${MAX_REVIEW_INLINE_COMMENTS}件までです`,
  ],
  [
    "docs/factory/limits.md",
    `1つのレビューに書く行のコメントは、${MAX_REVIEW_INLINE_COMMENTS}件までにする`,
  ],
  [
    "docs/factory/pipeline.md",
    `行のコメントは、${MAX_REVIEW_INLINE_COMMENTS}件までである`,
  ],

  // 1回の再レビューに数える返信の上限(`REREVIEW_REPLIES_MAX`)
  [
    "docs/reference/pull-request-reviews.md",
    `1回に数える返信は、${REREVIEW_REPLIES_MAX}件までです`,
  ],
  [
    "docs/factory/limits.md",
    `1回の再レビューに数える返信は、${REREVIEW_REPLIES_MAX}件までにする`,
  ],
  [
    "docs/factory/pipeline.md",
    `古い順の${REREVIEW_REPLIES_MAX}件の本文を、まとめて読む`,
  ],

  // レビューのエージェントに渡す検証の件数(`CONFIG_LIMITS.checks`)
  [
    "docs/reference/pull-request-reviews.md",
    `先頭から${CONFIG_LIMITS.checks}件を超えた分の検証`,
  ],

  // レビューが CI の終わりを待つ長さ(`CI_WAIT_CAP_MS`、`CI_RECHECK_MS`)
  ["docs/factory/limits.md", `待つ上限は、${ciWaitMinutes}分である`],
  [
    "docs/factory/limits.md",
    `チェックは、${ciRecheckMinutes}分に1回だけ読み直す`,
  ],
  [
    "docs/factory/limits.md",
    `チェックが付くまで待つのは、${ciGraceMinutes}分までである`,
  ],

  // ミューテーションテストの上限(`MUTATION_TEST_LIMITS`)
  [
    "docs/reference/repositories.md",
    `コマンドは、${mutationMinutes}分までに終わるようにします`,
  ],
  [
    "docs/reference/repositories.md",
    `${mutationMinutes}分で止め、報告が書かれていても読みません`,
  ],
  ["docs/factory/limits.md", `コマンドは、${mutationMinutes}分で止める`],
  [
    "docs/factory/limits.md",
    `実行の時間の残りが${mutationNeedsMinutes}分に足りないときは、流さない`,
  ],
  ["docs/factory/limits.md", `${mutationNeedsMinutes}分は、コマンドの上限に`],
  [
    "docs/factory/limits.md",
    `PR 前のレビューに渡す生き残りは、${MUTATION_TEST_LIMITS.survivors}件までにする`,
  ],
  [
    "docs/factory/limits.md",
    `置き換えの文は、1つ${MUTATION_TEST_LIMITS.textLength}字までにする`,
  ],

  // 操作の録画の上限(`RECORDING_LIMITS`)
  [
    "docs/reference/repositories.md",
    `- コマンドは、${recordingMinutes}分までに終わるようにします`,
  ],
  [
    "docs/reference/repositories.md",
    `${recordingMinutes}分で止め、録画が書かれていても残しません`,
  ],
  ["docs/reference/repositories.md", `大きさは、${recordingMib} MiB までです`],
  ["docs/reference/data.md", `1つの実行で ${recordingMib} MiB までです`],
  ["docs/factory/limits.md", `録画のコマンドは、${recordingMinutes}分で止める`],
  [
    "docs/factory/limits.md",
    `録画のファイルは、${recordingMib} MiB までにする`,
  ],
  [
    "docs/development/preview.md",
    `録画の上限は、${recordingMinutes}分と ${recordingMib} MiB である`,
  ],

  // 画面の撮影の上限(`SCREENSHOT_LIMITS`)
  [
    "docs/reference/repositories.md",
    `撮影のコマンドは、${screenshotMinutes}分までに終わるようにします`,
  ],
  [
    "docs/reference/repositories.md",
    `${screenshotMinutes}分で止めたときも、使える画像は残します`,
  ],
  [
    "docs/reference/repositories.md",
    `画面は${SCREENSHOT_LIMITS.screens}つまで、名前は${SCREENSHOT_LIMITS.nameLength}文字まで`,
  ],
  [
    "docs/reference/repositories.md",
    `${SCREENSHOT_LIMITS.screens + 1}つ以上あるか、名前が空か重なると`,
  ],
  ["docs/reference/repositories.md", `大きさは、${screenshotListKib} KiB まで`],
  [
    "docs/reference/repositories.md",
    `1枚の大きさは ${screenshotMib} MiB まで、1辺は ${screenshotSide} ピクセルまで`,
  ],
  [
    "docs/reference/data.md",
    `1つの実行で${screenshotCount}枚、${screenshotTotalMib} MiB までです`,
  ],
  ["docs/factory/limits.md", `- コマンドは、${screenshotMinutes}分で止める`],
  ["docs/factory/limits.md", `画面は、${SCREENSHOT_LIMITS.screens}つまで`],
  ["docs/factory/limits.md", `2つの幅で${screenshotCount}枚まで`],
  ["docs/factory/limits.md", `画像は、1枚 ${screenshotMib} MiB まで`],
  ["docs/factory/limits.md", `合計は ${screenshotTotalMib} MiB まで`],
  ["docs/factory/limits.md", `画像の1辺は、${screenshotSide} ピクセルまで`],
  [
    "docs/factory/limits.md",
    `\`screens.json\`）は、${screenshotListKib} KiB まで`,
  ],
  [
    "docs/factory/limits.md",
    `画面の名前は、${SCREENSHOT_LIMITS.nameLength}文字まで`,
  ],
  [
    "docs/factory/agent.md",
    `変えた画面と状態を、${SCREENSHOT_LIMITS.screens}つまで挙げさせる`,
  ],
  [
    "docs/factory/agent.md",
    `画面の名前は、${SCREENSHOT_LIMITS.nameLength}文字まで`,
  ],

  // 再レビューに渡す、前のレビューの結果の長さ(`run-work-item-review-prompts.ts`)
  [
    "docs/factory/limits.md",
    `再レビューに渡す、前のレビューの結果は、${previousLimit}字までにする`,
  ],
  [
    "docs/factory/limits.md",
    `最悪の場合の前のレビューの区切りは、${worstLength}字である`,
  ],
  [
    "docs/factory/limits.md",
    `${previousLimit}字と、指摘${REVIEW_REPORT_LIMITS.findings}件の答えの行の合計${answersLength}字を足した値である`,
  ],
  ["docs/factory/limits.md", `改行1字で、${answerLineLength}字である`],

  // テストのファイルごとの時間の目安と、CI の上限(`tools/coverage/file-times.ts`)
  [
    "docs/development/testing.md",
    `1つのファイルは、並行して流したときに${FILE_TIME_TARGET_MS / MS_PER_SECOND}秒以内を目安にする`,
  ],
  [
    "docs/development/testing.md",
    `CI では、${CI_FILE_TIME_LIMIT_MS / MS_PER_SECOND}秒を超えたファイルがあれば、失敗にする`,
  ],
];

const documents = new Map(
  await Promise.all(
    [...new Set(COPIES.map(([path]) => path))].map(
      async (path) =>
        [
          path,
          // 表の列を揃える空白は、中身が変わると幅も変わるので、1つに縮めて比べる。
          (await Bun.file(join(REPO_ROOT, path)).text()).replace(/ {2,}/g, " "),
        ] as const,
    ),
  ),
);

describe("the values that documents copy from the code", () => {
  test.each(COPIES.map(([path, sentence]) => [path, sentence]))(
    "%s says: %s",
    (path, sentence) => {
      expect(documents.get(path ?? "")).toContain(sentence);
    },
  );
});

// 設定の案内の「回数と件数の上限」。題と、初めの値と、最大を、コードと突き合わせる。
describe("the count limits in docs/reference/auto-run.md", () => {
  test.each([...COUNT_LIMIT_RULES])(
    "tell the title, the default and the highest value of $field",
    async ({ field, max }) => {
      const text = await Bun.file(
        join(REPO_ROOT, "docs/reference/auto-run.md"),
      ).text();
      const { title, unit } = COUNT_LIMIT_TEXTS[field];
      const value = DEFAULT_COUNT_LIMIT_SETTINGS[field];
      const line = text
        .split("\n")
        .find(
          (row) =>
            row.includes(title) &&
            row.includes(`${value}${unit}`) &&
            row.includes(`${max}${unit}`),
        );

      expect(line).toBeDefined();
    },
  );
});

// Issue の案内の「読めなかったとき」の表。理由のコードと、出る文の組を、コードの文と突き合わせる。
const INTAKE_FAILURE_ROW = /^\| `([a-z_]+)` +\| (.+?) +\|$/;

const intakeFailureRows = (
  await Bun.file(join(REPO_ROOT, "docs/reference/issues.md")).text()
)
  .split("## 読めなかったとき")[1]
  ?.split("\n## ")[0]
  ?.split("\n")
  .map((line) => INTAKE_FAILURE_ROW.exec(line.trim()))
  .filter((match) => match !== null)
  .map((match) => [match[1], match[2]] as const);

describe("the table of reasons the GitHub intake could not read", () => {
  test("pairs every reason code with the text the code shows", () => {
    expect(intakeFailureRows).toEqual(
      Object.entries(GITHUB_INTAKE_FAILURE_TEXTS),
    );
  });
});

describe("the label of the wait for the CI", () => {
  test("names the cap of the wait in minutes", () => {
    expect(START_BLOCKER_LABELS.ci_running).toContain(`最長${ciWaitMinutes}分`);
  });
});

describe("the default URL of the CLI", () => {
  test("points at the production port", () => {
    expect(DEFAULT_URL).toBe(`http://127.0.0.1:${production}`);
  });
});

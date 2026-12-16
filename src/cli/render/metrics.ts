import type { RenderEnv } from "@/cli/context";
import { displayWidth, excerpt } from "@/cli/lib/text";
import { formatTable } from "@/cli/table";
import type { Metrics, MetricsSeries } from "@/shared/api-types";
import { CLOSE_REASON_LABELS, CLOSE_REASONS } from "@/shared/close-reason-text";
import {
  FINDING_OUTCOME_LABELS,
  FINDING_OUTCOMES,
} from "@/shared/finding-fix-text";
import {
  CHANGE_FLAG_GROUP_KEYS,
  CHANGE_FLAG_GROUP_LABELS,
  CHANGE_FLAG_KIND_LABELS,
  CHANGE_FLAG_KINDS,
  CHANGE_RISK_KEYS,
  CHANGE_RISK_LABELS,
  CHANGE_SIZE_KEYS,
  CHANGE_SIZE_LABELS,
  CHANGE_TABLE_TITLES,
  CLOSE_REASON_UNSET_LABEL,
  closeReasonRowLabel,
  METRIC_LABELS,
  METRIC_NONE_TEXT,
  MODEL_CALL_TEXT,
  modelCallCoverageText,
  modelCallEmptyText,
  modelCallOthersLabel,
  PRE_PR_FAILURE_REASONS,
  PRE_PR_RESULT_KEYS,
  PRE_PR_RESULT_LABELS,
  PRE_PR_REVIEW_METRIC_LABELS,
  PRE_PR_SKIP_REASONS,
  prePrReasonRowLabel,
  prePrReviewFindingLabel,
  prePrReviewWithMustLabel,
  REVIEW_METRIC_LABELS,
  reviewWithMustLabel,
} from "@/shared/metrics-text";
import { PRE_PR_REVIEW_LABEL } from "@/shared/pre-pr-review-text";
import {
  REVIEW_FINDING_LABEL_TEXT,
  REVIEW_FINDING_LABELS,
} from "@/shared/review-report-text";

// 出せない数字の印。
const NONE = METRIC_NONE_TEXT;

// 見出しと値の間の、最も短い空白の数。
const GAP = 2;

// 内訳の見出しの字下げ。
const INDENT = "  ";

// PR 前と PR 後のレビューの、2×2の表の見出し。括弧の中は、数えるものを言う(`CHANGE_TABLE_TITLES`)。
const PRE_PR_AGREEMENT_TITLE = "PR 前と PR 後のレビュー（PR）";

// 区分の表で、印の種類の行の頭に付ける印。表のセルは、前後の空白を除くので、空白で字下げできない。
const KIND_MARK = "・";

type Row = {
  readonly label: string;
  readonly value: string;
  /** 内訳の行か。見出しを薄くせず、字下げする。 */
  readonly part: boolean;
};

function row(label: string, value: string): Row {
  return { label, value, part: false };
}

function part(label: string, value: string): Row {
  return { label: `${INDENT}${label}`, value, part: true };
}

function ratioText({ numerator, denominator }: Metrics["stoppedRuns"]): string {
  return denominator === 0
    ? NONE
    : `${Math.round((numerator / denominator) * 100)}%（${numerator} / ${denominator}）`;
}

function usdText(usd: number | null): string {
  return usd === null ? NONE : `$${usd.toFixed(2)}`;
}

function minutesText(ms: number | null): string {
  return ms === null ? NONE : `${Math.round(ms / 60_000)} 分`;
}

function periodText(period: {
  readonly since: string | undefined;
  readonly until: string | undefined;
}): string {
  if (period.since === undefined && period.until === undefined) return "すべて";
  return `${period.since ?? "最初"} 〜 ${period.until ?? "今"}（JST）`;
}

// レビューの数字の行。指摘の印の見出しは、画面と `afkctl show` と同じ表示名を使う(`REVIEW_FINDING_LABEL_TEXT`)。
function reviewRows(reviews: Metrics["reviews"]): Row[] {
  return [
    row(REVIEW_METRIC_LABELS.count, String(reviews.count)),
    part("コードを動かした", String(reviews.executedCount)),
    part("読むだけ", String(reviews.readOnlyCount)),
    row(
      REVIEW_METRIC_LABELS.costUsdPerReview,
      usdText(reviews.costUsdPerReview),
    ),
    part("コードを動かした", usdText(reviews.costUsdPerExecutedReview)),
    part("読むだけ", usdText(reviews.costUsdPerReadOnlyReview)),
    row(
      REVIEW_METRIC_LABELS.activeMsPerReview,
      minutesText(reviews.activeMsPerReview),
    ),
    row(REVIEW_METRIC_LABELS.findingTotal, String(reviews.findingTotal)),
    ...REVIEW_FINDING_LABELS.map((label) =>
      part(
        REVIEW_FINDING_LABEL_TEXT[label],
        String(reviews.findingCounts[label]),
      ),
    ),
    row(
      REVIEW_METRIC_LABELS.withoutFindings,
      ratioText(reviews.withoutFindings),
    ),
    row(reviewWithMustLabel(), ratioText(reviews.withMust)),
    row(
      REVIEW_METRIC_LABELS.findingHandedOffCount,
      String(reviews.findingOutcomes.handedOffCount),
    ),
  ];
}

function sum(values: readonly number[]): number {
  return values.reduce((total, value) => total + value, 0);
}

// 元の項目に渡した指摘の、印ごとの、結果ごとの件数の表。最後の行と最後の列は、合計である。
// 結果の見出しは、画面の指摘の横の印と同じ名前を使う(`FINDING_OUTCOME_LABELS`)。
function findingOutcomeTable(
  outcomes: Metrics["reviews"]["findingOutcomes"],
  env: RenderEnv,
): string[] {
  const header = [
    "指摘の印",
    ...FINDING_OUTCOMES.map((outcome) => FINDING_OUTCOME_LABELS[outcome]),
    "計",
  ];
  const byLabel = REVIEW_FINDING_LABELS.map((label) => {
    const counts = FINDING_OUTCOMES.map(
      (outcome) => outcomes.countsByLabel[label][outcome],
    );
    return [REVIEW_FINDING_LABEL_TEXT[label], ...counts, sum(counts)];
  });
  const totals = [
    "計",
    ...FINDING_OUTCOMES.map((outcome) => outcomes.counts[outcome]),
    outcomes.handedOffCount,
  ];
  return formatTable(
    [
      { cells: header.map((text) => ({ text, paint: env.style.dim })) },
      ...[...byLabel, totals].map((cells) => ({
        cells: cells.map((cell) => ({ text: String(cell) })),
      })),
    ],
    {
      align: header.map((_, column) => (column === 0 ? "left" : "right")),
      flex: 0,
      indent: "",
      // 幅は、日本語の見出しを含めても、80桁に収まる。端末に合わせて切らない。
      width: undefined,
    },
  );
}

// 区分の表は、割合を「分子 / 分母」と書く。区分の件数は少なく、百分率にすると、小さな分母の割合を大きく見せるため。
// 分母が 0 でも「0 / 0」と書き、その区分に数える対象がなかったことを見せる(`renderMetricsSeries` と同じ)。
type PullRequestGroup =
  Metrics["byChange"]["pullRequests"]["bySize"]["under_50"];
type ReviewGroup = Metrics["byChange"]["reviews"]["bySize"]["under_50"];

// 区分の表を作る。見出しの行は薄くし、数字の列は右に寄せる。幅は、日本語の見出しを含めても、80桁に収まる。端末に合わせて切らない。
function groupTable(
  header: readonly string[],
  rows: readonly (readonly string[])[],
  env: RenderEnv,
): string[] {
  return formatTable(
    [
      { cells: header.map((text) => ({ text, paint: env.style.dim })) },
      ...rows.map((cells) => ({ cells: cells.map((text) => ({ text })) })),
    ],
    {
      align: header.map((_, column) => (column === 0 ? "left" : "right")),
      flex: 0,
      indent: "",
      width: undefined,
    },
  );
}

// PR の区分の1行。
function pullRequestGroupRow(label: string, group: PullRequestGroup): string[] {
  return [
    label,
    String(group.pullRequestCount),
    String(group.mergedCount),
    fractionText(group.mergedUntouched),
    fractionText(group.laterDefects),
  ];
}

// PR の区分の見出しの、先頭の列を除く部分。見出しは縮めてあり、対応は docs/guide/metrics.md の「変更の大きさと印ごとの数字」にある。
const PULL_REQUEST_GROUP_HEADER = [
  "PR",
  "マージ",
  "人の手を入れずに",
  "不具合",
];

// PR を、変更の大きさで分けた表。要約のない PR も、1つの行にする。区分に PR がなくても、行は残す。
function pullRequestSizeTable(
  bySize: Metrics["byChange"]["pullRequests"]["bySize"],
  env: RenderEnv,
): string[] {
  return groupTable(
    [CHANGE_TABLE_TITLES.pullRequestSize, ...PULL_REQUEST_GROUP_HEADER],
    CHANGE_SIZE_KEYS.map((key) =>
      pullRequestGroupRow(CHANGE_SIZE_LABELS[key], bySize[key]),
    ),
    env,
  );
}

// PR を、人の確認が要る変更の印で分けた表。印の種類の行は、「あり」の下に、頭に印を付けて並べる。
// 種類の行は、PR のない種類を省く。印が複数の種類に当たった PR は、それぞれの種類の行に入る。
function pullRequestFlagTable(
  pullRequests: Metrics["byChange"]["pullRequests"],
  env: RenderEnv,
): string[] {
  const kinds = CHANGE_FLAG_KINDS.flatMap((kind) =>
    pullRequests.byFlagKind[kind].pullRequestCount === 0
      ? []
      : [
          pullRequestGroupRow(
            `${KIND_MARK}${CHANGE_FLAG_KIND_LABELS[kind]}`,
            pullRequests.byFlagKind[kind],
          ),
        ],
  );
  return groupTable(
    [CHANGE_TABLE_TITLES.pullRequestFlag, ...PULL_REQUEST_GROUP_HEADER],
    CHANGE_FLAG_GROUP_KEYS.flatMap((key) => [
      pullRequestGroupRow(
        CHANGE_FLAG_GROUP_LABELS[key],
        pullRequests.byFlag[key],
      ),
      ...(key === "flagged" ? kinds : []),
    ]),
    env,
  );
}

// PR を、危険度で分けた表。記録のない PR も、1つの行にする。区分に PR がなくても、行は残す。
function pullRequestRiskTable(
  byRisk: Metrics["byChange"]["pullRequests"]["byRisk"],
  env: RenderEnv,
): string[] {
  return groupTable(
    [CHANGE_TABLE_TITLES.pullRequestRisk, ...PULL_REQUEST_GROUP_HEADER],
    CHANGE_RISK_KEYS.map((key) =>
      pullRequestGroupRow(CHANGE_RISK_LABELS[key], byRisk[key]),
    ),
    env,
  );
}

// レビューの区分の1行。レビュー1回あたりの指摘の件数は、指摘について何か言えるレビューの数で割る。
function reviewGroupRow(label: string, group: ReviewGroup): string[] {
  return [
    label,
    String(group.count),
    usdText(group.costUsdPerReview),
    group.findingReviewCount === 0
      ? NONE
      : (group.findingTotal / group.findingReviewCount).toFixed(1),
    fractionText(group.withMust),
  ];
}

// レビューを、レビューした PR の変更の大きさで分けた表。要約のないレビューも、1つの行にする。
function reviewSizeTable(
  bySize: Metrics["byChange"]["reviews"]["bySize"],
  env: RenderEnv,
): string[] {
  return groupTable(
    [
      CHANGE_TABLE_TITLES.reviewSize,
      "回数",
      "費用",
      "指摘/回",
      `${REVIEW_FINDING_LABEL_TEXT.must} あり`,
    ],
    CHANGE_SIZE_KEYS.map((key) =>
      reviewGroupRow(CHANGE_SIZE_LABELS[key], bySize[key]),
    ),
    env,
  );
}

// 見出しと値の行を、値の始まりをそろえて並べる。見出しの幅は、全角の字を2として数える。
// 内訳の行(`part`)は、字下げしてあるので、見出しを薄くしない。
function alignedRows(rows: readonly Row[], env: RenderEnv): string[] {
  const width = Math.max(...rows.map((line) => displayWidth(line.label)));
  return rows.map((line) => {
    const pad = " ".repeat(width - displayWidth(line.label) + GAP);
    const label = line.part ? line.label : env.style.dim(line.label);
    return `${label}${pad}${line.value}`;
  });
}

// PR 前のレビューの数字の行。理由ごとの件数は、1件以上ある理由だけを、結果の直後に並べる。0件の理由は、`--json` が返す。
// 指摘の印の見出しは、PR のレビューの行と同じ表示名を使う(`REVIEW_FINDING_LABEL_TEXT`)。
function prePrReviewRows(prePr: Metrics["prePrReviews"]): Row[] {
  const { outcomeCounts, failureReasonCounts, skipReasonCounts } = prePr;
  return [
    row(PRE_PR_REVIEW_METRIC_LABELS.reviewed, String(outcomeCounts.reviewed)),
    row(PRE_PR_REVIEW_METRIC_LABELS.failed, String(outcomeCounts.failed)),
    ...PRE_PR_FAILURE_REASONS.flatMap((reason) =>
      failureReasonCounts[reason] === 0
        ? []
        : [
            part(
              prePrReasonRowLabel("failed", reason),
              String(failureReasonCounts[reason]),
            ),
          ],
    ),
    row(PRE_PR_REVIEW_METRIC_LABELS.skipped, String(outcomeCounts.skipped)),
    ...PRE_PR_SKIP_REASONS.flatMap((reason) =>
      skipReasonCounts[reason] === 0
        ? []
        : [
            part(
              prePrReasonRowLabel("skipped", reason),
              String(skipReasonCounts[reason]),
            ),
          ],
    ),
    row(
      PRE_PR_REVIEW_METRIC_LABELS.costUsdPerReview,
      usdText(prePr.costUsdPerReview),
    ),
    row(PRE_PR_REVIEW_METRIC_LABELS.findingTotal, String(prePr.findingTotal)),
    ...REVIEW_FINDING_LABELS.map((label) =>
      part(prePrReviewFindingLabel(label), String(prePr.findingCounts[label])),
    ),
    row(
      PRE_PR_REVIEW_METRIC_LABELS.withoutFindings,
      ratioText(prePr.withoutFindings),
    ),
    row(prePrReviewWithMustLabel(), ratioText(prePr.withMust)),
  ];
}

// PR を、PR 前のレビューの結果で分けた表。区分に PR がなくても、3つの行は残す。
function prePrResultTable(
  byResult: Metrics["prePrReviews"]["byResult"],
  env: RenderEnv,
): string[] {
  return groupTable(
    [CHANGE_TABLE_TITLES.prePrResult, ...PULL_REQUEST_GROUP_HEADER],
    PRE_PR_RESULT_KEYS.map((key) =>
      pullRequestGroupRow(PRE_PR_RESULT_LABELS[key], byResult[key]),
    ),
    env,
  );
}

// PR 前と PR 後のレビューが、`must` を見たかの、2×2の表。最後の行と最後の列は、合計である。
// 行が PR 前、列が PR 後。左下の「PR 前は見なかったが、PR 後は見た」が、PR 前のレビューの見逃しである。
function prePrAgreementTable(
  agreement: Metrics["prePrReviews"]["agreement"],
  env: RenderEnv,
): string[] {
  const must = REVIEW_FINDING_LABEL_TEXT.must;
  const preYes = agreement.bothMust + agreement.preOnlyMust;
  const preNo = agreement.postOnlyMust + agreement.neitherMust;
  const lines: readonly (readonly (string | number)[])[] = [
    [`PR 前 ${must} あり`, agreement.bothMust, agreement.preOnlyMust, preYes],
    [
      `PR 前 ${must} なし`,
      agreement.postOnlyMust,
      agreement.neitherMust,
      preNo,
    ],
    [
      "計",
      agreement.bothMust + agreement.postOnlyMust,
      agreement.preOnlyMust + agreement.neitherMust,
      agreement.pairCount,
    ],
  ];
  return groupTable(
    [PRE_PR_AGREEMENT_TITLE, `PR 後 ${must} あり`, `PR 後 ${must} なし`, "計"],
    lines.map((cells) => cells.map(String)),
    env,
  );
}

// モデルの名前の幅の上限。これを超える名前は、「…」で切る。表の幅を、80桁に収めるため。
const MODEL_NAME_WIDTH = 40;

// モデルごとの呼び出しの節。表の代わりに出す文は、表に出す行がないときだけである。上限を超えたモデルは、最後の1行にまとめて出す。
// 名前は、送り手が書いた値なので、1行にして切る。数字の列は右に寄せる。
function modelCallLines(
  calls: Metrics["modelCalls"],
  env: RenderEnv,
): string[] {
  const title = env.style.dim(MODEL_CALL_TEXT.title);
  if (calls.models.length === 0)
    return [title, modelCallEmptyText(calls.launches)];
  return [
    title,
    ...groupTable(
      [
        MODEL_CALL_TEXT.model,
        MODEL_CALL_TEXT.requests,
        MODEL_CALL_TEXT.failures,
        MODEL_CALL_TEXT.costUsd,
      ],
      [
        ...calls.models.map((model) => [
          model.model === null
            ? MODEL_CALL_TEXT.unnamed
            : excerpt(model.model, MODEL_NAME_WIDTH),
          String(model.requests),
          String(model.failures),
          usdText(model.costUsd),
        ]),
        // 上限を超えたモデルは、最後の1行にまとめてある。
        ...(calls.others === null
          ? []
          : [
              [
                modelCallOthersLabel(calls.others.models),
                String(calls.others.requests),
                String(calls.others.failures),
                usdText(calls.others.costUsd),
              ],
            ]),
      ],
      env,
    ),
    modelCallCoverageText(calls.launches, calls.launchesWithRecords),
  ];
}

/**
 * 期間の数字を、見出しと値の2列の表にする。
 *
 * 見出しの幅は、全角の字を2として数え、値の始まりをそろえる。
 * 出せない数字は「—」にする。
 * 表の下に、次の表を続ける。表の前は空行である。
 * - 元の項目に渡した指摘の結果を、印ごとにした表
 * - PR を、変更の大きさで分けた表と、人の確認が要る変更の印で分けた表と、危険度で分けた表
 * - レビューを、レビューした PR の変更の大きさで分けた表
 * - PR 前のレビューの数字と、PR を結果で分けた表と、PR 前と PR 後のレビューの突き合わせ
 * - モデルごとの呼び出しの表と、記録が届いた起動の数。表に出す行がなければ、表の代わりに1文を出す
 * 区分の表は、割合を「分子 / 分母」と書く。印の種類の行は、PR のない種類を省く。大きさと危険度の行は、PR がなくても残す。
 * 区分の人の修正依頼の合計(`humanChangeRequestTotal`)は、幅が足りないので表に出さない。`--json` が返す。
 * 確かめのための数(`humanCommitTotal`、`humanChangeRequestTotal`、`findingRevisionTotal`、`humanInputTotal`、`uncountedMergeCount`)は出さない。`--json` が返す。
 *
 * @param metrics 期間の数字。
 * @param period 指定された日付。1行目に出す。サーバーが、暦にある日付と確かめたものだけが入る。
 * @param env 端末の状態。
 * @returns 出力する行。
 */
export function renderMetrics(
  metrics: Metrics,
  period: {
    readonly since: string | undefined;
    readonly until: string | undefined;
  },
  env: RenderEnv,
): string[] {
  const rows: Row[] = [
    row("期間", periodText(period)),
    row(METRIC_LABELS.pullRequestCount, String(metrics.pullRequestCount)),
    part(METRIC_LABELS.mergedCount, String(metrics.mergedCount)),
    part(METRIC_LABELS.closedCount, String(metrics.closedCount)),
    // `unset` は人が選んだ理由ではなく、`CLOSE_REASONS` にないので、並びの後に別の行として足す。
    ...CLOSE_REASONS.map((reason) =>
      part(
        closeReasonRowLabel(CLOSE_REASON_LABELS[reason]),
        String(metrics.closeReasonCounts[reason]),
      ),
    ),
    part(
      closeReasonRowLabel(CLOSE_REASON_UNSET_LABEL),
      String(metrics.closeReasonCounts.unset),
    ),
    // 主な指標。人がコミットも修正依頼も足さずにマージした割合を、人のコミットだけで数える割合の上に置く。
    row(METRIC_LABELS.mergedUntouched, ratioText(metrics.mergedUntouched)),
    row(
      METRIC_LABELS.mergedWithoutHumanCommits,
      ratioText(metrics.mergedWithoutHumanCommits),
    ),
    row(
      METRIC_LABELS.postMergeCiFailures,
      ratioText(metrics.postMergeCiFailures),
    ),
    row(METRIC_LABELS.laterDefects, ratioText(metrics.laterDefects)),
    row(
      METRIC_LABELS.averageFixCount,
      metrics.averageFixCount === null
        ? NONE
        : metrics.averageFixCount.toFixed(1),
    ),
    row(METRIC_LABELS.stoppedRuns, ratioText(metrics.stoppedRuns)),
    row(METRIC_LABELS.retryCount, String(metrics.retryCount)),
    row(
      METRIC_LABELS.medianMsToPullRequest,
      minutesText(metrics.medianMsToPullRequest),
    ),
    row(METRIC_LABELS.medianMsInReview, minutesText(metrics.medianMsInReview)),
    row(METRIC_LABELS.costUsdPerMerge, usdText(metrics.costUsdPerMerge)),
    row(METRIC_LABELS.activeMsPerMerge, minutesText(metrics.activeMsPerMerge)),
    ...reviewRows(metrics.reviews),
  ];
  return [
    ...alignedRows(rows, env),
    "",
    ...findingOutcomeTable(metrics.reviews.findingOutcomes, env),
    "",
    ...pullRequestSizeTable(metrics.byChange.pullRequests.bySize, env),
    "",
    ...pullRequestFlagTable(metrics.byChange.pullRequests, env),
    "",
    ...pullRequestRiskTable(metrics.byChange.pullRequests.byRisk, env),
    "",
    ...reviewSizeTable(metrics.byChange.reviews.bySize, env),
    "",
    env.style.dim(PRE_PR_REVIEW_LABEL),
    ...alignedRows(prePrReviewRows(metrics.prePrReviews), env),
    "",
    ...prePrResultTable(metrics.prePrReviews.byResult, env),
    "",
    ...prePrAgreementTable(metrics.prePrReviews.agreement, env),
    "",
    ...modelCallLines(metrics.modelCalls, env),
  ];
}

// 割合の分子と分母を、そのまま書く。分母が 0 でも「0 / 0」と書き、その区切りに数える対象がなかったことを見せる。
function fractionText({
  numerator,
  denominator,
}: Metrics["stoppedRuns"]): string {
  return `${numerator} / ${denominator}`;
}

/**
 * 区切った期間の数字を、区切りごとの1行の表にする。
 *
 * 行は古い順に並べる。数字は、期間の数字(`renderMetrics`)と同じ意味で、同じ見出しを使う。
 * 割合は「分子 / 分母」と書く。出せない費用は「—」にする。
 * 見出しは縮めてあり、期間は切らない。端末の幅が足りなければ、折り返しを端末に任せる。
 *
 * @param series 区切った期間の数字。
 * @param env 端末の状態。
 * @returns 出力する行。1行目は見出し。
 */
export function renderMetricsSeries(
  series: MetricsSeries,
  env: RenderEnv,
): string[] {
  // 見出しは、80桁の端末に収まるよう、期間の数字(`renderMetrics`)の見出しを縮めたものにする。対応は docs/guide/metrics.md の「区切りごとの数字」にある。
  const header = [
    "期間",
    "PR",
    "マージ",
    "人の手を入れずに",
    "止まった",
    "費用",
  ];
  return formatTable(
    [
      { cells: header.map((text) => ({ text, paint: env.style.dim })) },
      ...series.buckets.map((bucket) => ({
        cells: [
          {
            // 1日の区切りは、始まりの日だけで足りる。
            text:
              series.by === "day"
                ? bucket.since
                : `${bucket.since} 〜 ${bucket.until}`,
          },
          { text: String(bucket.metrics.pullRequestCount) },
          { text: String(bucket.metrics.mergedCount) },
          { text: fractionText(bucket.metrics.mergedUntouched) },
          { text: fractionText(bucket.metrics.stoppedRuns) },
          { text: usdText(bucket.metrics.costUsdPerMerge) },
        ],
      })),
    ],
    {
      align: ["left", "right", "right", "right", "right", "right"],
      flex: 0,
      indent: "",
      // 端末の幅に合わせて切らない。期間の列を切ると、行を見分けられなくなる。端末が狭いときは、折り返しを端末に任せる。
      width: undefined,
    },
  );
}

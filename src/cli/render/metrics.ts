import type { RenderEnv } from "@/cli/context";
import { displayWidth, excerpt, padEnd } from "@/cli/lib/text";
import { formatTable } from "@/cli/table";
import type { Metrics, MetricsSeries } from "@/shared/api-types";
import { CLOSE_REASON_LABELS, CLOSE_REASONS } from "@/shared/close-reason-text";
import { formatUsd } from "@/shared/duration";
import {
  FINDING_OUTCOME_LABELS,
  FINDING_OUTCOMES,
} from "@/shared/finding-fix-text";
import {
  ASPECT_ROWS,
  ASPECT_TEXT,
  aspectAuditCountText,
  aspectDroppedLines,
  AUDIT_COVERAGE_TEXT,
  CHANGE_FLAG_GROUP_KEYS,
  CHANGE_FLAG_GROUP_LABELS,
  CHANGE_FLAG_KIND_LABELS,
  CHANGE_FLAG_KINDS,
  CHANGE_SIZE_KEYS,
  CHANGE_SIZE_LABELS,
  CHANGE_TABLE_TITLES,
  CLOSE_REASON_UNSET_LABEL,
  closeReasonRowLabel,
  FAILURE_COUNTS,
  FAILURE_TEXT,
  type FailureCountId,
  failureEmptyText,
  type FailureRow,
  internalErrorRows,
  METRIC_LABELS,
  METRIC_NONE_TEXT,
  MODEL_CALL_TEXT,
  modelCallCoverageText,
  modelCallEmptyText,
  modelCallOthersLabel,
  NO_RECORDING_TEXT,
  PRE_PR_FAILURE_REASONS,
  PRE_PR_RESULT_KEYS,
  PRE_PR_RESULT_LABELS,
  PRE_PR_REVIEW_METRIC_LABELS,
  PRE_PR_SKIP_REASONS,
  prePrReasonRowLabel,
  prePrReviewFindingLabel,
  prePrReviewWithMustLabel,
  type RecordedCount,
  recordedCountParts,
  recordedCountText,
  recordingNote,
  REVIEW_METRIC_LABELS,
  reviewWithMustLabel,
  SPENDING_KEYS,
  SPENDING_TEXT,
  stopReasonRows,
} from "@/shared/metrics-text";
import { PRE_PR_REVIEW_LABEL } from "@/shared/pre-pr-review-text";
import {
  mustDepthRows,
  REVIEW_FINDING_LABEL_TEXT,
  REVIEW_FINDING_LABELS,
} from "@/shared/review-report-text";

// 出せない数字の印。
const NONE = METRIC_NONE_TEXT;

// 後から足した欄を返さない古いサーバーのときに、表の代わりに出す文。
const OLD_SERVER_TEXT =
  "サーバーが古いバージョンのため、表示できません。サーバーを再起動してください。";

// 見出しと値の間の、最も短い空白の数。
const GAP = 2;

// 見出しの下の、行の字下げと、内訳の行の字下げ。
const INDENT = "  ";
const PART_INDENT = "    ";

// PR 前と PR 後のレビューの、2×2の表の見出し。括弧の中は、数えるものを言う(`CHANGE_TABLE_TITLES`)。
const PRE_PR_AGREEMENT_TITLE = "PR 前と PR 後のレビュー（PR）";

// 区分の表で、印の種類の行の頭に付ける印。表のセルは、前後の空白を除くので、空白で字下げできない。
const KIND_MARK = "・";

// 値を、桁をそろえて並べるための部品。数(`main`)は右に寄せ、単位(`unit`)は数の後ろにそろえ、補足(`detail`)は薄く後ろに続ける。
type Value = {
  readonly main: string;
  readonly unit: string;
  readonly detail: string;
};

type Row = {
  readonly label: string;
  readonly value: Value;
  /** 内訳の行か。字下げを深くする。 */
  readonly part: boolean;
};

function row(label: string, value: Value): Row {
  return { label, value, part: false };
}

function part(label: string, value: Value): Row {
  return { label, value, part: true };
}

const NONE_VALUE: Value = { main: NONE, unit: "", detail: "" };

function countValue(count: number): Value {
  return { main: String(count), unit: "", detail: "" };
}

// 割合は、百分率を数にし、「（分子 / 分母）」を補足にする。分母が 0 なら、出せない数字の印にする。
function ratioValue({ numerator, denominator }: Metrics["stoppedRuns"]): Value {
  return denominator === 0
    ? NONE_VALUE
    : {
        main: String(Math.round((numerator / denominator) * 100)),
        unit: "%",
        detail: `（${numerator} / ${denominator}）`,
      };
}

function usdText(usd: number | null): string {
  return usd === null ? NONE : formatUsd(usd);
}

function usdValue(usd: number | null): Value {
  return { main: usdText(usd), unit: "", detail: "" };
}

function minutesValue(ms: number | null): Value {
  return ms === null
    ? NONE_VALUE
    : { main: String(Math.round(ms / 60_000)), unit: "分", detail: "" };
}

function periodText(period: {
  readonly since: string | undefined;
  readonly until: string | undefined;
}): string {
  if (period.since === undefined && period.until === undefined) return "すべて";
  return `${period.since ?? "最初"} 〜 ${period.until ?? "今"}（JST）`;
}

// `must` の件数の内訳の行。確かめた深さごとに並べる。
function mustDepthParts(
  counts: Metrics["reviews"]["mustDepthCounts"],
  prePr: boolean,
): Row[] {
  return mustDepthRows(counts, prePr).map(({ label, count }) =>
    part(prePr ? `PR 前の ${label}の指摘` : label, countValue(count)),
  );
}

// レビューの数字の行。指摘の印の見出しは、画面と `afktory show` と同じ表示名を使う(`REVIEW_FINDING_LABEL_TEXT`)。
function reviewRows(reviews: Metrics["reviews"]): Row[] {
  return [
    row(REVIEW_METRIC_LABELS.count, countValue(reviews.count)),
    part("コードを動かした", countValue(reviews.executedCount)),
    part("読むだけ", countValue(reviews.readOnlyCount)),
    row(
      REVIEW_METRIC_LABELS.costUsdPerReview,
      usdValue(reviews.costUsdPerReview),
    ),
    part("コードを動かした", usdValue(reviews.costUsdPerExecutedReview)),
    part("読むだけ", usdValue(reviews.costUsdPerReadOnlyReview)),
    row(
      REVIEW_METRIC_LABELS.activeMsPerReview,
      minutesValue(reviews.activeMsPerReview),
    ),
    row(REVIEW_METRIC_LABELS.findingTotal, countValue(reviews.findingTotal)),
    ...REVIEW_FINDING_LABELS.flatMap((label) => [
      part(
        REVIEW_FINDING_LABEL_TEXT[label],
        countValue(reviews.findingCounts[label]),
      ),
      ...(label === "must"
        ? mustDepthParts(reviews.mustDepthCounts, false)
        : []),
    ]),
    row(
      REVIEW_METRIC_LABELS.withoutFindings,
      ratioValue(reviews.withoutFindings),
    ),
    row(reviewWithMustLabel(), ratioValue(reviews.withMust)),
    row(
      REVIEW_METRIC_LABELS.findingHandedOffCount,
      countValue(reviews.findingOutcomes.handedOffCount),
    ),
  ];
}

function sum(values: readonly number[]): number {
  return values.reduce((total, value) => total + value, 0);
}

// 元のタスクに渡した指摘の、印ごとの、結果ごとの件数の表。最後の行と最後の列は、合計である。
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
  return groupTable(
    header,
    [...byLabel, totals].map((cells) => cells.map(String)),
    env,
  );
}

// 区分の表は、割合を「分子 / 分母」と書く。区分の件数は少なく、百分率にすると、小さな分母の割合を大きく見せるため。
// 分母が 0 でも「0 / 0」と書き、その区分に数える対象がなかったことを見せる(`renderMetricsSeries` と同じ)。
type PullRequestGroup =
  Metrics["byChange"]["pullRequests"]["bySize"]["under_50"];
type ReviewGroup = Metrics["byChange"]["reviews"]["bySize"]["under_50"];

// 数が全部 0 か、出せない行か。区分が見えるよう、消さずに薄くする。先頭の、名前の列(`nameColumns` 個)と、空のセルは、数のない列なので見ない。
function isEmptyRow(cells: readonly string[], nameColumns: number): boolean {
  return cells
    .slice(nameColumns)
    .every(
      (text) =>
        text === "" || text === "0" || text === "0 / 0" || text === NONE,
    );
}

// 区分の表を作る。見出しの行は薄くし、先頭の名前の列(`nameColumns` 個)は左に、数字の列は右に寄せる。数が全部 0 の行は、薄くする。
// 幅は、日本語の見出しを含めても、80桁に収まる。端末に合わせて切らない。
function groupTable(
  header: readonly string[],
  rows: readonly (readonly string[])[],
  env: RenderEnv,
  nameColumns = 1,
): string[] {
  return formatTable(
    [
      { cells: header.map((text) => ({ text, paint: env.style.dim })) },
      ...rows.map((cells) => ({
        cells: cells.map((text) => ({
          text,
          paint: isEmptyRow(cells, nameColumns) ? env.style.dim : undefined,
        })),
      })),
    ],
    {
      align: header.map((_, column) =>
        column < nameColumns ? "left" : "right",
      ),
      flex: 0,
      indent: INDENT,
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

// PR の区分の見出しの、先頭の列を除く部分。見出しは縮めてあり、対応は docs/reference/metrics.md の「変更の大きさと、注意が必要な変更ごとの数字」にある。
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

// PR を、注意が必要な変更の印で分けた表。印の種類の行は、「あり」の下に、頭に印を付けて並べる。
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

// 値の桁をそろえるための幅。見出しの列、数の列、単位の列の幅である。
type ColumnWidths = {
  readonly label: number;
  readonly main: number;
  readonly unit: number;
};

function labelOf(line: Row): string {
  return `${line.part ? PART_INDENT : INDENT}${line.label}`;
}

function columnsOf(rows: readonly Row[]): ColumnWidths {
  const widest = (pick: (line: Row) => string) =>
    Math.max(0, ...rows.map((line) => displayWidth(pick(line))));
  return {
    label: widest(labelOf),
    main: widest((line) => line.value.main),
    unit: widest((line) => line.value.unit),
  };
}

// 出せない数字と、記録のない件数か。どちらも、数でないと分かるよう薄くする。
function isMissing(main: string): boolean {
  return main === NONE || main === NO_RECORDING_TEXT;
}

// 見出しと値の行を、値の桁をそろえて並べる。見出しは薄くする。
// 数は右に寄せ、単位(%、分)は数の後ろにそろえるので、桁が縦に並ぶ。割合の補足は、薄くして続ける。
function valueRows(
  rows: readonly Row[],
  widths: ColumnWidths,
  env: RenderEnv,
): string[] {
  const { style } = env;
  return rows.map((line) => {
    const { main, unit, detail } = line.value;
    const indent = line.part ? PART_INDENT : INDENT;
    const gap = " ".repeat(widths.label - displayWidth(labelOf(line)) + GAP);
    const lead = " ".repeat(widths.main - displayWidth(main));
    return `${indent}${style.dim(line.label)}${gap}${lead}${isMissing(main) ? style.dim(main) : main}${padEnd(unit, widths.unit)}${detail === "" ? "" : style.dim(detail)}`.trimEnd();
  });
}

// PR 前のレビューの数字の行。理由ごとの件数は、1件以上ある理由だけを、結果の直後に並べる。0件の理由は、`--json` が返す。
// 指摘の印の見出しは、PR のレビューの行と同じ表示名を使う(`REVIEW_FINDING_LABEL_TEXT`)。
function prePrReviewRows(prePr: Metrics["prePrReviews"]): Row[] {
  const { outcomeCounts, failureReasonCounts, skipReasonCounts } = prePr;
  return [
    row(
      PRE_PR_REVIEW_METRIC_LABELS.reviewed,
      countValue(outcomeCounts.reviewed),
    ),
    row(PRE_PR_REVIEW_METRIC_LABELS.failed, countValue(outcomeCounts.failed)),
    ...PRE_PR_FAILURE_REASONS.flatMap((reason) =>
      failureReasonCounts[reason] === 0
        ? []
        : [
            part(
              prePrReasonRowLabel("failed", reason),
              countValue(failureReasonCounts[reason]),
            ),
          ],
    ),
    row(PRE_PR_REVIEW_METRIC_LABELS.skipped, countValue(outcomeCounts.skipped)),
    ...PRE_PR_SKIP_REASONS.flatMap((reason) =>
      skipReasonCounts[reason] === 0
        ? []
        : [
            part(
              prePrReasonRowLabel("skipped", reason),
              countValue(skipReasonCounts[reason]),
            ),
          ],
    ),
    row(
      PRE_PR_REVIEW_METRIC_LABELS.costUsdPerReview,
      usdValue(prePr.costUsdPerReview),
    ),
    row(
      PRE_PR_REVIEW_METRIC_LABELS.findingTotal,
      countValue(prePr.findingTotal),
    ),
    ...REVIEW_FINDING_LABELS.flatMap((label) => [
      part(
        prePrReviewFindingLabel(label),
        countValue(prePr.findingCounts[label]),
      ),
      ...(label === "must" ? mustDepthParts(prePr.mustDepthCounts, true) : []),
    ]),
    row(
      PRE_PR_REVIEW_METRIC_LABELS.withoutFindings,
      ratioValue(prePr.withoutFindings),
    ),
    row(prePrReviewWithMustLabel(), ratioValue(prePr.withMust)),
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

// レビューと監査の指摘を、観点で分けた表。「PR 前」と「PR 後」の列は、その観点を見させたレビューの数で、右の2列が、その指摘と `must` の数である。まとめ役が落とした数は、列にせず、表の前の文で出す。80桁に収めるためである。見出しの対応は、docs/reference/metrics.md の「観点ごとの数字」にある。
// 見させた回数が違う観点を、指摘の数だけで比べないように、レビューの数を並べる。
// 「どれにも当たらない」は監査だけの答えなので、レビューの列は空にする。
function aspectLines(
  { prePrReviews, dropped, reviews, audits }: Metrics["byAspect"],
  env: RenderEnv,
): string[] {
  const cells = (
    counts: Metrics["byAspect"]["reviews"],
    key: (typeof ASPECT_ROWS)[number]["key"],
  ): string[] => {
    if (key === "none") return ["", "", ""];
    const { reviews: read, findings, must } = counts[key];
    return [read, findings, must].map(String);
  };
  const table = groupTable(
    [
      ASPECT_TEXT.title,
      "PR 前",
      "指摘",
      REVIEW_FINDING_LABEL_TEXT.must,
      "PR 後",
      "指摘",
      REVIEW_FINDING_LABEL_TEXT.must,
      "監査の指摘",
    ],
    ASPECT_ROWS.map(({ key, label }) => [
      label,
      ...cells(prePrReviews, key),
      ...cells(reviews, key),
      String(audits.findings[key]),
    ]),
    env,
  );
  return [
    ...[
      ASPECT_TEXT.note,
      ...aspectDroppedLines(dropped),
      aspectAuditCountText(audits.count),
    ].map((text) => `${INDENT}${env.style.dim(text)}`),
    ...table,
  ];
}

// 監査の指摘を、レビューにその観点を見させたかで分けた表。観点の表の続きに置く。1つの表にすると、80桁に収まらないためである。
// 「対象 PR」と「対象外 PR」の列は、その観点をレビューに見させた PR と、見させていない PR の数で、右の列が、その PR の指摘の数である。見させる機会の数を知らずに、指摘の数だけを比べないためである。
// 「どれにも当たらない」と「記録なし」の指摘は、観点を持たないので、行にしない。
function auditCoverageLines(
  audits: Metrics["byAspect"]["audits"],
  env: RenderEnv,
): string[] {
  // 欄を持たない古いサーバーの応答では undefined である。
  const coverage = audits.coverage ?? null;
  if (coverage === null) {
    return [AUDIT_COVERAGE_TEXT.title, OLD_SERVER_TEXT].map(
      (text) => `${INDENT}${text}`,
    );
  }
  return [
    ...AUDIT_COVERAGE_TEXT.notes.map(
      (text) => `${INDENT}${env.style.dim(text)}`,
    ),
    ...groupTable(
      [
        AUDIT_COVERAGE_TEXT.title,
        AUDIT_COVERAGE_TEXT.asked,
        AUDIT_COVERAGE_TEXT.findings,
        AUDIT_COVERAGE_TEXT.missed,
        AUDIT_COVERAGE_TEXT.notAsked,
        AUDIT_COVERAGE_TEXT.findings,
        AUDIT_COVERAGE_TEXT.unknown,
      ],
      ASPECT_ROWS.flatMap(({ key, label }) => {
        if (key === "none" || key === "unrecorded") return [];
        const { asked, notAsked, unknown } = coverage[key];
        return [
          [
            label,
            ...[
              asked.pullRequests,
              asked.findings,
              asked.missed,
              notAsked.pullRequests,
              notAsked.findings,
              unknown.findings,
            ].map(String),
          ],
        ];
      }),
      env,
    ),
  ];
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
const MODEL_NAME_WIDTH = 35;

// effort の幅の上限。理由は、モデルの名前と同じである。
const EFFORT_WIDTH = 10;

// モデルごとの呼び出しの節。行は、モデルと effort の組ごとである。表の代わりに出す文は、表に出す行がないときと、古いサーバーのときだけである。上限を超えた組は、最後の1行にまとめて出す。
// モデルと effort の名前は、送り手が書いた値なので、1行にして切る。数字の列は右に寄せる。
function modelCallLines(
  calls: Metrics["modelCalls"],
  env: RenderEnv,
): string[] {
  // 欄を持たない古いサーバーの応答では undefined である。
  const byEffort = calls.byEffort ?? null;
  if (byEffort === null) return [`${INDENT}${OLD_SERVER_TEXT}`];
  const { rows, others } = byEffort;
  if (rows.length === 0) {
    return [`${INDENT}${modelCallEmptyText(calls.launches)}`];
  }
  return [
    ...groupTable(
      [
        MODEL_CALL_TEXT.model,
        MODEL_CALL_TEXT.effort,
        MODEL_CALL_TEXT.requests,
        MODEL_CALL_TEXT.failures,
        MODEL_CALL_TEXT.costUsd,
      ],
      [
        ...rows.map((row) => [
          row.model === null
            ? MODEL_CALL_TEXT.unnamed
            : excerpt(row.model, MODEL_NAME_WIDTH),
          row.effort === null
            ? MODEL_CALL_TEXT.effortUnrecorded
            : excerpt(row.effort, EFFORT_WIDTH),
          String(row.requests),
          String(row.failures),
          usdText(row.costUsd),
        ]),
        // 上限を超えた組は、最後の1行にまとめてある。effort は1つに決まらないので、出さない。
        ...(others === null
          ? []
          : [
              [
                modelCallOthersLabel(others.groups),
                NONE,
                String(others.requests),
                String(others.failures),
                usdText(others.costUsd),
              ],
            ]),
      ],
      env,
      // モデルと effort の2列が、名前である。
      2,
    ),
    `${INDENT}${modelCallCoverageText(calls.launches, calls.launchesWithRecords)}`,
  ];
}

// 差し戻しの節の言葉。`afktory metrics` だけが出す。画面の「統計」は、差し戻しを出さない。
const SEND_BACK_TEXT = {
  title: "差し戻し",
  gateRoute: "文書のやり直し",
  count: "件数",
  gateArrivals: "門に着いた回数",
  reviewRoute: "PR の確認待ちから",
  pullRequests: "確認待ちになった PR",
  changeRequests: "修正依頼",
  pullRequestRedos: "PR を閉じてやり直し",
} as const;

// 文書のやり直しの、戻り元の門と戻り先の名前。
const GATE_REDO_ROUTE_LABELS = {
  requirements_gate_to_requirements: "要件の門 → 要件",
  design_gate_to_design: "設計の門 → 設計",
  design_gate_to_requirements: "設計の門 → 要件",
} as const satisfies Record<keyof Metrics["sendBacks"]["gateRedos"], string>;

// 修正依頼の中身の種別の名前。ファクトリーが並べた種別には、そう書く。人が出したものと分けて読むため。
const CHANGE_REQUEST_KIND_LABELS = {
  screen: "画面と端末で打った依頼",
  conflict: "衝突の解消",
  auto_conflict: "衝突の解消（ファクトリー）",
  auto_ci: "CI の修正（ファクトリー）",
  review_comment: "差分のコメント",
  review: "レビューの本文",
  issue_comment: "会話のコメント",
  review_finding: "レビューの指摘（ファクトリー）",
  delegated: "MCP からの依頼",
  delegated_conflict: "衝突の解消（MCP）",
} as const satisfies Record<
  keyof Metrics["sendBacks"]["changeRequests"]["byKind"],
  string
>;

// 差し戻しの節。文書のやり直しの表と、PR の確認待ちからの戻りの表を出す。
// 内訳の行は、0件でも残して薄くする。どの区分に戻りがないかも、読めるようにするため。
// 内訳の行の分母の列は空にする。分母は、戻り方の行と同じである。
function sendBackLines(
  sendBacks: Metrics["sendBacks"],
  env: RenderEnv,
): string[] {
  const { gateRedos, changeRequests, pullRequestRedos } = sendBacks;
  const routes = [
    "requirements_gate_to_requirements",
    "design_gate_to_design",
    "design_gate_to_requirements",
  ] as const;
  const kinds = [
    "screen",
    "conflict",
    "auto_conflict",
    "auto_ci",
    "review_comment",
    "review",
    "issue_comment",
    "review_finding",
    "delegated",
    "delegated_conflict",
  ] as const;
  return [
    ...groupTable(
      [
        SEND_BACK_TEXT.gateRoute,
        SEND_BACK_TEXT.count,
        SEND_BACK_TEXT.gateArrivals,
      ],
      routes.map((route) => [
        GATE_REDO_ROUTE_LABELS[route],
        String(gateRedos[route].count),
        String(gateRedos[route].gateArrivals),
      ]),
      env,
    ),
    "",
    ...groupTable(
      [
        SEND_BACK_TEXT.reviewRoute,
        SEND_BACK_TEXT.count,
        SEND_BACK_TEXT.pullRequests,
      ],
      [
        [
          SEND_BACK_TEXT.changeRequests,
          String(changeRequests.count),
          String(changeRequests.pullRequests),
        ],
        ...kinds.map((kind) => [
          `${KIND_MARK}${CHANGE_REQUEST_KIND_LABELS[kind]}`,
          String(changeRequests.byKind[kind]),
          "",
        ]),
        [
          SEND_BACK_TEXT.pullRequestRedos,
          String(pullRequestRedos.count),
          String(pullRequestRedos.pullRequests),
        ],
        ...CLOSE_REASONS.map((reason) => [
          `${KIND_MARK}${CLOSE_REASON_LABELS[reason]}`,
          String(pullRequestRedos.byCloseReason[reason]),
          "",
        ]),
        [
          `${KIND_MARK}${CLOSE_REASON_UNSET_LABEL}`,
          String(pullRequestRedos.byCloseReason.unset),
          "",
        ],
      ],
      env,
    ),
  ];
}

function recordedValue(recorded: RecordedCount, now: Date): Value {
  const { amount, unit } = recordedCountParts(recorded);
  const note = recordingNote(recorded, now);
  return {
    main: amount,
    unit,
    detail: note === undefined ? "" : `（${note}）`,
  };
}

// 失敗の内訳の表。行がなければ、見出しの下に、代わりの文を出す。文は、画面の「失敗」のタブと同じである。
// 理由の文と、内部エラーの種類は長いので、端末では、その幅に収まるよう、下の行へ折る。
function failureTable(
  title: string,
  rows: readonly Pick<FailureRow, "label" | "count">[],
  emptyText: string,
  env: RenderEnv,
): string[] {
  if (rows.length === 0) {
    return [`${INDENT}${env.style.dim(title)}`, `${INDENT}${emptyText}`];
  }
  return formatTable(
    [
      {
        cells: [title, "件数"].map((text) => ({ text, paint: env.style.dim })),
      },
      ...rows.map(({ label, count }) => ({
        cells: [label, `${count}件`].map((text) => ({
          text,
          paint: count === 0 ? env.style.dim : undefined,
        })),
      })),
    ],
    {
      align: ["left", "right"],
      flex: 0,
      indent: INDENT,
      width: env.width,
      overflow: "wrap",
    },
  );
}

// 失敗の節。3つの件数と、作業の失敗か停止の理由の表と、内部エラーの場所と種類の表を出す。
function failureLines(metrics: Metrics, env: RenderEnv): string[] {
  const counts = Object.values(FAILURE_COUNTS).map(({ label, of }) =>
    row(label, recordedValue(of(metrics), env.now)),
  );
  const reasons = stopReasonRows(metrics.stopReasons.counts);
  const emptyText = ({ label, of }: (typeof FAILURE_COUNTS)[FailureCountId]) =>
    failureEmptyText(label, of(metrics).recording);
  return [
    ...valueRows(counts, columnsOf(counts), env),
    "",
    ...failureTable(
      FAILURE_TEXT.stopReasons,
      reasons.length === 0
        ? []
        : [
            ...reasons,
            {
              label: FAILURE_TEXT.awaitedInput,
              count: metrics.stopReasons.awaitedInputCount,
            },
          ],
      emptyText(FAILURE_COUNTS.stoppedRunCount),
      env,
    ),
    "",
    ...failureTable(
      FAILURE_TEXT.internalErrorGroups,
      internalErrorRows(metrics.internalErrorGroups),
      emptyText(FAILURE_COUNTS.internalErrors),
      env,
    ),
  ];
}

/**
 * 期間の数字を、意味のまとまりの節に分けて出す。
 *
 * 1行目は期間である。その下に、節を、太字の見出しと、空行で区切って並べる。
 * 節は、数字の種類で分ける。答える問いで分ける画面の統計とは、分け方が違う(`docs/ui/stats.md`)。
 * - PR: 件数、人の手を入れずにマージした割合、止まった割合、確認待ちの時間、費用
 * - マージの後: CI の失敗と、後から見つかった不具合
 * - 失敗: 作業の失敗か停止、内部エラー、予期しない停止の件数と、理由の表と、場所と種類の表
 * - 流れ: 登録から PR までの時間、直しの回数、やり直した回数、動いていた時間
 * - レビュー: 回数、費用、指摘、元のタスクに渡した指摘と、その結果の表
 * - 変更: PR を、変更の大きさ、注意が必要な変更の印、PR 前のレビューの結果で分けた表と、レビューを、変更の大きさで分けた表
 * - PR 前のレビュー: 数字と、PR 前と PR 後のレビューの突き合わせ
 * - 差し戻し: 文書のやり直しの表と、PR の確認待ちからの戻りの表。画面の統計にはない節である
 * - モデルごとの呼び出し: モデルと effort の組ごとの表と、記録が届いた起動の数。表に出す行がなければ、表の代わりに1文を出す
 *
 * 数は右に寄せ、単位(`%`、`分`)を数の後ろにそろえるので、桁が縦に並ぶ。割合の「（分子 / 分母）」は薄くする。
 * 出せない数字は「—」に、記録のない件数は「記録なし」にして、薄くする。閉じた理由と、PR 前のレビューの理由は、1件以上ある理由だけを出す。0件の理由は、`--json` が返す。
 * 区分の表は、割合を「分子 / 分母」と書く。印の種類の行は、PR のない種類を省く。大きさの行は、PR がなくても残す。数が全部 0 の行は、薄くする。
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
  const { style } = env;
  const pullRequestRows: Row[] = [
    row(METRIC_LABELS.pullRequestCount, countValue(metrics.pullRequestCount)),
    part(METRIC_LABELS.mergedCount, countValue(metrics.mergedCount)),
    part(METRIC_LABELS.closedCount, countValue(metrics.closedCount)),
    // 閉じた理由は、1件以上ある理由だけを、閉じた数の下に並べる。`unset` は人が選んだ理由ではなく、`CLOSE_REASONS` にないので、並びの後に足す。
    ...[
      ...CLOSE_REASONS.map(
        (reason) =>
          [
            closeReasonRowLabel(CLOSE_REASON_LABELS[reason]),
            metrics.closeReasonCounts[reason],
          ] as const,
      ),
      [
        closeReasonRowLabel(CLOSE_REASON_UNSET_LABEL),
        metrics.closeReasonCounts.unset,
      ] as const,
    ].flatMap(([label, count]) =>
      count === 0 ? [] : [part(label, countValue(count))],
    ),
    // 主な指標。人がコミットも修正依頼も足さずにマージした割合を、人のコミットだけで数える割合の上に置く。
    row(METRIC_LABELS.mergedUntouched, ratioValue(metrics.mergedUntouched)),
    row(
      METRIC_LABELS.mergedWithoutHumanCommits,
      ratioValue(metrics.mergedWithoutHumanCommits),
    ),
    row(METRIC_LABELS.stoppedRuns, ratioValue(metrics.stoppedRuns)),
    row(METRIC_LABELS.medianMsInReview, minutesValue(metrics.medianMsInReview)),
    row(METRIC_LABELS.costUsdPerMerge, usdValue(metrics.costUsdPerMerge)),
  ];
  const afterMergeRows: Row[] = [
    row(
      METRIC_LABELS.postMergeCiFailures,
      ratioValue(metrics.postMergeCiFailures),
    ),
    row(METRIC_LABELS.laterDefects, ratioValue(metrics.laterDefects)),
  ];
  const flowRows: Row[] = [
    row(
      METRIC_LABELS.medianMsToPullRequest,
      minutesValue(metrics.medianMsToPullRequest),
    ),
    row(
      METRIC_LABELS.averageFixCount,
      metrics.averageFixCount === null
        ? NONE_VALUE
        : { main: metrics.averageFixCount.toFixed(1), unit: "", detail: "" },
    ),
    row(METRIC_LABELS.retryCount, countValue(metrics.retryCount)),
    row(METRIC_LABELS.activeMsPerMerge, minutesValue(metrics.activeMsPerMerge)),
  ];
  // 欄を持たない古いサーバーの応答では undefined である。
  const spending = metrics.spending ?? null;
  const spendingRows: Row[] =
    spending === null
      ? []
      : [
          row(SPENDING_TEXT.total, usdValue(spending.totalUsd)),
          ...SPENDING_KEYS.map((key) =>
            part(SPENDING_TEXT.byWork[key], usdValue(spending.byWork[key])),
          ),
        ];
  const reviewBlock = reviewRows(metrics.reviews);
  const prePrBlock = prePrReviewRows(metrics.prePrReviews);
  // 値の桁は、節の中でそろえる。
  const section = (heading: string, rows: readonly Row[]) => [
    style.bold(heading),
    ...valueRows(rows, columnsOf(rows), env),
  ];
  return [
    `${style.dim("期間")}  ${periodText(period)}`,
    "",
    ...section("PR", pullRequestRows),
    "",
    ...section("マージの後", afterMergeRows),
    "",
    style.bold(FAILURE_TEXT.title),
    ...failureLines(metrics, env),
    "",
    ...section("流れ", flowRows),
    "",
    ...section(SPENDING_TEXT.title, spendingRows),
    ...(spending === null ? [`${INDENT}${OLD_SERVER_TEXT}`] : []),
    "",
    ...section("レビュー", reviewBlock),
    "",
    ...findingOutcomeTable(metrics.reviews.findingOutcomes, env),
    "",
    style.bold("変更"),
    ...pullRequestSizeTable(metrics.byChange.pullRequests.bySize, env),
    "",
    ...pullRequestFlagTable(metrics.byChange.pullRequests, env),
    "",
    ...reviewSizeTable(metrics.byChange.reviews.bySize, env),
    "",
    ...prePrResultTable(metrics.prePrReviews.byResult, env),
    "",
    ...section(PRE_PR_REVIEW_LABEL, prePrBlock),
    "",
    ...prePrAgreementTable(metrics.prePrReviews.agreement, env),
    "",
    style.bold(ASPECT_TEXT.title),
    ...aspectLines(metrics.byAspect, env),
    "",
    ...auditCoverageLines(metrics.byAspect.audits, env),
    "",
    style.bold(SEND_BACK_TEXT.title),
    ...sendBackLines(metrics.sendBacks, env),
    "",
    style.bold(MODEL_CALL_TEXT.title),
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

type SeriesBucketMetrics = MetricsSeries["buckets"][number]["metrics"];

// 区切りごとに1行の表。端末の幅に合わせて切らない。期間の列を切ると、行を見分けられなくなる。端末が狭いときは、折り返しを端末に任せる。
function bucketTable(
  series: MetricsSeries,
  header: readonly string[],
  cellsOf: (metrics: SeriesBucketMetrics) => readonly string[],
  env: RenderEnv,
): string[] {
  return formatTable(
    [
      {
        cells: ["期間", ...header].map((text) => ({
          text,
          paint: env.style.dim,
        })),
      },
      ...series.buckets.map((bucket) => ({
        cells: [
          // 1日の区切りは、始まりの日だけで足りる。
          series.by === "day"
            ? bucket.since
            : `${bucket.since} 〜 ${bucket.until}`,
          ...cellsOf(bucket.metrics),
        ].map((text) => ({ text })),
      })),
    ],
    {
      align: ["left", ...header.map(() => "right" as const)],
      flex: 0,
      indent: "",
      width: undefined,
    },
  );
}

/**
 * 区切った期間の数字を、区切りごとの1行の表にする。
 *
 * 行は古い順に並べる。数字は、期間の数字(`renderMetrics`)と同じ意味で、同じ見出しを使う。
 * 割合は「分子 / 分母」と書く。出せない費用は「—」にする。
 * 失敗の件数は、1つの表では80桁に収まらないので、空行を挟んで、下の2つ目の表に分ける。
 * 1つ目の表の見出しは縮めてあり、期間は切らない。
 *
 * @param series 区切った期間の数字。
 * @param env 端末の状態。
 * @returns 出力する行。1行目は見出し。
 */
export function renderMetricsSeries(
  series: MetricsSeries,
  env: RenderEnv,
): string[] {
  const failures = Object.values(FAILURE_COUNTS);
  return [
    ...bucketTable(
      series,
      // 見出しは、80桁の端末に収まるよう、期間の数字(`renderMetrics`)の見出しを縮めたものにする。対応は docs/reference/metrics.md の「区切りごとの数字」にある。
      ["PR", "マージ", "人の手を入れずに", "止まった", "費用"],
      (metrics) => [
        String(metrics.pullRequestCount),
        String(metrics.mergedCount),
        fractionText(metrics.mergedUntouched),
        fractionText(metrics.stoppedRuns),
        usdText(metrics.costUsdPerMerge),
      ],
      env,
    ),
    "",
    ...bucketTable(
      series,
      failures.map(({ label }) => label),
      (metrics) => failures.map(({ of }) => recordedCountText(of(metrics))),
      env,
    ),
  ];
}

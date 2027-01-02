import type { Product, Run, WorkItemDetail } from "@/cli/client";
import type { RenderEnv } from "@/cli/context";
import { flowLines, proseLines, READING_WIDTH } from "@/cli/lib/prose";
import {
  COST_BREAKDOWN_HEADING,
  costBreakdownRows,
} from "@/cli/lib/run-cost-text";
import { runPlaceText } from "@/cli/lib/run-place-text";
import type { Safe } from "@/cli/lib/safe";
import type { MarkKind } from "@/cli/lib/style";
import { displayWidth, expandTabs, toOneLine, truncate } from "@/cli/lib/text";
import { pauseText, phaseText, rowNote } from "@/cli/render/notes";
import { statusMarkOf } from "@/cli/render/status-mark";
import {
  type Cell,
  formatPairs,
  formatTable,
  markedCell,
  type Row,
} from "@/cli/table";
import { COMMAND_NAME } from "@/shared/app-name";
import { autoReviewLine } from "@/shared/auto-review-text";
import { cautionLine } from "@/shared/caution-text";
import { changeSummaryLine } from "@/shared/change-summary-text";
import {
  childBlockedByText,
  childrenHeadingText,
  unmergedBlockerNumbers,
} from "@/shared/children-progress-text";
import { ciRepairNotice } from "@/shared/ci-repair-text";
import { claudeCodeVersionsText } from "@/shared/claude-code-version-text";
import { closedOverMcpLines } from "@/shared/close-reason-text";
import { currentRunOf } from "@/shared/current-run";
import { formatDateTime } from "@/shared/date-format";
import {
  MOCKUP_ASSUMPTIONS_LABEL,
  mockupLimitPlaceText,
  mockupLine,
} from "@/shared/design-mockup-text";
import {
  type DesignRefutationView,
  dropReasonText,
  objectionEvidenceText,
  objectionSubjectText,
  type ObjectionView,
  REFUTATION_TEXTS,
  refutationLimitPlaceText,
  refutationLine,
  refutationResultText,
} from "@/shared/design-refutation-text";
import { formatUsd, runTimeText } from "@/shared/duration";
import { modelAndEffortText } from "@/shared/effort-text";
import {
  FINDING_FIX_LABELS,
  FINDING_REPLY_LABELS,
} from "@/shared/finding-fix-text";
import { defaultPatternOf } from "@/shared/flow-pattern";
import {
  approvalHintOf,
  approvedTextOf,
  byDocument,
  decisionSections,
  DESIGN_SECTION_LABELS,
  DESIGN_SECTION_TITLES,
  DESIGN_SPLIT_TEXTS,
  GATE_DOCUMENT_NAMES,
  GATE_DOCUMENT_TEXTS,
  type GateDocument,
  gateWithheldText,
  notApplicableSectionsText,
  orderedSplitChildren,
  redoNoteLabel,
  REQUIREMENTS_SECTION_LABELS,
  splitChildFactsText,
} from "@/shared/gate-document-text";
import { gateOf, unapprovedRequirementsOf } from "@/shared/gate-review";
import {
  INPUT_REQUEST_TEXTS,
  inputFactRows,
  inputNoteLabel,
} from "@/shared/input-request-text";
import { INVESTIGATION_REPORT_HEADINGS } from "@/shared/investigation-report-text";
import { issueChangeHint } from "@/shared/issue-change-text";
import {
  LEFTOVER_STATE_TITLES,
  OMISSION_DECIDER_TEXTS,
  omissionCountText,
} from "@/shared/issue-leftover-text";
import {
  MOCKUP_REVISION_LABEL,
  mockupRevisionLimitPlaceText,
  mockupRevisionNumberText,
  mockupRevisionPlacesText,
  mockupRevisionReasonText,
  mockupRevisionResultText,
  mockupRevisionSpentText,
  type MockupRevisionView,
} from "@/shared/mockup-revision-text";
import { nextStepText } from "@/shared/next-step-text";
import { OPEN_POINTS_ADVICE, openPointsText } from "@/shared/open-points-text";
import {
  postMergeBandText,
  postMergeProblemOfState,
  postMergeValue,
} from "@/shared/post-merge-text";
import {
  PRE_PR_REVIEW_LABEL,
  prePrReviewLimitPlaceText,
  prePrReviewResultWithNote,
} from "@/shared/pre-pr-review-text";
import {
  pullRequestConflictNotice,
  resolvesConflictLines,
} from "@/shared/pull-request-conflict-text";
import { replyPostLine, threadResolveLine } from "@/shared/reply-post-text";
import {
  changeRequestWaitOf,
  commentIntakeNotice,
  entrySourceWords,
  entryText,
  hasFindingEntry,
  hasGithubEntry,
  WITHDRAW_GITHUB_NOTE,
} from "@/shared/request-entry-text";
import {
  REREVIEW_ASK_LABEL,
  runHandoffLine,
} from "@/shared/review-handoff-text";
import { reviewStateText } from "@/shared/review-link-text";
import {
  rereviewFacts,
  REVIEW_POST_LABEL,
  REVIEW_READS_LABEL,
  REVIEW_RERUN_LABEL,
  REVIEW_THREADS_LABEL,
  reviewPostFacts,
  reviewReadsText,
  threadResolveLines,
} from "@/shared/review-post-text";
import {
  findingLocationText,
  NO_FINDINGS_TEXT,
  REVIEW_EMPTY_TEXT,
  REVIEW_FINDING_DEPTH_TEXT,
  REVIEW_FINDING_LABEL_TEXT,
  REVIEW_FINDING_LABELS,
  REVIEW_REPORT_HEADINGS,
  REVIEW_RESULT_LABEL,
  REVIEW_UNREADABLE_TEXT,
  reviewModeText,
  reviewStopReasonLabel,
  shortSha,
} from "@/shared/review-report-text";
import {
  failedCheckHeader,
  failureAdviceOf,
  NO_COMMITS_DETAIL,
  pushAllowedOverMcpLines,
} from "@/shared/run-failure-text";
import {
  attemptText,
  changeRequestWaitText,
  confidenceLabelText,
  continuationHoldOf,
  doneReasonText,
  failureTextWithPlace,
  inputQueuedText,
  isStopRun,
  issueDecidedText,
  REPLY_KIND_LABELS,
  REPORT_TRUNCATED_TEXT,
  REPORT_UNREADABLE_TEXT,
  rereviewPendingText,
  revisionMarkOf,
  runResultLabelOf,
} from "@/shared/run-labels";
import { shownStatusOf } from "@/shared/shown-status";
import { issueReference, sourceLabel } from "@/shared/source-label";
import { runsTotalCostText } from "@/shared/total-cost-text";
import {
  ATTRIBUTE_LABELS,
  CHOSEN_TEXT,
  DOCKER_ATTRIBUTE_TEXT,
  KIND_LABELS,
  preImplementationText,
  STATUS_LABELS,
  UNDECIDED_TEXT,
} from "@/shared/work-item-labels";
import { workItemRef } from "@/shared/work-item-ref";

// 属性の見出し。画面の詳細と同じ言葉である(`shared/work-item-labels`)。画面が行にしないものも、端末では1行ずつ出す。「画面」の行は、`afktory show` だけにある。
const LABELS = { ...ATTRIBUTE_LABELS, screen: "画面" } as const;

// ごみ箱のサブタスクに添える文字。サブタスクの進み具合では、完了していないサブタスクとして数える。
const TRASHED_CHILD_TEXT = "ごみ箱";

// 原因のタスクと、見つかった不具合の行に出すタイトルの幅。長いタイトルは、端末で折り返さないよう、省略記号で切る。
const LINK_TITLE_WIDTH = 40;

// 説明の左に引く線。説明の1行ごとに付けるので、説明の中の文字では、線の外に出て、次の節を偽れない。
const BORDER = "│";

// 説明の字下げと、線と、線の後ろの空白が使う桁数(`  │ `)。
// 線(罫線)は、全角か半角か決まらない文字なので、端末によって2桁になる。広い方で数えて、折り返しを偽られないようにする。
const DESCRIPTION_PREFIX_WIDTH = displayWidth(`  ${BORDER} `, {
  ambiguousWide: true,
});

// 1文を、折って、字下げして並べる。語は切らない。幅が決まっていなければ(パイプやファイル)折らない。
function sentence(
  text: string,
  env: RenderEnv,
  first = "  ",
  rest?: string,
): string[] {
  return flowLines(text, { first, rest, width: env.width });
}

// `sentence` を薄く書く。補足や、利用者が打つコマンドの案内に使う。
function dimSentence(
  text: string,
  env: RenderEnv,
  first = "  ",
  rest?: string,
): string[] {
  return flowLines(text, {
    first,
    rest,
    width: env.width,
    paint: env.style.dim,
  });
}

type Detail = Safe<WorkItemDetail>;
type Runs = readonly Safe<Run>[];
type Products = readonly Safe<Product>[];
type Entry = NonNullable<Detail["changeRequest"]>["entries"][number];
type Post = NonNullable<NonNullable<Entry["reply"]>["post"]>;

// 属するプロダクトの行。生きているプロダクトがなければ、行を出さない。
function productText(detail: Detail, products: Products): string | undefined {
  if (products.length === 0) return undefined;
  if (detail.productId === null) return UNDECIDED_TEXT;
  const found = products.find((product) => product.id === detail.productId);
  return found?.name;
}

// リポジトリの行。選ぶ余地(リポジトリが2つ以上)があって決まっていなければ、未定と出す。
function repositoryText(
  detail: Detail,
  products: Products,
): string | undefined {
  if (detail.repository !== null) return detail.repository;
  const found = products.find((product) => product.id === detail.productId);
  return found !== undefined && found.repositories.length >= 2
    ? UNDECIDED_TEXT
    : undefined;
}

// 「録画を残す」と「Docker を使う」の行。入のときだけ出す。切は既定なので、行を出さない(`--json` は、いつも値を返す)。
function textIf(on: boolean, text: string): string | undefined {
  return on ? text : undefined;
}

// 原因のタスクと、見つかった不具合の、相手を指す文字。番号と、1行に収めたタイトルと、状態。
function linkText(link: NonNullable<Detail["cause"]>): string {
  return `${workItemRef(link.number)} 「${truncate(toOneLine(link.title), LINK_TITLE_WIDTH)}」 ${STATUS_LABELS[link.status]}`;
}

// 設計で分けたサブタスクの、親と、今止めているタスクと、このサブタスクが止めているタスクの行。同じ見出しの2つ目からは、見出しを空にして並べる。
// 親を削除していても、止めているタスクは出す。`siblingBlocks` の欄を持たない古いサーバーでは、親だけを出す。
function splitChildRows({
  parent,
  siblingBlocks: blocks,
}: Pick<Safe<WorkItemDetail>, "parent" | "siblingBlocks">): (readonly [
  label: string,
  text: string,
])[] {
  const blockedBy = (blocks?.blockedBy ?? []).map((blocker) =>
    [linkText(blocker), ...(blocker.deleted ? [TRASHED_CHILD_TEXT] : [])].join(
      " · ",
    ),
  );
  const blocking = (blocks?.blocking ?? []).map(linkText);
  return [
    ...(parent === null ? [] : [[LABELS.parent, linkText(parent)] as const]),
    ...blockedBy.map(
      (text, index) => [index === 0 ? LABELS.blockedBy : "", text] as const,
    ),
    ...blocking.map(
      (text, index) => [index === 0 ? LABELS.blocking : "", text] as const,
    ),
  ];
}

// 状態の名前と、その頭の印。
function statusCell(
  detail: Detail,
  run: Runs[number] | undefined,
  style: RenderEnv["style"],
): Cell {
  const status = shownStatusOf(detail.status, run);
  return markedCell(
    style,
    // 詳細は、マージの後の CI の様子だけを持つので、`list` と同じ印になるよう、問題を決め直して渡す。
    // 承認した後の一時停止は、人の手が要らないので、記録の状態の印にする。
    statusMarkOf({
      ...detail,
      status: run?.resumeRequested === true ? detail.status : status,
      postMergeProblem: postMergeProblemOfState(
        detail.status,
        detail.postMerge,
      ),
    }),
    STATUS_LABELS[status],
  );
}

// 完了のタスクの「状態」の下の文。完了の理由がなければ、MCP の入口が残った元の Issue の扱いを選んだことを言う。
function doneNoteOf(detail: Detail): string | undefined {
  return doneReasonText(detail) ?? issueDecidedText(detail);
}

function attributes(
  detail: Detail,
  runs: Runs,
  products: Products,
  env: RenderEnv,
  screen: string,
): string[] {
  const { style } = env;
  const pairs: (readonly [Cell, Cell])[] = [];
  const add = (
    label: string,
    value: string | undefined,
    paint?: (text: string) => string,
  ) => {
    if (value !== undefined) {
      pairs.push([
        { text: label, paint: style.dim },
        { text: value, paint },
      ]);
    }
  };
  add(LABELS.kind, KIND_LABELS[detail.kind]);
  // 種別の既定と違うパターンを選んだタスクだけに出す。画面の「実装の前に」の行と同じ語である。
  if (
    detail.pattern !== null &&
    detail.pattern !== defaultPatternOf(detail.kind)
  ) {
    add(LABELS.pattern, preImplementationText(detail.pattern));
  }
  const run = currentRunOf(detail.status, runs);
  pairs.push([
    { text: LABELS.status, paint: style.dim },
    statusCell(detail, run, style),
  ]);
  // 状態の下に、段階と経った時間、着手できない理由などを添える。確認待ちとマージ後の CI 待ちの PR は、PR の行と「マージ後」の行に出る。
  // 画面の詳細の知らせの帯(`stallBandTextOf`)と同じ事実を、端末の書き方で言う。次の違いは、意図したものである。
  // - 答えた後の入力待ちは、一覧の行の短い文を出す。帯の長い文は、「入力」の節にある。ファクトリー全体の理由で始まらない間は、どちらも帯と同じ文である
  // - 確認待ちは、ここに出さない。PR の衝突は「PR が」の節に、修正依頼の待ちは「修正依頼」の節に出る
  // - マージ後の CI の問題は、ここではなく「マージ後」の行の下に出る
  // - 調査とレビューの確認待ちは、帯を持たない画面と違い、結果が出たことを1行で言う。結果のタブへ行く手がかりになる
  // - MCP の入口が、残った元の Issue の扱いを選んだことは、画面と同じく、完了の理由がないときに出す
  // - 並べる順は、画面と違う。着手できない理由、完了の理由、再レビュー待ちは、状態が重ならないので、順は結果に効かない
  const note =
    detail.status === "in_review" || detail.status === "merge_checking"
      ? undefined
      : // 残してあるラベルの付け直しは、確認待ちの「結果が出ました」より先に言う。着手待ちは、着手できない理由が先である。
        (rereviewPendingText(detail) ??
        rowNote(
          {
            kind: detail.kind,
            status: detail.status,
            startBlocker: detail.startBlocker,
            blockedBy: unmergedBlockerNumbers(detail.siblingBlocks),
            startAfter: detail.startAfter,
            run: run ?? null,
            changeRequestQueued: detail.changeRequest !== null,
            pullRequestConflicting: detail.pullRequestConflicting,
            cancelReason: detail.cancelReason,
            inputState: detail.inputRequest?.state ?? null,
            continuationWait: detail.continuationWait,
          },
          env,
        ) ??
        doneNoteOf(detail));
  // 失敗したタスクでは、画面の知らせの帯と同じく、理由の下に、人がすることを続ける。
  const advice = failureAdviceOf({ ...detail, run });
  for (const text of [note, advice].filter((line) => line !== undefined)) {
    pairs.push([{ text: "" }, { text, paint: style.dim }]);
  }
  // サーバーが頼めると決めた(`rereviewRequestable`)ときだけ、完了の理由の下に、省いた再レビューを頼むコマンドを添える。
  if (detail.rereviewRequestable) {
    pairs.push([
      { text: "" },
      {
        text: `${REREVIEW_ASK_LABEL}なら: ${COMMAND_NAME} request-rereview ${detail.number}`,
        paint: style.dim,
      },
    ]);
  }
  // 要件か設計の確認を待っているタスクには、承認は画面でするとだけ添える。CLI に承認の操作はない。
  // 待っているかは、画面の「要件の確認」「設計の確認」の節と同じ判断(`gateOf`)で決める。承認を断られる状態では、承認の案内を出さない。
  // 承認が要件も通すか(要件と設計をまとめた確認か)も、画面と同じ判断(`unapprovedRequirementsOf`)で決める。
  // タスクが一時停止であることも要る。サーバーの承認が、これも確かめるためである。
  const gate = detail.status === "paused" ? gateOf(runs) : undefined;
  if (gate !== undefined) {
    pairs.push([
      { text: "" },
      {
        text: approvalHintOf(
          gate,
          unapprovedRequirementsOf(runs, gate) !== undefined,
        ),
        paint: style.dim,
      },
    ]);
  }
  add(LABELS.recording, textIf(detail.recording, CHOSEN_TEXT));
  // 古いサーバーの応答には、この欄がない。
  add(LABELS.docker, textIf(detail.docker, DOCKER_ATTRIBUTE_TEXT));
  if (run !== undefined && run.prNumber !== null && run.prUrl !== null) {
    add(LABELS.pullRequest, `#${run.prNumber} ${run.prUrl}`);
  }
  // マージした PR の、マージのコミットの CI の様子。画面では、状態のラベルと知らせの帯が伝える。
  // CI が失敗したか終わらないときは、人が確かめて完了にできるので、完了にするコマンドを添える。
  if (detail.postMerge !== null) {
    add(LABELS.postMerge, postMergeValue(detail.postMerge));
    // CI が失敗したか終わらないときは、画面の知らせの帯と同じ文で、起きたことと、人がすることを言う。
    const problem = postMergeProblemOfState(detail.status, detail.postMerge);
    if (problem !== null) {
      pairs.push([
        { text: "" },
        {
          text: postMergeBandText(
            problem,
            detail.postMerge === "failed_unwatched",
          ),
          paint: style.dim,
        },
      ]);
    }
    // 完了にする実行は、PR を作った実行である。修正の実行の後は、今の実行とは別になる。
    const confirmRun = runs.find((item) => item.id === detail.confirmRunId);
    if (confirmRun !== undefined) {
      pairs.push([
        { text: "" },
        {
          text: `確認したら: ${COMMAND_NAME} confirm ${detail.number} --run ${confirmRun.attempt}`,
          paint: style.dim,
        },
      ]);
    }
  }
  // ファクトリーが作った PR のレビューのタスク。番号と状態を出す。画面の「レビュー」の行は、番号だけでは困るときだけ、文を添える(`reviewNoteOf`)。
  if (detail.review !== null) {
    add(
      LABELS.review,
      `${workItemRef(detail.review.number)} ${reviewStateText(detail.review)}`,
    );
  }
  // ファクトリーが作った PR の監査のタスク。番号と状態を出す。足した理由(自動か、人が頼んだか)は出さない。
  if (detail.audit !== null) {
    add(
      LABELS.audit,
      `${workItemRef(detail.audit.number)} ${STATUS_LABELS[detail.audit.status]}`,
    );
  }
  // サーバーが頼めると決めた(`auditRequestable`)ときだけ、頼むコマンドを添える。
  if (detail.auditRequestable) {
    pairs.push([
      { text: "" },
      {
        text: `監査するなら: ${COMMAND_NAME} request-audit ${detail.number}`,
        paint: style.dim,
      },
    ]);
  }
  add(LABELS.product, productText(detail, products));
  add(LABELS.repository, repositoryText(detail, products));
  // Issue か PR から足したタスクと監査は、入口の名前に、元の Issue か、レビューか監査が見る PR の表記と URL を添える。PR の行と同じ書き方にする。
  const origin = sourceLabel(detail.source) ?? undefined;
  const from = detail.issue ?? detail.pullRequest;
  add(
    LABELS.source,
    origin !== undefined && from !== null
      ? `${origin} ${issueReference(from)} ${from.url}`
      : origin,
  );
  // 足した後に、元の Issue の本文が編集されたか、コメントが付いたときは、1行で知らせる。文は出さず、確認済みにするコマンドを添える。
  if (detail.issue !== null && detail.issue.changes !== null) {
    pairs.push([
      { text: "" },
      {
        text: issueChangeHint(
          detail.issue.changes,
          `${COMMAND_NAME} mark-issue-seen ${detail.number}`,
        ),
        paint: style.dim,
      },
    ]);
  }
  // 設計で分けたサブタスクの親と、サブタスクに分けた親のサブタスク(順番の順)。「追加元」の後、「元のタスク」の前に置く。2つ目のサブタスクからは、見出しを空にして並べる。
  for (const [label, text] of splitChildRows(detail)) {
    add(label, text);
  }
  if (detail.split !== null) {
    const progress =
      detail.childrenProgress === null
        ? []
        : [childrenHeadingText(detail.childrenProgress, detail.children)];
    add(
      LABELS.children,
      [
        ...progress,
        `${formatDateTime(new Date(detail.split.approvedAt), env.now, env.timeZone)} に承認`,
      ].join(" · "),
    );
    for (const child of detail.children) {
      const blockedBy = childBlockedByText(child.blockedBy);
      add(
        "",
        [
          `${child.order}. ${linkText(child)}`,
          ...(child.deleted ? [TRASHED_CHILD_TEXT] : []),
          ...(blockedBy === undefined ? [] : [blockedBy]),
        ].join(" · "),
      );
    }
  }
  // レビューのタスクが、レビューする PR を作ったタスク。
  if (detail.originItem !== null) {
    add(LABELS.originItem, workItemRef(detail.originItem.number));
  }
  // 不具合のタスクが結んだ原因のタスクと、このタスクを原因として結んだ不具合のタスク(古い順)。2つ目からは、見出しを空にして並べる。
  if (detail.cause !== null) add(LABELS.cause, linkText(detail.cause));
  detail.defects.forEach((defect, index) =>
    add(index === 0 ? LABELS.defects : "", linkText(defect)),
  );
  const at = (iso: string) =>
    formatDateTime(new Date(iso), env.now, env.timeZone);
  add(LABELS.createdAt, at(detail.createdAt));
  add(LABELS.updatedAt, at(detail.updatedAt));
  add(LABELS.screen, screen, style.dim);
  return formatPairs(
    pairs,
    "  ",
    env.width === undefined ? undefined : Math.min(env.width, READING_WIDTH),
  );
}

/**
 * 書いた人の言葉を、左に線を引いた行にする。説明と、並んでいる修正依頼の中身が使う。
 *
 * 後ろの節を偽れないよう、1行ごとに線を付ける。
 * 端末の幅より長い行は、折って、折った行にも線を付ける(`proseLines`)。
 * 折る幅は、端末がどれだけ広くても、線を含めて100桁までである。
 * 色を使えるときは、Markdown の見出しと `**太字**` を整える。ほかは、書かれたまま出す。
 * 幅が決まっていなければ(パイプやファイル)、折らず、整えない。
 *
 * @param text 洗った、書いた人の言葉。
 * @param empty 言葉が空のときに出す1行。
 */
function bordered(text: string, empty: string, env: RenderEnv): string[] {
  const { style } = env;
  const body = text.trim();
  if (body === "") return [`  ${style.dim(empty)}`];
  // 折る幅は、全角か半角か決まらない文字を全角と数える。端末の設定が違っても、折り返しが、線の外に出ないようにする。
  // タブは、線の後ろの桁から数えて、空白にする。タブのまま測ると、幅が0桁になり、端末の幅を超えて折り返される。
  const lines =
    env.width === undefined
      ? body.split("\n").map((line) => line.trimEnd())
      : proseLines(body, {
          room: Math.min(env.width, READING_WIDTH) - DESCRIPTION_PREFIX_WIDTH,
          startColumn: DESCRIPTION_PREFIX_WIDTH,
          bold: style.colored ? style.bold : undefined,
        });
  return lines.map((piece) => {
    const text = piece === "" ? "" : ` ${piece}`;
    return `  ${style.dim(BORDER)}${text}`;
  });
}

/**
 * GitHub のコメントとレビューの指摘の出どころの行。`GitHub · src/a.ts:12 · 差分は変わっています` か `レビューの指摘 · src/a.ts:12`(ファイルに結ばない指摘は `レビューの指摘 · PR 全体`)の形で、線を引かずに、控えめに出す。
 *
 * 本文の行は、いつも線から始まる。この行は線がないので、本文が出どころを偽れない。
 * 場所のファイルは、サーバーの値で、洗ってある(`Safe`)。1行に直して出す。
 * 画面と端末で打った中身には、何も出さない。
 */
function entryHeader(entry: Entry, env: RenderEnv): string[] {
  const words = entrySourceWords(entry);
  if (words === null) return [];
  const parts = words.map((word) =>
    word.path ? toOneLine(word.text) : word.text,
  );
  return [`  ${env.style.dim(parts.join(" · "))}`];
}

/**
 * 並んでいる修正依頼の節。依頼した時刻と、中身を出す。
 *
 * 中身は、並び順に、空の行で分けて出す。説明と同じく、左に線を引く。人が書いたとは限らない文なので、後ろの「実行」の節を偽れない。
 * GitHub のコメントかレビューの指摘を含むときは、中身ごとに、出どころの行(`entryHeader`)を、線の外に置く。
 * 取り下げると、そのコメントを受け取り直さないことを、最後の行に添える。
 */
function changeRequestLines(detail: Detail, env: RenderEnv): string[] {
  const { changeRequest } = detail;
  if (changeRequest === null) return [];
  const { style } = env;
  const at = formatDateTime(
    new Date(changeRequest.requestedAt),
    env.now,
    env.timeZone,
  );
  const { entries } = changeRequest;
  const wait = changeRequestWaitOf(changeRequest);
  const body =
    hasGithubEntry(entries) || hasFindingEntry(entries)
      ? entries.flatMap((entry, index) => [
          ...(index === 0 ? [] : [""]),
          ...entryHeader(entry, env),
          ...bordered(entryText(entry), "内容はありません。", env),
        ])
      : bordered(
          entries.map((entry) => entryText(entry)).join("\n\n"),
          "内容はありません。",
          env,
        );
  return [
    style.bold("修正依頼"),
    `  ${style.dim(`順番待ち · ${at}に依頼`)}`,
    // 依頼が始まらずに待っているときは、その理由を、画面の知らせの帯と同じ文で言う。
    ...(wait === undefined
      ? []
      : dimSentence(changeRequestWaitText(wait), env)),
    ...body,
    // 取り下げたコメントは、受け取り直さない。取り下げる前に、読めるようにする。
    ...(hasGithubEntry(entries) ? dimSentence(WITHDRAW_GITHUB_NOTE, env) : []),
    "",
  ];
}

/**
 * GitHub のコメントの受け取りを止めているときと、待っているときの節。止めた理由と戻し方、待つ理由と再開の時刻を出す。
 *
 * 受け取っていて、問い合わせを控えてもいないとき(`active`)と、対象でないタスクは、何も出さない。
 */
function commentIntakeLines(detail: Detail, env: RenderEnv): string[] {
  const notice = commentIntakeNotice(
    detail.commentIntake,
    detail.commentIntakeResumesAt,
    env.now,
    env.timeZone,
  );
  if (notice === undefined) return [];
  return [env.style.bold(notice.title), ...dimSentence(notice.detail, env), ""];
}

/**
 * PR が既定のブランチと衝突しているときの節。何が起きていて、どう直すかを出す。
 *
 * 確認待ちでないときと、衝突していないときと、衝突の解消を頼んである間は、何も出さない(頼んだ依頼は、「修正依頼」の節にある)。画面の詳細の知らせと同じ文である。
 * 頼めるタスクには、頼むコマンドを添える。画面は、同じところにボタンの名前を書く。
 */
function pullRequestConflictLines(
  detail: Detail,
  runs: Runs,
  env: RenderEnv,
): string[] {
  const notice = pullRequestConflictNotice(
    { ...detail, run: runs[0] ?? null },
    `「${COMMAND_NAME} resolve-conflict ${detail.number}」を実行する`,
  );
  if (notice === undefined) return [];
  return [env.style.bold(notice.title), ...dimSentence(notice.detail, env), ""];
}

// PR の CI が落ちたときの節。文は、画面の詳細の知らせと同じである。前の先頭の失敗は、短い SHA を付けて並べる。
function ciRepairLines(detail: Detail, env: RenderEnv): string[] {
  const notice = ciRepairNotice(detail);
  if (notice === undefined) return [];
  return [
    env.style.bold(notice.title),
    ...dimSentence(notice.detail, env),
    ...notice.earlier.flatMap(({ head, text }) =>
      dimSentence(`${head} ${text}`, env),
    ),
    "",
  ];
}

// PR の本文に、人が決める点が残っているときの節。数の文は、画面の右の欄と同じである。
function openPointsLines(detail: Detail, env: RenderEnv): string[] {
  const text = openPointsText(detail);
  if (text === undefined) return [];
  return [
    env.style.bold(`PR の${text}`),
    ...dimSentence(OPEN_POINTS_ADVICE, env),
    "",
  ];
}

// 事実の1行を、表の行にする。パスと、省いた数と、注意が必要な変更は、値の列の下に並べる。
function factPairs(
  rows: ReturnType<typeof inputFactRows>,
  env: RenderEnv,
): (readonly [Cell, Cell])[] {
  const { style } = env;
  const label = (text: string): Cell => ({ text, paint: style.dim });
  return rows.flatMap((row) => [
    [label(row.label), { text: row.code ?? row.text }] as const,
    ...(row.paths ?? []).map((path) => [label(""), { text: path }] as const),
    ...(row.more === undefined
      ? []
      : [[label(""), { text: row.more, paint: style.dim }] as const]),
    ...(row.flags ?? []).map(
      (flag) =>
        [
          label(""),
          {
            text: `- ${flag.reason}: ${[...flag.paths, ...(flag.more === undefined ? [] : [flag.more])].join("、")}`,
          },
        ] as const,
    ),
  ]);
}

// 止まりの最後の文と、補足の行。答えた後は、補足と、続きを始めることを添える。
function inputRequestTail(
  request: NonNullable<Detail["inputRequest"]>,
  detail: Detail,
  env: RenderEnv,
): string[] {
  const { style } = env;
  const { number } = detail;
  const message =
    request.agentMessage === null
      ? sentence(INPUT_REQUEST_TEXTS.messageGone, env)
      : [
          ...bordered(request.agentMessage, "", env),
          ...(request.agentMessageTruncated
            ? dimSentence(INPUT_REQUEST_TEXTS.messageTruncated, env)
            : []),
        ];
  const head = [
    "",
    `  ${style.bold(INPUT_REQUEST_TEXTS.messageHeading)}`,
    ...dimSentence(`（${INPUT_REQUEST_TEXTS.messageNote}）`, env),
    ...message,
  ];
  if (request.answeredAt === null) {
    // 手つかずで止まったときだけ、変更不要で完了にする道を添える。
    // 元が Issue なら、既定で Issue も閉じることと、閉じない道を言う。
    return [
      ...head,
      "",
      ...sentence(`続けるには: ${COMMAND_NAME} continue ${number}`, env),
      ...INPUT_REQUEST_TEXTS.continueHint.flatMap((line) =>
        sentence(line, env),
      ),
      ...(request.completable
        ? sentence(
            `変更不要で完了にするには: ${COMMAND_NAME} complete-no-change ${number}`,
            env,
          )
        : []),
      ...(request.completable && detail.issue !== null
        ? sentence(
            "元の Issue も閉じます。閉じないときは: " +
              `${COMMAND_NAME} complete-no-change ${number} --keep-issue`,
            env,
          )
        : []),
    ];
  }
  const answer =
    request.note === null
      ? sentence("補足なしで続けます。", env)
      : [
          `  ${style.bold(inputNoteLabel(request.answeredEntry))}`,
          ...bordered(request.note, "", env),
          "",
        ];
  return [
    ...head,
    "",
    ...answer,
    ...sentence(
      `${inputQueuedText(continuationHoldOf(detail), "band")}。`,
      env,
    ),
  ];
}

/**
 * 入力待ちのタスクの節。止まりの事実、エージェントが最後に書いた文、渡した補足を出す。
 *
 * 事実の言葉は、画面のカードと同じ(`inputFactRows`)。カードが、帯と回の行に重なるので省く行も、ここでは全部出す。
 * 最後の文と補足は、書いた人の言葉なので、1行ごとに線を付けて出す(`bordered`)。後ろの「実行」の節を偽れない。
 * 最後の文は、エージェントが書いたもので、サーバーが確かめていないことを添える。
 * 答える前は、続けるコマンドを添える。答えた後は、補足と、続きを始めることを添える。
 */
function inputRequestLines(detail: Detail, env: RenderEnv): string[] {
  const request = detail.inputRequest;
  if (request === null) return [];
  return [
    env.style.bold("入力待ち"),
    ...formatPairs(
      factPairs(
        inputFactRows(request.failureKind, request.facts, { withReason: true }),
        env,
      ),
      "  ",
      env.width === undefined ? undefined : Math.min(env.width, READING_WIDTH),
    ),
    ...inputRequestTail(request, detail, env),
    "",
  ];
}

/**
 * 修正の実行が、依頼の中身に返した答えの節。答えのある実行ごとに、新しい順に出す。
 *
 * 実行の数と、依頼した時刻の下に、中身を並び順に出す。答えのある中身は、その下に、答えの種類と答えを出す。
 * 中身も答えも、エージェントか人が書いた文なので、1行ごとに線を付けて出す(`bordered`)。後ろの節を偽れない。
 * Markdown は、`bordered` の決まりで整える。
 * レビューの指摘への答えは、結果を出さない出力(`showReview` が偽)では、中身を出さず、読み方を1行で出す。
 * 答えの下には、GitHub への返信の投稿の状態を、1行で出す。書いたコメントがあれば、その URL も添える。
 * 失敗か中止で終わった依頼には、PR への知らせの投稿の状態を、中身の後に出す。
 * 中身が何も答えを持たず、知らせもない実行は、出さない。
 */
function replyLines(
  runs: Runs,
  env: RenderEnv,
  number: number,
  showReview: boolean,
): string[][] {
  const { style } = env;
  const postText = (post: Post, kind: "reply" | "notice") => {
    const line = replyPostLine(post, kind);
    return dimSentence(
      line.link === null ? line.text : `${line.text} · ${line.link}`,
      env,
    );
  };
  // 返信したスレッドを解決した結果があれば、返信の投稿の状態の次の行に出す。
  const threadText = (post: Post): string[] => {
    const line = threadResolveLine(post);
    return line === null ? [] : dimSentence(line, env);
  };
  // レビューの指摘への答えは、結果の一部である。結果と同じく、端末でない出力には、頼まれたときだけ出す。
  const isWithheldReply = (entry: Entry) =>
    !showReview &&
    entry.reply !== null &&
    (entry.kind === "review_finding" || entry.finding !== null);
  return runs.flatMap((run) => {
    const request = run.changeRequest;
    if (
      request === null ||
      (request.entries.every((entry) => entry.reply === null) &&
        request.notice === null)
    ) {
      return [];
    }
    const at = formatDateTime(
      new Date(request.requestedAt),
      env.now,
      env.timeZone,
    );
    return [
      [
        style.bold("修正依頼の答え"),
        `  ${style.dim(`${attemptText(run.attempt)} · ${at}に依頼`)}`,
        ...request.entries.flatMap((entry, index) => [
          ...(index === 0 ? [] : [""]),
          ...entryHeader(entry, env),
          ...bordered(entryText(entry), "内容はありません。", env),
          ...(entry.reply === null
            ? []
            : [
                `  ${style.dim(REPLY_KIND_LABELS[entry.reply.kind])}`,
                ...(isWithheldReply(entry)
                  ? []
                  : bordered(entry.reply.body, "内容はありません。", env)),
                ...(entry.reply.post === null
                  ? []
                  : [
                      ...postText(entry.reply.post, "reply"),
                      ...threadText(entry.reply.post),
                    ]),
              ]),
        ]),
        ...(request.entries.some(isWithheldReply)
          ? ["", ...dimSentence(replyWithheldText(number), env)]
          : []),
        ...(request.notice === null
          ? []
          : ["", ...postText(request.notice, "notice")]),
      ],
    ];
  });
}

/**
 * PR 前のレビューの節の行。レビューごとに1行で、回、レビューした先頭のコミット、結果、費用を並べる。
 *
 * 指摘の文と概要は、エージェントが書いた文なので、出さない。結果は、数と理由だけである。
 * 設定のほかの理由で対象にした記録は、結果の後ろに、そのことを添える。
 * 結果の句は、画面と同じ関数で作る(`prePrReviewResultWithNote`)。
 * 上限のために終わらなかったか見送ったものは、次の行に、その上限を変えられる場所を添える。どの回にも記録がなければ、節ごと出さない。
 */
function prePrReviewLines(runs: Runs, env: RenderEnv): string[] {
  const rows = runs.flatMap((run) =>
    run.prePrReviews.flatMap((review) => [
      `  ${attemptText(run.attempt)} · ${shortSha(review.headSha)} · ${prePrReviewResultWithNote(review)} · ${formatUsd(review.costUsd)}`,
      ...placeLines(prePrReviewLimitPlaceText(review), env),
    ]),
  );
  return rows.length === 0
    ? []
    : [env.style.bold(PRE_PR_REVIEW_LABEL), ...rows];
}

// 文書の中身の行。見出しを付けた節ごとに、端末の外では出さない。
// 文書の文は、エージェントが書いたものなので、本文は、1行ごとに線を付けて出す(`bordered`)。後ろの節を偽れない。
// Markdown は、`bordered` の決まりで整える。並びは、1行に直して出す。
function requirementsBody(
  requirements: NonNullable<Run["requirements"]>,
  env: RenderEnv,
): string[] {
  const { style } = env;
  return [
    ...bordered(requirements.summary, "", env),
    ...listLines(
      style.bold(REQUIREMENTS_SECTION_LABELS.outOfScope),
      requirements.outOfScope,
      env,
    ),
    ...listLines(
      style.bold(REQUIREMENTS_SECTION_LABELS.openQuestions),
      requirements.openQuestions,
      env,
    ),
    ...numberedLines(
      style.bold(REQUIREMENTS_SECTION_LABELS.acceptanceCriteria),
      requirements.acceptanceCriteria,
      env,
    ),
    ...numberedLines(
      style.bold(REQUIREMENTS_SECTION_LABELS.constraints),
      // 欄を持たない古いサーバーの応答では undefined である。
      requirements.constraints ?? [],
      env,
    ),
  ];
}

// 直しの節を書くのに読む、実行の欄。欄を持たない古いサーバーの応答では、直しは undefined である。
type RevisedRun = {
  readonly result: Run["result"];
  readonly mockupRevisions: readonly MockupRevisionView[] | undefined;
};

function designBody(
  design: NonNullable<Run["design"]>,
  run: RevisedRun,
  env: RenderEnv,
): string[] {
  const { style } = env;
  return [
    ...bordered(design.summary, "", env),
    "",
    `  ${style.bold(DESIGN_SECTION_LABELS.approach)}`,
    ...bordered(design.approach, "", env),
    // 欄を持たない古いサーバーの応答では undefined である。次の節も同じである。
    ...decisionSections(design.decision ?? null).flatMap(({ title, items }) =>
      listLines(style.bold(title), items, env),
    ),
    ...designDetailsLines(design.details ?? null, env),
    ...mockupLines(design, env, true),
    ...mockupRevisionLines(run, env, true),
    ...listLines(style.bold(DESIGN_SECTION_LABELS.files), design.files, env),
    ...listLines(
      style.bold(DESIGN_SECTION_LABELS.openQuestions),
      design.openQuestions,
      env,
    ),
    ...splitLines(design.split, env, true),
    ...refutationLines(refutationOf(design), env, true),
  ];
}

// 上限を変えられる場所の行。上限の理由でなければ、何も出さない。
function placeLines(place: string | undefined, env: RenderEnv): string[] {
  return place === undefined ? [] : dimSentence(place, env);
}

// 画面のモックアップの1行と、仮に決めたことの並び。見本は端末で描けないので、画面で見るよう伝える。仮に決めたことは、エージェントが書いた文なので、端末の外では出さない。
// 欄を持たない古いサーバーの応答では undefined なので、何も出さない。
function mockupLines(
  { mockup }: NonNullable<Run["design"]>,
  env: RenderEnv,
  showText: boolean,
): string[] {
  return mockup == null
    ? []
    : [
        "",
        ...dimSentence(mockupLine(mockup, showText), env),
        ...placeLines(mockupLimitPlaceText(mockup), env),
        ...(showText && mockup.outcome === "drawn"
          ? listLines(
              env.style.bold(MOCKUP_ASSUMPTIONS_LABEL),
              // 欄を持たない古いサーバーの応答では undefined である。
              mockup.assumptions ?? [],
              env,
            )
          : []),
      ];
}

// 人が頼んだ、画面のモックアップの直し。古い順に、結果、費用、時間、注文、場所、理由を並べる。
// 注文は、人か、人が判断を任せたエージェントが送った文で、実行のエージェントの文ではないので、端末の外でも出す。場所の文と、直さなかった理由は、エージェントが書いた文なので、出さない。
// 欄を持たない古いサーバーの応答では undefined なので、何も出さない。
function mockupRevisionLines(
  run: RevisedRun,
  env: RenderEnv,
  showText: boolean,
): string[] {
  const { style } = env;
  const { mockupRevisions: revisions } = run;
  if (revisions === undefined || revisions.length === 0) return [];
  return [
    "",
    `  ${style.bold(MOCKUP_REVISION_LABEL)}`,
    ...revisions.flatMap((revision) => {
      const places = mockupRevisionPlacesText(revision, showText);
      const reason = mockupRevisionReasonText(revision, showText);
      const spent = mockupRevisionSpentText(revision, run.result);
      return [
        ...dimSentence(
          [
            mockupRevisionNumberText(revision),
            mockupRevisionResultText(revision, run.result),
            ...(spent === undefined ? [] : [spent]),
          ].join(" · "),
          env,
        ),
        ...bordered(revision.note, "", env),
        ...(places === undefined
          ? []
          : dimSentence(`場所: ${toOneLine(places)}`, env)),
        ...(reason === undefined
          ? []
          : dimSentence(`理由: ${toOneLine(reason)}`, env)),
        ...placeLines(mockupRevisionLimitPlaceText(revision), env),
      ];
    }),
  ];
}

// 反証の記録。欄を持たない古いサーバーの応答では undefined なので、記録がないものとして扱う。
function refutationOf(
  design: NonNullable<Run["design"]>,
): DesignRefutationView | null {
  return design.refutation ?? null;
}

/**
 * 設計の反証の行。結果の1行の後に、反論ごとの、印、指す所、答え、題、本文、証拠、答えの理由と、受け取らなかった反論を並べる。
 *
 * 結果の1行は、ファクトリーが数えた件数と、決めた理由だけなので、端末の外(`showText` が偽)でも出す。
 * 反論と答えは、エージェントが書いた文なので、端末の外では出さない。
 */
function refutationLines(
  refutation: DesignRefutationView | null,
  env: RenderEnv,
  showText: boolean,
): string[] {
  const { style } = env;
  const cost =
    refutation === null || refutation.outcome === "skipped"
      ? ""
      : ` · ${formatUsd(refutation.costUsd)}`;
  const result = `${refutationLine(refutation)}${cost}`;
  const place = placeLines(refutationLimitPlaceText(refutation), env);
  if (refutation === null || !showText) {
    return ["", ...dimSentence(result, env), ...place];
  }
  return [
    "",
    `  ${style.bold(REFUTATION_TEXTS.label)}`,
    ...dimSentence(`${refutationResultText(refutation)}${cost}`, env),
    ...place,
    ...refutation.objections.flatMap((objection, index) =>
      objectionLines(objection, index, env),
    ),
    ...listLines(
      style.bold(REFUTATION_TEXTS.dropped),
      refutation.dropped.map(
        ({ label, title, reason }) =>
          `${REVIEW_FINDING_LABEL_TEXT[label]} ${title}（${dropReasonText(reason)}）`,
      ),
      env,
    ),
  ];
}

function objectionLines(
  { label, about, title, body, evidence, answer }: ObjectionView,
  index: number,
  env: RenderEnv,
): string[] {
  const facts = [
    REVIEW_FINDING_LABEL_TEXT[label],
    objectionSubjectText(about),
    answer === null
      ? REFUTATION_TEXTS.unanswered
      : REFUTATION_TEXTS.answers[answer.status],
  ].join(" · ");
  return [
    "",
    ...sentence(toOneLine(title), env, `  ${index + 1}. `),
    ...dimSentence(facts, env),
    ...bordered(body, "", env),
    ...dimSentence(
      `${REFUTATION_TEXTS.evidence}: ${evidence.map(objectionEvidenceText).join("、")}`,
      env,
    ),
    ...(answer === null
      ? []
      : [
          ...dimSentence(REFUTATION_TEXTS.reasons[answer.status], env),
          ...bordered(answer.reason, "", env),
        ]),
  ];
}

// 影響の範囲と、当てはまる節と、当てはまらない節の名前。欄を足す前に保存した設計は、何も出さない。
function designDetailsLines(
  details: NonNullable<Run["design"]>["details"],
  env: RenderEnv,
): string[] {
  if (details === null) return [];
  const { style } = env;
  const notApplicable = notApplicableSectionsText(details.sections);
  return [
    { title: DESIGN_SECTION_LABELS.impact, text: details.impact },
    ...details.sections.map(({ kind, text }) => ({
      title: DESIGN_SECTION_TITLES[kind],
      text,
    })),
  ]
    .flatMap(({ title, text }) => [
      "",
      `  ${style.bold(title)}`,
      ...bordered(text, "", env),
    ])
    .concat(
      notApplicable === undefined ? [] : ["", `  ${style.dim(notApplicable)}`],
    );
}

/**
 * 設計の分ける案の行。サブタスクごとに、順番、題、受け持つ受け入れ条件、ブロック元、説明を、順番の順に並べる。
 *
 * 題と説明と、分けない理由は、エージェントが書いた文なので、端末の外(`showText` が偽)では出さない。
 * 番号(順番、受け持つ受け入れ条件、ブロック元)は、ファクトリーが確かめた値なので、端末の外でも出す。
 * 分けない設計は、分けない理由を出す。理由もなければ、何も出さない。案の欄のない設計も、何も出さない。
 */
function splitLines(
  split: NonNullable<Run["design"]>["split"],
  env: RenderEnv,
  showText: boolean,
): string[] {
  const { style } = env;
  if (split === null) return [];
  if (split.children.length === 0) {
    return showText && split.noSplitReason !== ""
      ? [
          "",
          `  ${style.bold(DESIGN_SPLIT_TEXTS.noSplitReason)}`,
          ...bordered(split.noSplitReason, "", env),
        ]
      : [];
  }
  return [
    "",
    `  ${style.bold(DESIGN_SPLIT_TEXTS.heading)}`,
    ...orderedSplitChildren(split).flatMap((child) =>
      showText
        ? [
            `  ${style.bold(`${child.order}. ${toOneLine(child.title)}`)}`,
            `  ${style.dim(splitChildFactsText(child))}`,
            ...bordered(child.description, "", env),
          ]
        : [`  ${child.order}. ${style.dim(splitChildFactsText(child))}`],
    ),
  ];
}

/**
 * 要件か設計の節の行。文書を記録した回ごとに、回、費用、文書の中身を並べる。画面の「要件」「設計」の行を開いたときと同じ順と名前である。
 *
 * 文書の文は、エージェントが書いたものなので、本文は、1行ごとに線を付けて出す(`bordered`)。後ろの節を偽れない。
 * 端末でない出力(`showReview` が偽)では、文を出さず、読み方を1行で出す。
 * どの回にもその文書がなければ、節ごと出さない。
 */
function gateDocumentLines(
  document: GateDocument,
  runs: Runs,
  number: number,
  env: RenderEnv,
  showReview: boolean,
): string[] {
  const { style } = env;
  const blocks = runs.flatMap((run) => {
    // 文書の中身と、本文の行を作る関数を、文書ごとに組にする。中身がなければ null。
    const requirements = run.requirements;
    const design = run.design;
    const written = byDocument(document, {
      requirements: () =>
        requirements === null
          ? null
          : {
              content: requirements,
              bodyLines: () => requirementsBody(requirements, env),
            },
      design: () =>
        design === null
          ? null
          : {
              content: design,
              bodyLines: () => designBody(design, run, env),
            },
    });
    const redo = byDocument(document, {
      requirements: () => run.requirementsRedo,
      design: () => run.designRedo,
    });
    if (written === null && redo === null) return [];
    // やり直しの注文は、人か、人が判断を任せたエージェントが送った文で、実行のエージェントが書いた文ではない。端末の外でも出す(入力待ちの補足と同じ)。
    // 文書を書き終える前の、やり直しの回も、注文を出す。
    const note =
      redo === null
        ? []
        : [
            `  ${style.bold(redoNoteLabel(redo.entry))}`,
            ...bordered(redo.note, "", env),
          ];
    if (written === null) {
      return [[`  ${style.dim(attemptText(run.attempt))}`, ...note]];
    }
    // 注文の後は、空の行で区切る。注文のない回には、足さない。
    const noteBlock = note.length === 0 ? [] : [...note, ""];
    // 承認した文書には、画面の行と同じく、承認した時刻と、MCP からかを添える。
    const approved = approvedTextOf(written.content, env.now, env.timeZone);
    const facts = [
      attemptText(run.attempt),
      formatUsd(written.content.costUsd),
      ...(approved === undefined ? [] : [approved]),
    ];
    const head = `  ${style.dim(facts.join(" · "))}`;
    if (!showReview) {
      return [
        [
          head,
          ...noteBlock,
          ...dimSentence(gateWithheldText(document, number), env),
          // 分ける案の番号は、端末の外でも出す。題と説明は出さない。
          // 要件の節には出さない。要件と設計の両方を持つ回で、2回出ないようにするため。
          ...(document !== "design" || design === null
            ? []
            : [
                ...mockupLines(design, env, false),
                ...mockupRevisionLines(run, env, false),
                ...splitLines(design.split, env, false),
                ...refutationLines(refutationOf(design), env, false),
              ]),
        ],
      ];
    }
    return [[head, ...noteBlock, ...written.bodyLines()]];
  });
  if (blocks.length === 0) return [];
  return [
    style.bold(GATE_DOCUMENT_TEXTS[document].label),
    ...blocks.flatMap((block, index) => (index === 0 ? block : ["", ...block])),
  ];
}

// 回の下に添える、失敗や一時停止の理由。
function runReason(
  run: Safe<Run>,
  detail: Detail,
  env: RenderEnv,
): string | undefined {
  if (run.failureKind !== null) {
    return failureTextWithPlace({ ...run, failureKind: run.failureKind });
  }
  return pauseText(run, env, continuationHoldOf(detail));
}

// 回の下に添える、指摘を元のタスクの修正に渡したかの1行。修正の後の再レビューの状態も、同じ行に続ける。ファクトリーが作った PR のレビュー(元のタスクを持つタスク)だけが持つ。
function handoffNote(
  run: Safe<Run>,
  originItem: Detail["originItem"],
): string | undefined {
  if (originItem === null) return undefined;
  return runHandoffLine(run, originItem) ?? undefined;
}

// 回の下に添える、push した変更の要約の1行。残していない実行は持たない。
function changeSummaryNote(run: Safe<Run>): string | undefined {
  return run.changeSummary === null
    ? undefined
    : changeSummaryLine(run.changeSummary);
}

// 回の下に添える、注意が必要な変更の1行。変更の要約を残していない実行と、当たる変更がない実行は持たない。
function cautionNote(run: Safe<Run>): string | undefined {
  return run.changeSummary === null
    ? undefined
    : cautionLine(run.changeSummary.flags);
}

// 回の下に添える、PR 後のレビューを自動で頼んだことの1行。頼んでいない実行は持たない。
function autoReviewNote(run: Safe<Run>): string | undefined {
  return run.autoReview === null ? undefined : autoReviewLine(run.autoReview);
}

// 回の下に添える行を、あるものだけ、点でつなぐ。1つもなければ undefined。
function joinedNotes(
  ...notes: readonly (string | undefined)[]
): string | undefined {
  const present = notes.filter((note) => note !== undefined);
  return present.length === 0 ? undefined : present.join(" · ");
}

// 実行の結果の色。失敗は赤にする。止まりは赤にせず、入力待ちの節の見出しと同じ太字にする。人の答えを待つ質問なので、事故の色にしない。
function runResultPaint(
  run: Safe<Run>,
  style: RenderEnv["style"],
): ((text: string) => string) | undefined {
  if (isStopRun(run)) return style.bold;
  return run.result === "failed" ? style.red : undefined;
}

// 実行の行の頭の印。成功は `✓`、失敗は `✗`、進行中は `›`、止まったものと中止は `-`、人の答えを待っているものは `!` である。
// 人を待っているのは、答えを待つ止まりと、要件か設計の確認を待つ一時停止で、どちらも今の実行だけである。
function runMarkOf(run: Safe<Run>, waiting: boolean): MarkKind {
  if (waiting) return "attention";
  switch (run.result) {
    case "succeeded":
      return "done";
    case "failed":
      return isStopRun(run) ? "idle" : "failed";
    case "running":
      return "running";
    case "paused":
    case "canceled":
      return "idle";
  }
}

function runRow(
  run: Safe<Run>,
  detail: Detail,
  env: RenderEnv,
  mark: MarkKind,
): Row {
  const { style } = env;
  const { kind, originItem } = detail;
  // 既定のブランチを取り込んだことは、失敗の理由や変更の要約とは別の行に、結果によらず出す。
  const tail = [
    ...[
      ...resolvesConflictLines(run),
      ...closedOverMcpLines(run),
      ...pushAllowedOverMcpLines(run),
    ].flatMap((line) => dimSentence(line, env, "    ")),
    ...failureTailLines(run, detail.number, env),
    ...costBreakdownLines(run, kind, env),
  ];
  const modelAndEffort = modelAndEffortText(run);
  const place = runPlaceText(run);
  const details = [
    ...(run.originRunId === null ? [] : [revisionMarkOf(run)]),
    phaseText(run, kind),
    formatDateTime(new Date(run.startedAt), env.now, env.timeZone),
    runTimeText(run, env.now.getTime()),
    formatUsd(run.costUsd),
    ...(place === undefined ? [] : [place]),
    ...(run.prNumber === null ? [] : [`PR #${run.prNumber}`]),
    // 版が変わったことに気づけるよう、実行の起動が使った claude の版を、使った順に出す。知らせた起動がなければ出さない。
    ...(run.claudeCodeVersions.length === 0
      ? []
      : [claudeCodeVersionsText(run.claudeCodeVersions)]),
    // 動いたモデルと、実際に使われた effort も、版の隣に出す。指定どおりに動いたかを、読む人が確かめられるようにするため。
    ...(modelAndEffort === undefined ? [] : [modelAndEffort]),
  ].join(" · ");
  // 失敗か一時停止の理由は、その回の行を1つだけで使う。
  // 指摘を渡したかの行と、変更の要約の行と、注意が必要な変更の行は、あるものを点でつなぐ。この順である。
  // 要約は、push した実行と、レビューの実行が持つ。指摘を渡す判断は、レビューの実行だけが持つ。
  // PR 後のレビューを自動で頼んだことは、PR を作った実行だけが持ち、注意が必要な変更の後に並ぶ。
  const reason =
    runReason(run, detail, env) ??
    joinedNotes(
      handoffNote(run, originItem),
      changeSummaryNote(run),
      cautionNote(run),
      autoReviewNote(run),
    );
  return {
    cells: [
      markedCell(style, mark, attemptText(run.attempt), style.dim),
      {
        text: runResultLabelOf(run),
        paint: runResultPaint(run, style),
      },
      { text: details, paint: style.dim },
    ],
    ...(reason === undefined ? {} : { note: { text: reason } }),
    ...(tail.length === 0 ? {} : { after: tail }),
  };
}

// 実行の行の下に出す、工程ごとの費用の内訳。画面には出さないので、工程ごとの合計を読めるのは、ここだけである。
// モデルと effort の名前は、エージェントの実行が送った記録の値である。`formatTable` が、1行に直して出す。
function costBreakdownLines(
  run: Safe<Run>,
  kind: Detail["kind"],
  env: RenderEnv,
): string[] {
  // 欄を持たない古いサーバーの応答では undefined である。
  const breakdown = run.costBreakdown ?? null;
  if (breakdown === null) return [];
  const { style } = env;
  const cell = (text: string): Cell => ({ text, paint: style.dim });
  return [
    `    ${style.dim(COST_BREAKDOWN_HEADING)}`,
    ...formatTable(
      costBreakdownRows(breakdown, kind).map((row) => ({
        cells: [
          // 工程の中の組の行は、上の行の工程の続きなので、工程名を重ねない。
          cell(row.kind === "part" ? "" : row.step),
          cell(row.modelAndEffort ?? ""),
          cell(row.cost),
        ],
      })),
      {
        align: ["left", "left", "right"],
        flex: 1,
        indent: "      ",
        width: env.width,
        overflow: "wrap",
      },
    ),
  ];
}

// 失敗の詳細の末尾に出す行の数。検証の出力は、末尾に、落ちた理由があることが多い。
const FAILURE_TAIL_LINES = 8;

// 失敗の詳細の字下げと、線と、線の後ろの空白(`    │ `)。線は、全角と数えうるので、広い方で数える。
const FAILURE_PREFIX_WIDTH = displayWidth(`    ${BORDER} `, {
  ambiguousWide: true,
});

// 失敗の詳細のうち、線の中に出す出力。画面の箱(`failureOutput`)と同じく、ほかの行が言うことを重ねない。
// 何もコミットしなかったことを言う固定文だけの詳細は、理由の行と同じことを言うので、出さない。
// 通らなかった検証の見出しの行(`failedCheckHeader`)は、名前を別の行に出すので、省く。
// 見出しは、末尾の空白を落とす前に調べる。検証が何も出力しなかった詳細は、見出しと改行だけであるため。
// 画面は、出力が空のとき `no_output` として箱を出さない。ここでは空の文字を返し、名前の行だけを出す。
function failureOutputOf(run: Safe<Run>): string {
  const detail = run.failureDetail ?? "";
  if (
    run.failureKind === "no_commits" &&
    detail.trimEnd() === NO_COMMITS_DETAIL
  ) {
    return "";
  }
  const header =
    run.failedCheck === null ? null : failedCheckHeader(run.failedCheck);
  const output =
    header !== null && detail.startsWith(header)
      ? detail.slice(header.length)
      : detail;
  return output.trimEnd();
}

/**
 * 失敗した実行と、入力待ちで止まった実行の行の下に出す、通らなかった検証の名前と、失敗の詳細の末尾。
 *
 * 詳細は、検証やコマンドの出力を含み、エージェントやリポジトリが書いた文でありうる。1行ごとに線を付けて、後ろの行を偽れないようにする。
 * 端末の幅が決まっていれば、1行を幅で切る。出力を折ると、末尾の数行が読めなくなるため。
 * 長いときは、末尾だけを出し、省いた行の数と、全文の読み方を添える。
 */
function failureTailLines(
  run: Safe<Run>,
  itemNumber: number,
  env: RenderEnv,
): string[] {
  if (run.result !== "failed") return [];
  const { style } = env;
  const check =
    run.failedCheck === null
      ? []
      : [`    ${style.dim(`通らなかった検証: ${toOneLine(run.failedCheck)}`)}`];
  const detail = failureOutputOf(run);
  if (detail.trim() === "") return check;
  const all = detail
    .replace(/^\n+/, "")
    .split(/\r?\n/)
    .map((line) => expandTabs(line).trimEnd());
  const shown = all.slice(-FAILURE_TAIL_LINES);
  const omitted = all.length - shown.length;
  const room =
    env.width === undefined ? undefined : env.width - FAILURE_PREFIX_WIDTH;
  return [
    ...check,
    ...(omitted === 0
      ? []
      : [
          `    ${style.dim(`先頭の${omitted}行を省きました。全文: ${COMMAND_NAME} show ${itemNumber} --json`)}`,
        ]),
    ...shown.map((line) => {
      // 前置きと同じく、全角か半角か決まらない文字を全角と数える。全角で出す端末でも、折り返さないようにする。
      const text =
        room === undefined
          ? line
          : truncate(line, room, { ambiguousWide: true });
      return `    ${style.dim(BORDER)}${text === "" ? "" : ` ${text}`}`;
    }),
  ];
}

type Report = NonNullable<Safe<Run>["report"]>;

// 1行の項目の並び。サーバーの値を、1行に直して、字下げの箇条書きにする。折った行は、文字の始まりに揃える。
function bulletLines(items: readonly string[], env: RenderEnv): string[] {
  return items.flatMap((item) =>
    sentence(toOneLine(item), env, "    - ", "      "),
  );
}

// 結論の下の、確信度の1行。段があるときだけ出す。理由があれば、点でつなぐ。理由は、エージェントが書いた文なので、1行に直す。
function confidenceLines(report: Report, env: RenderEnv): string[] {
  if (report.confidence === null) return [];
  const label = confidenceLabelText(report.confidence);
  const reason = toOneLine(report.confidenceReason ?? "");
  return dimSentence(
    reason === "" ? label : `${label} · ${reason}`,
    env,
    "    ",
  );
}

/**
 * 調査報告の行。概要、調べた範囲、結論、確信度、確かめていないこと、次の一手、調査内容の順に出す。見出しの名前と順は、画面と同じ表(`INVESTIGATION_REPORT_HEADINGS`)である。空の欄は出さない。
 * 概要の文も調べた範囲もなければ、概要の見出しごと出さない。概要の文がなく、調べた範囲だけがあれば、見出しの下に調べた範囲だけを出す。
 *
 * 文は、エージェントが書いたものなので、本文は、1行ごとに線を付けて出す(`bordered`)。後ろの節を偽れない。
 * Markdown は、`bordered` の決まりで整える。リンクは、文字のまま出る。
 * 見出しと、参照と、1行の項目と、確信度の理由は、1行に直して出す。確信度は、結論の下に、線を付けずに1行で出す。
 * 決まった形の報告が得られなかった実行(`unstructured`)は、平文を、結論の見出しなしで出す。
 * 長さか件数の上限で省いた分があれば(`truncated`)、最後に、そのことを1行で添える。画面と同じ文である。
 */
function reportLines(report: Report, env: RenderEnv): string[] {
  const lines = reportBodyLines(report, env);
  return report.truncated
    ? [...lines, "", ...dimSentence(REPORT_TRUNCATED_TEXT, env)]
    : lines;
}

// 小見出しと、1行の項目の並び。項目がなければ、空の並び。
function listLines(
  label: string,
  items: readonly string[],
  env: RenderEnv,
): string[] {
  return items.length === 0
    ? []
    : ["", `  ${label}`, ...bulletLines(items, env)];
}

// 番号を付けた `listLines`。設計と反証が番号で指す、要件の条件に使う。番号は、桁をそろえる。
function numberedLines(
  label: string,
  items: readonly string[],
  env: RenderEnv,
): string[] {
  if (items.length === 0) return [];
  const width = String(items.length).length;
  return [
    "",
    `  ${label}`,
    ...items.flatMap((item, index) => {
      const mark = `    ${String(index + 1).padStart(width)}. `;
      return sentence(toOneLine(item), env, mark, " ".repeat(mark.length));
    }),
  ];
}

// 調査内容の1件。見出し、本文、参照の順。
function findingLines(
  finding: Report["findings"][number],
  index: number,
  env: RenderEnv,
): string[] {
  return [
    ...(index === 0 ? [] : [""]),
    ...sentence(toOneLine(finding.title), env, `  ${index + 1}. `),
    ...(finding.body.trim() === "" ? [] : bordered(finding.body, "", env)),
    ...(finding.references.length === 0
      ? []
      : [
          `    ${env.style.dim(`${INVESTIGATION_REPORT_HEADINGS.references}:`)}`,
          ...finding.references.flatMap((reference) =>
            sentence(toOneLine(reference), env, "      "),
          ),
        ]),
  ];
}

function reportBodyLines(report: Report, env: RenderEnv): string[] {
  const { style } = env;
  if (report.unstructured) {
    return bordered(report.conclusion, "結果はありません。", env);
  }
  const overview = report.overview?.trim() ?? "";
  const hasOverview = overview !== "" || report.scope.length > 0;
  return [
    ...(hasOverview
      ? [
          `  ${style.bold(INVESTIGATION_REPORT_HEADINGS.overview)}`,
          ...(overview === "" ? [] : bordered(overview, "", env)),
          ...listLines(
            style.bold(INVESTIGATION_REPORT_HEADINGS.scope),
            report.scope,
            env,
          ),
          "",
        ]
      : []),
    `  ${style.bold(INVESTIGATION_REPORT_HEADINGS.conclusion)}`,
    ...bordered(report.conclusion, "結論はありません。", env),
    ...confidenceLines(report, env),
    ...listLines(
      style.bold(INVESTIGATION_REPORT_HEADINGS.unverified),
      report.unverified,
      env,
    ),
    ...listLines(
      style.bold(INVESTIGATION_REPORT_HEADINGS.nextSteps),
      report.nextSteps,
      env,
    ),
    ...(report.findings.length === 0
      ? []
      : [
          "",
          `  ${style.bold(INVESTIGATION_REPORT_HEADINGS.findings)}`,
          ...report.findings.flatMap((finding, index) =>
            findingLines(finding, index, env),
          ),
        ]),
  ];
}

type ReviewReport = NonNullable<Safe<Run>["reviewReport"]>;

/**
 * レビュー報告の行。方式、レビューした版、概要、指摘、確かめていないこと、確かめたことの順に出す。
 * 画面の結果のタブは、ふつうの場合の事実を出さない(方式、レビューした版、投稿、読んだ場所)。端末には、ほかに読む場所がないので、すべて出す。
 *
 * 文は、エージェントが書いたものなので、本文は、1行ごとに線を付けて出す(`bordered`)。後ろの節を偽れない。
 * 指摘の場所と題は、1行に直して出す。題は、Markdown として読まない。
 * 方式とレビューした版は、ファクトリーが決めた事実で、線を付けずに出す。
 * 決まった形の報告が得られなかったレビュー(`unstructured`)は、指摘の節を出さない。
 * 長さか件数の上限で省いた分があれば(`truncated`)、そのことを1行で添える。画面と同じ文である。
 * 最後に、投稿の状態と、読んだ場所を添える(`postLines`)。
 */
function reviewLines(
  report: ReviewReport,
  post: Safe<Run>["reviewPost"],
  fixes: Safe<Run>["findingFixes"],
  env: RenderEnv,
  canRetry: boolean,
): string[] {
  const { style } = env;
  const findings = report.findings.flatMap((finding, index) => {
    const fix = fixes.find((entry) => entry.index === index);
    const mark = [
      REVIEW_FINDING_LABEL_TEXT[finding.label],
      ...(finding.depth === null
        ? []
        : [REVIEW_FINDING_DEPTH_TEXT[finding.depth]]),
    ].join(" · ");
    const place = `${mark} · ${toOneLine(findingLocationText(finding))}`;
    return [
      ...(index === 0 ? [] : [""]),
      ...dimSentence(
        fix === undefined
          ? place
          : `${place} · ${FINDING_FIX_LABELS[fix.status]}`,
        env,
        `  ${index + 1}. `,
      ),
      ...(finding.title === ""
        ? []
        : sentence(toOneLine(finding.title), env, "     ")),
      ...(finding.body.trim() === "" ? [] : bordered(finding.body, "", env)),
      ...(finding.checked.length === 0
        ? []
        : [
            `     ${style.dim(`${REVIEW_REPORT_HEADINGS.checked}(引用)`)}`,
            ...bordered(
              finding.checked.map((item) => `- ${item}`).join("\n"),
              "",
              env,
            ),
          ]),
      // 見送った理由と答えは、修正の実行が書いた文なので、線を付けて出す。
      ...(fix === undefined || !("reply" in fix)
        ? []
        : [
            `     ${style.dim(`${FINDING_REPLY_LABELS[fix.status]}(引用)`)}`,
            ...bordered(fix.reply, "", env),
          ]),
    ];
  });
  return [
    ...sentence(reviewModeText(report), env),
    // 動かさなかった理由は、エージェントが書いた文を含む。方式の行には混ぜず、線を付けて別に出す。
    ...(report.stopReason === null
      ? []
      : [
          `  ${style.dim(`${reviewStopReasonLabel(report)}(引用)`)}`,
          ...bordered(report.stopReason, "", env),
        ]),
    `  ${style.dim(`レビューしたコミット: ${shortSha(report.headSha)}`)}`,
    "",
    `  ${style.bold(REVIEW_REPORT_HEADINGS.summary)}`,
    ...bordered(report.summary, "概要はありません。", env),
    ...(report.unstructured
      ? []
      : [
          "",
          `  ${style.bold(REVIEW_REPORT_HEADINGS.findings)}`,
          ...(report.findings.length === 0
            ? dimSentence(NO_FINDINGS_TEXT, env)
            : findings),
        ]),
    ...listLines(
      style.bold(REVIEW_REPORT_HEADINGS.unverified),
      report.unverified,
      env,
    ),
    ...listLines(
      style.bold(REVIEW_REPORT_HEADINGS.checked),
      report.checked,
      env,
    ),
    ...(report.truncated
      ? ["", ...dimSentence(REPORT_TRUNCATED_TEXT, env)]
      : []),
    "",
    ...postLines(post, env, canRetry),
  ];
}

/**
 * 再レビューの始まり方と、投稿の状態と、読んだ場所の行。画面の「再レビュー」と「投稿」と「読んだ場所」と同じ言葉である。
 *
 * ファクトリーが決めた文だけなので、結果を出さない出力にも、添える。
 * 書いたレビューのリンクがあれば、最後に出す。
 * タスクをやり直せるとき(`canRetry`)だけ、止まった投稿の文に、「やり直す」でやり直せることが添わる(`reviewPostFacts`)。
 */
function postLines(
  post: Safe<Run>["reviewPost"],
  env: RenderEnv,
  canRetry: boolean,
): string[] {
  if (post === null) return [];
  const facts = reviewPostFacts(post, canRetry);
  const reads = reviewReadsText(post);
  const rerun = rereviewFacts(post);
  // 最初の行は見出しの後ろに続け、次の行は、見出しの後ろの文字に揃える。
  const labeled = (label: string, lines: readonly string[]) =>
    lines.flatMap((line, index) =>
      index === 0
        ? dimSentence(`${label}: ${line}`, env, "  ", "    ")
        : dimSentence(line, env, "    "),
    );
  return [
    ...(rerun === null ? [] : labeled(REVIEW_RERUN_LABEL, rerun)),
    ...labeled(REVIEW_POST_LABEL, facts.lines),
    ...(facts.url === null ? [] : dimSentence(facts.url, env, "    ")),
    ...labeled(REVIEW_THREADS_LABEL, threadResolveLines(post)),
    ...(reads === null
      ? []
      : dimSentence(`${REVIEW_READS_LABEL}: ${reads}`, env, "  ", "    ")),
  ];
}

// 結果を出さない出力で、レビューの指摘への答えの代わりに出す1行。
function replyWithheldText(number: number): string {
  return `答えは端末でないため表示していません。端末で ${COMMAND_NAME} show ${number} を開いて読んでください`;
}

/**
 * 結果の節。今の実行が、調査報告かレビュー報告を持つときだけ出す。
 *
 * 完了にできるとき(`confirmRunId`)は、完了にする操作を、最後に添える。
 */
function resultLines(
  detail: Detail,
  runs: Runs,
  env: RenderEnv,
  showReview: boolean,
): string[] {
  const run = currentRunOf(detail.status, runs);
  if (run === undefined) return [];
  const { style } = env;
  const at = formatDateTime(new Date(run.startedAt), env.now, env.timeZone);
  if (detail.kind === "review") {
    // やり直せるのは、確認待ちのタスクである(画面の帯の「やり直す」と同じ。`itemActionsOf`)。
    const canRetry = detail.status === "reported";
    const heading = style.bold(REVIEW_RESULT_LABEL);
    const when = `  ${style.dim(`${attemptText(run.attempt)} · ${at}`)}`;
    if (run.reviewReport === null) {
      return run.reviewReportUnreadable
        ? [heading, when, ...sentence(REVIEW_UNREADABLE_TEXT, env), ""]
        : [];
    }
    // 結果は、エージェントが書いた文を含む。端末でない出力(エージェントが読みうる)には、頼まれたときだけ出す。
    if (!showReview) {
      return [
        heading,
        when,
        ...dimSentence(
          `結果は端末でないため表示していません。端末で ${COMMAND_NAME} show ${detail.number} を開いて読んでください`,
          env,
        ),
        ...postLines(run.reviewPost, env, canRetry),
        "",
      ];
    }
    return [
      heading,
      when,
      ...reviewLines(
        run.reviewReport,
        run.reviewPost,
        run.findingFixes,
        env,
        canRetry,
      ),
      ...(detail.confirmRunId === null
        ? []
        : [
            "",
            ...dimSentence(
              `読んだら: ${COMMAND_NAME} confirm ${detail.number} --run ${run.attempt}`,
              env,
            ),
          ]),
      // 投稿していないレビューは、読んだ後に、GitHub へ投稿するよう頼める。画面の投稿の行のボタンと同じ操作である。
      ...(run.reviewPost?.requestable === true
        ? [
            "",
            ...dimSentence(
              `GitHub に投稿するには: ${COMMAND_NAME} post-review ${detail.number} --run ${run.attempt}`,
              env,
            ),
          ]
        : []),
      "",
    ];
  }
  // 保存した報告を読み戻せなかった実行は、「ない」とは別に、読めなかったことを伝える。
  if (run.report === null) {
    return run.reportUnreadable
      ? [
          style.bold("調査結果"),
          `  ${style.dim(`${attemptText(run.attempt)} · ${at}`)}`,
          ...sentence(REPORT_UNREADABLE_TEXT, env),
          "",
        ]
      : [];
  }
  return [
    style.bold("調査結果"),
    `  ${style.dim(`${attemptText(run.attempt)} · ${at}`)}`,
    ...reportLines(run.report, env),
    ...(detail.confirmRunId === null
      ? []
      : [
          "",
          ...dimSentence(
            `読んだら: ${COMMAND_NAME} confirm ${detail.number} --run ${run.attempt}`,
            env,
          ),
        ]),
    "",
  ];
}

/** 「PR のレビュー」の節に渡す、レビューのタスクの実行。新しい順。`unreadable` は、サーバーから読めなかったこと。 */
export type ReviewRuns = Runs | "unreadable";

// レビューの実行を、サーバーから読めなかったときの文。
const PR_REVIEW_UNREADABLE_TEXT = "PR のレビューを読み込めませんでした。";

// 失敗か中止で終わり、結果を持たないレビューの文。
const PR_REVIEW_NONE_TEXT = "レビュー結果はありません。";

// 終わって、もう結果が出ないレビューの状態。
const ENDED_REVIEW_STATUSES: readonly Detail["status"][] = [
  "failed",
  "canceled",
];

// 「PR のレビュー」の節の見出し。属性の「レビュー」の行が指す、レビューのタスクの最新の結果を出す。
const PR_REVIEW_HEADING = "PR のレビュー";

// 総評の見出しを切る幅。端末の幅が決まっていないときも、説明を折る幅(`READING_WIDTH`)で切る。
function headlineRoom(env: RenderEnv): number {
  return (
    Math.min(env.width ?? READING_WIDTH, READING_WIDTH) -
    DESCRIPTION_PREFIX_WIDTH
  );
}

// レビューの報告の概要の、最初の行。総評の見出しとして出す。Markdown の見出しの印は、1行に直す前に除く。
// 改行のない長い段落でも1行に収まるよう、線の中の幅で切る。全文は、次の行が案内するコマンドで読む。
// 全角か半角か決まらない文字は、線を折る幅と同じく、全角と数える。
function summaryHeadline(summary: string, env: RenderEnv): string {
  const first = summary
    .split("\n")
    .map((line) => toOneLine(line.replace(/^\s*#+\s+/, "")))
    .find((line) => line !== "");
  return first === undefined
    ? ""
    : truncate(first, headlineRoom(env), { ambiguousWide: true });
}

// 指摘の件数を、重さの順に、ある印だけ並べる。例: 「MUST 1 · IMO 2」。
function findingCountsText(report: ReviewReport): string {
  const counts = REVIEW_FINDING_LABELS.flatMap((label) => {
    const count = report.findings.filter(
      (finding) => finding.label === label,
    ).length;
    return count === 0 ? [] : [`${REVIEW_FINDING_LABEL_TEXT[label]} ${count}`];
  });
  return `指摘: ${counts.join(" · ")}`;
}

/**
 * 「PR のレビュー」の節。PR のレビューのタスクを持つタスク(属性の「レビュー」の行があるタスク)だけに出す。
 *
 * レビューのタスクの今の回(`currentRunOf`)を読む。今の回が報告を持たなければ、結果がないことを書く。
 * 実行を読めなかったとき(`unreadable`)は、そのことを1行で書く。
 * タスクの番号と状態、回と時刻、指摘の件数(重さごと)、指摘を修正に渡したか、総評の見出し、全文を読むコマンドの順に出す。
 * 総評の見出しは、エージェントが書いた文なので、線を付けて出し、結果の節と同じく、端末に出すときと `--result` を付けたときだけ出す。
 * 件数と、渡したかの行は、ファクトリーが決めた事実なので、いつも出す。
 */
function prReviewLines(
  detail: Detail,
  reviewRuns: ReviewRuns | undefined,
  env: RenderEnv,
  showReview: boolean,
): string[] {
  const review = detail.review;
  if (review === null || reviewRuns === undefined) return [];
  const { style } = env;
  const heading = style.bold(PR_REVIEW_HEADING);
  if (reviewRuns === "unreadable") {
    return [heading, ...sentence(PR_REVIEW_UNREADABLE_TEXT, env), ""];
  }
  // 選ぶ回は、レビューのタスクの `afktory show --result` と同じ、今の回である(`currentRunOf`)。案内するコマンドの中身と食い違わないようにするため。
  const current = currentRunOf(review.status, reviewRuns);
  const run =
    current !== undefined &&
    (current.reviewReport !== null || current.reviewReportUnreadable)
      ? current
      : undefined;
  const state = `${workItemRef(review.number)} ${reviewStateText(review)}`;
  const command = dimSentence(
    `全文を読むには: ${COMMAND_NAME} show ${review.number} --result`,
    env,
  );
  if (run === undefined) {
    return [
      heading,
      ...sentence(state, env),
      // 失敗か中止で終わったレビューは、待っても結果が出ないので、「まだ」と言わない。
      ...dimSentence(
        ENDED_REVIEW_STATUSES.includes(review.status)
          ? PR_REVIEW_NONE_TEXT
          : REVIEW_EMPTY_TEXT,
        env,
      ),
      "",
    ];
  }
  const at = formatDateTime(new Date(run.startedAt), env.now, env.timeZone);
  const head = sentence(`${state} · ${attemptText(run.attempt)} · ${at}`, env);
  const report = run.reviewReport;
  if (report === null) {
    return [heading, ...head, ...sentence(REVIEW_UNREADABLE_TEXT, env), ""];
  }
  const handoff = runHandoffLine(run, detail);
  const counts = report.unstructured
    ? []
    : dimSentence(
        report.findings.length === 0
          ? NO_FINDINGS_TEXT
          : findingCountsText(report),
        env,
      );
  const headline = summaryHeadline(report.summary, env);
  const summary = !showReview
    ? dimSentence(
        `総評は端末でないため表示していません。端末で ${COMMAND_NAME} show ${review.number} を開いて読んでください`,
        env,
      )
    : [
        `  ${style.dim(`${REVIEW_REPORT_HEADINGS.summary}(引用)`)}`,
        ...bordered(headline, "概要はありません。", env),
      ];
  return [
    heading,
    ...head,
    ...counts,
    ...(handoff === null ? [] : sentence(handoff, env)),
    ...summary,
    ...command,
    "",
  ];
}

// 次の見出し。折った行は、`flowLines` が見出しの幅で字下げして、文の頭に揃える。
const NEXT_STEP_LABEL = "次に";

// 題の下に出す、タスクで次に起きることの1文(`nextStepText`)。当たる決まりがなければ、行を出さない。
function nextStepLines(detail: Detail, runs: Runs, env: RenderEnv): string[] {
  const text = nextStepText(detail, runs);
  if (text === null) return [];
  return [
    ...flowLines(text, {
      first: `${env.style.bold(NEXT_STEP_LABEL)}  `,
      width: env.width,
    }),
    "",
  ];
}

// 残っている元の Issue を、閉じるか残すかを選ぶ、次に打つコマンド。閉じる予定が進んでいる間は、選べないので出さない。
function leftoverCommandLines(
  leftover: NonNullable<Detail["issueLeftover"]>,
  number: number,
  env: RenderEnv,
): string[] {
  if (leftover.state === "closing") return [];
  return [
    ...(leftover.closable
      ? dimSentence(`閉じるなら: ${COMMAND_NAME} close-issue ${number}`, env)
      : dimSentence(
          "PR と違うリポジトリの Issue なので、閉じるなら GitHub で閉じてください",
          env,
        )),
    ...dimSentence(
      `開いたまま残し、今後知らせないなら: ${COMMAND_NAME} keep-issue ${number}`,
      env,
    ),
  ];
}

/**
 * マージの後に残っている元の Issue の節。状態、Issue の URL、PR に入れなかった部分、次に打つコマンドを出す。
 *
 * 部分と理由は、エージェントが書いた文なので、1行ごとに線を付けて出す(`bordered`)。端末でない出力(`showReview` が偽)では、文を出さず、読み方を1行で出す。
 * 入れなかった部分を確かめられないときは、「なし」とは言わず、本文を読む PR の URL を出す。
 */
function issueLeftoverLines(
  detail: Detail,
  env: RenderEnv,
  showReview: boolean,
): string[] {
  const { issueLeftover: leftover, issue } = detail;
  if (leftover === null) return [];
  const { omissions, pullRequestUrl } = leftover;
  const lines = [
    env.style.bold("マージの後に残った元の Issue"),
    ...sentence(`${LEFTOVER_STATE_TITLES[leftover.state]}。`, env),
    ...(issue === null
      ? []
      : dimSentence(`${issueReference(issue)} ${issue.url}`, env)),
    ...sentence(`PR に入れなかった部分: ${omissionCountText(omissions)}`, env),
  ];
  if (omissions.kind === "unknown") {
    if (pullRequestUrl !== null) {
      lines.push(
        ...dimSentence(`PR の本文で確認してください: ${pullRequestUrl}`, env),
      );
    }
  } else if (omissions.parts.length > 0) {
    lines.push(
      ...(showReview
        ? bordered(
            omissions.parts
              .map((part) =>
                [
                  `- ${part.part}`,
                  ...(part.reason === null ? [] : [`  - 理由: ${part.reason}`]),
                  `  - ${OMISSION_DECIDER_TEXTS[part.decidedBy]}`,
                ].join("\n"),
              )
              .join("\n"),
            "",
            env,
          )
        : dimSentence(
            `部分と理由は端末でないため表示していません。端末で ${COMMAND_NAME} show ${detail.number} を開いて読んでください`,
            env,
          )),
    );
  }
  return [...lines, ...leftoverCommandLines(leftover, detail.number, env), ""];
}

/**
 * タスク1件の説明と、実行の履歴を、読む形にする。
 *
 * 属性は画面の詳細と同じ言葉で、「追加元」は画面以外から足したタスクだけに出す。
 * 説明は、左に線を引く。サーバーの値は、洗った型(`Safe`)でだけ受ける。
 * 調査とレビューのタスクは、説明の後ろに、結果を出す(`resultLines`)。
 * 実行の表の後ろに、修正の実行が依頼に返した答えを、依頼と一緒に出す(`replyLines`)。
 *
 * @param detail タスク。
 * @param runs 実行の記録。新しい順。
 * @param products 生きているプロダクト。名前を引く。
 * @param env 端末の状態と時刻。
 * @param screen このタスクの画面の URL。属性の最後の行に出す。
 * @param showReview レビューの結果と、その指摘への答えの中身を出すか。出さないときは、読み方を1行で出す。
 * @param reviewRuns 属性の「レビュー」の行が指す、PR のレビューのタスクの実行の記録。新しい順。`unreadable` は、読めなかったこと。省くと、「PR のレビュー」の節を出さない。
 * @returns 出力する行。
 */
export function renderDetail(
  detail: Detail,
  runs: Runs,
  products: Products,
  env: RenderEnv,
  screen: string,
  showReview: boolean,
  reviewRuns?: ReviewRuns,
): string[] {
  const { style } = env;
  const lines = [
    ...flowLines(toOneLine(detail.title), {
      first: `${style.dim(workItemRef(detail.number))}  `,
      rest: " ".repeat(displayWidth(`${workItemRef(detail.number)}  `)),
      width: env.width,
      paint: style.bold,
    }),
    "",
    ...nextStepLines(detail, runs, env),
    ...attributes(detail, runs, products, env, screen),
    "",
    style.bold("説明"),
    ...bordered(detail.description, "説明はありません。", env),
    "",
    ...commentIntakeLines(detail, env),
    ...pullRequestConflictLines(detail, runs, env),
    ...ciRepairLines(detail, env),
    ...openPointsLines(detail, env),
    ...inputRequestLines(detail, env),
    ...changeRequestLines(detail, env),
    ...issueLeftoverLines(detail, env, showReview),
    ...resultLines(detail, runs, env, showReview),
    ...prReviewLines(detail, reviewRuns, env, showReview),
  ];
  if (runs.length === 0) {
    lines.push(style.bold("実行"), `  ${style.dim("実行はまだありません。")}`);
    return lines;
  }
  // 人の答えを待っている実行は、今の実行だけである。
  const waiting = new Set<Safe<Run>>();
  const [latest] = runs;
  if (
    latest !== undefined &&
    detail.status === "awaiting_input" &&
    isStopRun(latest)
  ) {
    waiting.add(latest);
  }
  const gate = detail.status === "paused" ? gateOf(runs) : undefined;
  if (gate !== undefined) waiting.add(gate.run);
  // すべての実行の費用の合計。画面の回の並びの見出しと、同じ文と出し方である。
  const total = runsTotalCostText(runs);
  lines.push(
    `${style.bold("実行")} ${style.dim([String(runs.length), ...(total === undefined ? [] : [total])].join(" · "))}`,
    ...formatTable(
      runs.map((run) =>
        runRow(run, detail, env, runMarkOf(run, waiting.has(run))),
      ),
      {
        align: ["left", "left", "left"],
        flex: 2,
        indent: "  ",
        width: env.width,
        overflow: "wrap",
      },
    ),
  );
  for (const section of replyLines(runs, env, detail.number, showReview)) {
    lines.push("", ...section);
  }
  for (const document of GATE_DOCUMENT_NAMES) {
    const section = gateDocumentLines(
      document,
      runs,
      detail.number,
      env,
      showReview,
    );
    if (section.length > 0) lines.push("", ...section);
  }
  const prePrReviews = prePrReviewLines(runs, env);
  if (prePrReviews.length > 0) lines.push("", ...prePrReviews);
  return lines;
}

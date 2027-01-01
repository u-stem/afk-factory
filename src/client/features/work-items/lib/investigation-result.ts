import type {
  Run,
  WorkItemKind,
  WorkItemStatus,
  WorkItemSummary,
} from "@/client/features/work-items/api/work-items-api";
import { code, plain, type TextPart } from "@/client/lib/text-parts";
import type { ReportConfidence, ReviewReport } from "@/shared/api-types";
import { INVESTIGATION_REPORT_HEADINGS } from "@/shared/investigation-report-text";
import {
  confidenceLabelText,
  hasStallReason,
  type PostMergeProblemField,
} from "@/shared/run-labels";
import {
  type DescribedItem,
  hasDescription,
} from "@/shared/work-item-description";

/** 調査報告。エージェントが書いた文なので、信頼しないデータとして出す。 */
export type ReportData = NonNullable<Run["report"]>;

/**
 * 2つの報告が、同じ中身か。
 *
 * 報告の Markdown の組み立ては重いので、読み直しで同じ報告が新しいオブジェクトになっても、描き直さないために使う。
 * 実行の報告は、書いた後に変わらない。同じ参照なら、中身を見ずに同じとする。
 * 調査報告にも、レビュー報告にも使う。
 *
 * @param before 前の報告。
 * @param after 今の報告。
 */
export function sameReport(
  before: ReportData | ReviewReport,
  after: ReportData | ReviewReport,
): boolean {
  return before === after || JSON.stringify(before) === JSON.stringify(after);
}

/** タスクの詳細のタブ。`result` は調査とレビューのタスクだけが持つ。 */
export type DetailTab = "description" | "result" | "runs" | "log";

/**
 * タスクが持つ、詳細のタブ。並べる順。
 *
 * 調査のタスクは、説明と状況の間に、結果を置く。読む順(問い、答え、経緯)にするため。
 * レビューと監査のタスクは、説明の代わりに、結果を先頭に置く。説明を持たないため(`hasDescription`)。
 * 作業ログは、どの種別も、いちばん後ろに持つ。
 *
 * @param item タスクの種別と追加元。
 */
export function detailTabsOf(item: DescribedItem): readonly DetailTab[] {
  if (!hasDescription(item)) return ["result", "runs", "log"];
  return leavesResult(item.kind)
    ? ["description", "result", "runs", "log"]
    : ["description", "runs", "log"];
}

/**
 * 結果の文を残す種別か。調査とレビュー。
 *
 * @param kind タスクの種別。
 */
export function leavesResult(kind: WorkItemKind): boolean {
  return kind === "investigation" || kind === "review";
}

/**
 * タスクの結果が、読める状態か。調査かレビューのタスクが、確認待ちか完了のとき。
 *
 * @param item タスクの種別と状態。
 */
export function isReportEntry(item: {
  readonly kind: WorkItemKind;
  readonly status: WorkItemStatus;
}): boolean {
  return (
    leavesResult(item.kind) &&
    (item.status === "reported" || item.status === "done")
  );
}

/**
 * 結果のタブが、報告を出せる状態か。
 *
 * 結果を読める状態(`isReportEntry`)に加えて、着手待ちで再レビューを待つレビューのタスクも、前の回の報告を出す。
 * 待っている間も、人が前の結果を読めるようにするため。
 *
 * @param item タスクの種別と状態と、再レビューを待っているきっかけ。
 */
function showsResult(item: {
  readonly kind: WorkItemKind;
  readonly status: WorkItemStatus;
  readonly rereviewPending?: "reply" | "relabel" | "fix" | null | undefined;
}): boolean {
  return (
    isReportEntry(item) ||
    (item.status === "todo" &&
      item.rereviewPending !== null &&
      item.rereviewPending !== undefined)
  );
}

/**
 * 結果のタブが出す報告を持つ実行を選ぶ。
 *
 * 結果を読める状態と、着手待ちで再レビューを待つ状態(`showsResult`)では、いちばん新しい実行である。
 * 失敗したレビューのタスクでは、報告を持つ、いちばん新しい実行である。再レビューが失敗しても、前の結果を読めるようにするため。
 * 失敗の理由は、「状況」のタブに、いつものとおり出る。
 *
 * @param item タスクの種別と状態と、再レビューを待っているきっかけ。
 * @param runs タスクの実行。新しい順。
 * @returns 実行。出さないときは undefined。
 */
function shownRunOf<Run extends { readonly reviewReport: unknown }>(
  item: {
    readonly kind: WorkItemKind;
    readonly status: WorkItemStatus;
    readonly rereviewPending?: "reply" | "relabel" | "fix" | null | undefined;
  },
  runs: readonly Run[],
): Run | undefined {
  if (item.kind === "review" && item.status === "failed") {
    return runs.find((run) => run.reviewReport !== null);
  }
  return showsResult(item) ? runs[0] : undefined;
}

/**
 * 一覧の行が開く、詳細のタブを決める。
 *
 * 進まない理由を持つタスクは、その理由と直し方がある「状況」のタブを開く。
 * 元の Issue が変わったタスク(`issueChanged`)も、「状況」のタブを開く。通知を押したときの行き先と、揃えるため。結果を読めるタスクも、同じである。
 * マージのコミットの CI が失敗したか終わらないタスク(`postMergeProblem`)も、進まない理由を持つので、「状況」のタブを開く。
 * サブタスクに分けた親は、終わった後も、「状況」のタブを開く。サブタスクが、そこに並ぶため。
 * 結果を読める調査とレビュー(`isReportEntry`)は、結果のタブを開く。戻ってきた人の出番は、結果を読むことであるため。
 * まだ結果を読めないレビューと監査は、「状況」のタブを開く。説明を持たないため(`hasDescription`)。
 * ほかは、タスクの中身がある「説明」のタブを開く。
 * 入口が決めるだけで、`/items/:id` を直接開いたときは、「説明」のタブである。レビューと監査だけは、結果か状況へ移る(`resultOrRunsTab`)。
 *
 * @param item 行のタスク。
 */
export function detailEntryOf(
  item: Pick<
    WorkItemSummary,
    | "kind"
    | "source"
    | "status"
    | "run"
    | "startBlocker"
    | "changeRequestQueued"
    | "pullRequestConflicting"
    | "inputState"
    | "splitParent"
  > &
    PostMergeProblemField & {
      readonly issueChanged?: boolean | undefined;
    },
): Exclude<DetailTab, "log"> {
  if (hasStallReason(item) || item.issueChanged === true || item.splitParent) {
    return "runs";
  }
  if (isReportEntry(item)) return "result";
  return hasDescription(item) ? "description" : "runs";
}

/**
 * 結果のタブ(「調査結果」と「レビュー結果」)が出すもの。
 *
 * - `report`: 出す調査報告
 * - `review`: 出すレビュー報告
 * - `unreadable`: 報告が保存されているのに、読み戻せなかった。そのことを伝える1行だけを出す
 * - `empty`: 出す報告がない。「まだありません」の1行だけを出す
 */
export type ResultView =
  | {
      readonly kind: "report";
      /** 報告を持つ実行の ID。描画が落ちた枠を、別の実行の報告に替わったときに戻すための印。 */
      readonly runId: string;
      readonly report: ReportData;
    }
  | {
      readonly kind: "review";
      /** 報告を持つ実行の ID。 */
      readonly runId: string;
      readonly report: ReviewReport;
      /** GitHub への投稿の状態と、読んだ場所の確かめ。 */
      readonly reviewPost: Run["reviewPost"];
      /** 指摘ごとの、直し方の状態。渡していない実行は空。 */
      readonly findingFixes: Run["findingFixes"];
    }
  | { readonly kind: "unreadable" }
  | { readonly kind: "empty" };

/**
 * 「調査結果」のタブが出すものを選ぶ。
 *
 * 結果を読める状態(`isReportEntry`、確認待ちと完了)と、着手待ちで再レビューを待つ状態で、いちばん新しい実行が報告を持つときだけ、その報告を出す。
 * 失敗したレビューのタスクは、報告を持つ、いちばん新しい実行の報告を出す(`shownRunOf`)。
 * ほかの状態(やり直した後の、着手待ち、進行中など)では、前の回の報告を出さない。
 * 説明を直せる状態で、前の問いへの答えを、今の問いの答えと読み違えないため。
 * 結果を読める状態で、報告が読み戻せなかったときは、「まだありません」ではなく、読めなかったことを伝える。
 * そのタスクは、「やり直す」で、もう一度調べられる。
 *
 * @param item タスクの種別と状態。
 * @param runs タスクの実行。新しい順。
 */
export function resultViewOf(
  item: {
    readonly kind: WorkItemKind;
    readonly status: WorkItemStatus;
    readonly rereviewPending?: "reply" | "relabel" | "fix" | null | undefined;
  },
  runs: readonly (Pick<
    Run,
    | "id"
    | "report"
    | "reportUnreadable"
    | "reviewReport"
    | "reviewReportUnreadable"
    | "reviewPost"
  > & { readonly findingFixes?: Run["findingFixes"] | undefined })[],
): ResultView {
  const latest = shownRunOf(item, runs);
  if (latest === undefined) return { kind: "empty" };
  if (latest.report !== null) {
    return { kind: "report", runId: latest.id, report: latest.report };
  }
  if (latest.reviewReport !== null) {
    return {
      kind: "review",
      runId: latest.id,
      report: latest.reviewReport,
      reviewPost: latest.reviewPost,
      findingFixes: latest.findingFixes ?? [],
    };
  }
  return latest.reportUnreadable || latest.reviewReportUnreadable
    ? { kind: "unreadable" }
    : { kind: "empty" };
}

/**
 * 状況のタブの、回の見出しの下に出す、報告への一行。
 *
 * - `open`: この回の報告を、「調査結果」のタブが出している。そのタブへ移るリンクを出す
 * - `discarded`: この回の報告は、やり直しで破棄された。文だけを出す
 * - `continued`: この回の報告は、指摘を直す修正の後の再レビュー(きっかけ `fix`)に引き継がれた。報告の一行は出さない
 *
 * `continued` の回は、人のやり直しでなく、指摘を直す流れの続きであるため、「破棄された」と書かない。
 * 返信とラベルの付け直しの再レビューは、これまでどおり「破棄された」と出す。
 * 投稿の状態の一行(`attemptPostNote`)は、`discarded` と同じように出す。
 *
 * 報告の全文は、回の中に出さない。同じ文を2か所に出さないため。
 *
 * @param item タスクの種別と状態。
 * @param runs タスクの実行。新しい順。
 * @param runId 調べる回の実行の ID。
 * @returns 出す一行の種類。報告を持たない回は undefined。
 */
export function attemptReportNote(
  item: {
    readonly kind: WorkItemKind;
    readonly status: WorkItemStatus;
    readonly rereviewPending?: "reply" | "relabel" | "fix" | null | undefined;
  },
  runs: readonly Pick<Run, "id" | "report" | "reviewReport" | "reviewPost">[],
  runId: string,
): "open" | "discarded" | "continued" | undefined {
  const index = runs.findIndex((candidate) => candidate.id === runId);
  const run = runs[index];
  if (run === undefined || (run.report === null && run.reviewReport === null)) {
    return undefined;
  }
  // 「調査結果」のタブが出すのは、いちばん新しい実行の報告だけ(`resultViewOf`)。
  if (shownRunOf(item, runs)?.id === runId) return "open";
  // 渡した指摘を直す修正の後の再レビューに引き継いだ回は、「やり直しで破棄された」と書かない。
  // 同じ回の下に「指摘を修正に渡しました」と出るので、読み合わせると食い違うため。
  return runs[index - 1]?.reviewPost?.trigger === "fix"
    ? "continued"
    : "discarded";
}

/** 報告の調査内容の1件。 */
type FindingLayout = {
  readonly title: string;
  readonly body: string;
  readonly references: readonly string[];
};

/**
 * 報告の、描く形。
 *
 * - `unstructured`: 決まった形で書けなかった報告。結論の欄にある平文だけを、本文として出す
 * - `structured`: 3つの章(概要、結論、調査内容)と、章に添える節。項目のない節は空の並びで、描かない
 *
 * 概要は、空なら持たない(空の文字列)。確信度(`confidence`)は、段があるときだけ持つ。理由(`reason`)は、なければ null で、段だけを出す。結論の下に、1行で出す。
 */
export type ReportLayout =
  | { readonly kind: "unstructured"; readonly text: string }
  | {
      readonly kind: "structured";
      readonly overview: string;
      readonly scope: readonly string[];
      readonly conclusion: string;
      readonly confidence: {
        readonly level: ReportConfidence;
        readonly reason: string | null;
      } | null;
      readonly unverified: readonly string[];
      readonly nextSteps: readonly string[];
      readonly findings: readonly FindingLayout[];
    };

function filled(items: readonly string[]): string[] {
  return items.filter((item) => item.trim() !== "");
}

/**
 * 報告を、描く形にする。空の行と、空の参照は除く。
 *
 * @param report 調査報告。
 */
export function reportLayoutOf(report: ReportData): ReportLayout {
  if (report.unstructured) {
    return { kind: "unstructured", text: report.conclusion };
  }
  return {
    kind: "structured",
    overview: (report.overview ?? "").trim(),
    scope: filled(report.scope),
    conclusion: report.conclusion,
    confidence:
      report.confidence === null
        ? null
        : {
            level: report.confidence,
            // 空の理由は、ないものとして扱う(読む文字がない行を作らない)。
            reason: (report.confidenceReason ?? "").trim() || null,
          },
    findings: report.findings.map((finding) => ({
      title: finding.title,
      body: finding.body,
      references: filled(finding.references),
    })),
    unverified: filled(report.unverified),
    nextSteps: filled(report.nextSteps),
  };
}

// 空でない、バッククォートで囲んだ片。
const INLINE_CODE = /`([^`\n]+)`/g;

/**
 * 調査内容の題を、ただの文と名前の片に分ける。バッククォートで囲んだ部分を、名前の片にする。
 *
 * 題は1行の文字列で、Markdown としては読まない(見出しの中にリンクなどを置かせない)。
 * エージェントが、関数やファイルの名前をバッククォートで囲んで書くので、囲みの記号をそのまま出さず、コードの字体で出す。
 * 閉じていない記号と、中身のない記号は、ただの文字として残す。
 *
 * @param title 調査内容の題。
 */
export function titleParts(title: string): readonly TextPart[] {
  const parts: TextPart[] = [];
  let last = 0;
  for (const match of title.matchAll(INLINE_CODE)) {
    if (match.index > last) parts.push(plain(title.slice(last, match.index)));
    parts.push(code(match[0].slice(1, -1)));
    last = match.index + match[0].length;
  }
  if (last < title.length) parts.push(plain(title.slice(last)));
  return parts;
}

/**
 * レビューの指摘の題と、設計への反論の題を、囲みの記号を除いた文字にする。
 *
 * 題は、Markdown として読まずに出すので、エージェントが名前を囲んだバッククォートが、そのまま見えるため。
 * コードの字体(`titleParts`)にはしない。どちらの題も、コードの字体で出す場所の近くに並び、何件も続くので、字体が混ざると読みにくいため。
 *
 * @param title 指摘か反論の題。
 * @returns 題の文字。閉じていない記号と、中身のない記号は残る。
 */
export function titleText(title: string): string {
  return titleParts(title)
    .map(({ text }) => text)
    .join("");
}

// 見出しと本文を、空行で区切って並べる。空の欄は並べない。
function section(heading: string, body: string): string {
  const text = body.trim();
  return text === "" ? "" : `${heading}\n${text}`;
}

/**
 * 報告を、Markdown として読まない、ただの文にする。
 *
 * 報告を Markdown として描けなかったとき(深い入れ子で描画が落ちたときなど)に、代わりに出す。
 * 上の帯の「完了にする」と「やり直す」は、報告が描けなくても使えるので、読んで決められるようにするため。
 * 節は、概要、調べた範囲、結論(確信度を添える)、確かめていないこと、次の一手、調査内容の順に、空行で区切る。画面の章と同じ順である。決まった形で書けなかった報告は、結論の欄の平文だけである。
 *
 * @param report 調査報告。
 */
export function reportPlainText(report: ReportData): string {
  const layout = reportLayoutOf(report);
  if (layout.kind === "unstructured") return layout.text;
  const findings = layout.findings
    .map((finding) =>
      [finding.title, finding.body.trim(), ...finding.references]
        .filter((line) => line !== "")
        .join("\n"),
    )
    .join("\n\n");
  const confidence =
    layout.confidence === null
      ? ""
      : [confidenceLabelText(layout.confidence.level), layout.confidence.reason]
          .filter((part) => part !== null)
          .join(" · ");
  const list = (items: readonly string[]) =>
    items.map((item) => `- ${item}`).join("\n");
  return [
    section(INVESTIGATION_REPORT_HEADINGS.overview, layout.overview),
    section(INVESTIGATION_REPORT_HEADINGS.scope, list(layout.scope)),
    section(
      INVESTIGATION_REPORT_HEADINGS.conclusion,
      [layout.conclusion.trim(), confidence].join("\n"),
    ),
    section(INVESTIGATION_REPORT_HEADINGS.unverified, list(layout.unverified)),
    section(INVESTIGATION_REPORT_HEADINGS.nextSteps, list(layout.nextSteps)),
    section(INVESTIGATION_REPORT_HEADINGS.findings, findings),
  ]
    .filter((part) => part !== "")
    .join("\n\n");
}

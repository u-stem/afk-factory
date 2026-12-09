import type {
  Run,
  WorkItemKind,
  WorkItemStatus,
  WorkItemSummary,
} from "@/client/features/work-items/api/work-items-api";
import { code, plain, type TextPart } from "@/client/lib/text-parts";
import { hasStallReason } from "@/shared/run-labels";

/** 調査報告。エージェントが書いた文なので、信頼しないデータとして出す。 */
export type ReportData = NonNullable<Run["report"]>;

/** 作業項目の詳細のタブ。`result` は調査の項目だけが持つ。 */
export type DetailTab = "description" | "result" | "runs";

/**
 * 項目の種別が持つ、詳細のタブ。並べる順。
 *
 * 調査の項目は、説明と実行の間に、調査結果を置く。読む順(問い、答え、経緯)にするため。
 * ほかの種別は、説明と実行だけを持つ。
 *
 * @param kind 作業項目の種別。
 */
export function detailTabsOf(kind: WorkItemKind): readonly DetailTab[] {
  return kind === "investigation"
    ? ["description", "result", "runs"]
    : ["description", "runs"];
}

/**
 * 項目の結果が、読める状態か。調査の項目が、結果確認待ちか完了のとき。
 *
 * @param item 項目の種別と状態。
 */
export function isReportEntry(item: {
  readonly kind: WorkItemKind;
  readonly status: WorkItemStatus;
}): boolean {
  return (
    item.kind === "investigation" &&
    (item.status === "reported" || item.status === "done")
  );
}

/**
 * 一覧の行が開く、詳細のタブを決める。
 *
 * 進まない理由を持つ項目は、その理由と直し方がある「実行」のタブを開く。
 * 結果を読める調査(`isReportEntry`)は、「調査結果」のタブを開く。戻ってきた人の出番は、結果を読むことであるため。
 * ほかは、項目の中身がある「説明」のタブを開く。
 * 入口が決めるだけで、`/items/:id` を直接開いたときは、いつも「説明」のタブである。
 *
 * @param item 行の項目。
 */
export function detailEntryOf(
  item: Pick<
    WorkItemSummary,
    "kind" | "status" | "run" | "startBlocker" | "changeRequestQueued"
  >,
): DetailTab {
  if (hasStallReason(item)) return "runs";
  return isReportEntry(item) ? "result" : "description";
}

/**
 * 「調査結果」のタブが出す報告。
 *
 * - `runId`、`attempt`: 報告を持つ実行と、その回数
 * - `replaced`: やり直した後の、新しい回がまだ報告を持たないか。真なら、出す報告は古い回のものである
 */
export type ShownReport = {
  readonly runId: string;
  readonly attempt: number;
  readonly report: ReportData;
  readonly replaced: boolean;
};

/**
 * 「調査結果」のタブが出す報告を選ぶ。
 *
 * 報告は、それを書いた実行のものである。報告を持つ、いちばん新しい実行のものを出す。
 * それより新しい実行が、まだ報告を持たないとき(やり直して、進行中か、失敗)は、`replaced` を立てる。古い回の結果と分かるようにするため。
 *
 * @param runs 作業項目の実行。新しい順。
 * @returns 出す報告。どの実行も報告を持たなければ undefined。
 */
export function reportOfRuns(
  runs: readonly Pick<Run, "id" | "attempt" | "report">[],
): ShownReport | undefined {
  const index = runs.findIndex((run) => run.report !== null);
  const run = runs[index];
  if (run === undefined || run.report === null) return undefined;
  return {
    runId: run.id,
    attempt: run.attempt,
    report: run.report,
    replaced: index > 0,
  };
}

/**
 * 実行のタブの、回の見出しの下に出す、報告への一行。
 *
 * - `open`: この回の報告を、「調査結果」のタブが出している。そのタブへ移るリンクを出す
 * - `replaced`: この回の報告は、やり直した後の回に替わって、どこにも出ていない。文だけを出す
 *
 * 報告の全文は、回の中に出さない。同じ文を2か所に出さないため。
 *
 * @param runs 作業項目の実行。新しい順。
 * @param runId 調べる回の実行の ID。
 * @returns 出す一行。報告を持たない回は undefined。
 */
export function attemptReportNote(
  runs: readonly Pick<Run, "id" | "report">[],
  runId: string,
): { readonly kind: "open" | "replaced" } | undefined {
  const run = runs.find((candidate) => candidate.id === runId);
  if (run === undefined || run.report === null) return undefined;
  // 「調査結果」のタブが出すのは、報告を持つ、いちばん新しい実行のもの(`reportOfRuns`)。
  const shown = runs.find((candidate) => candidate.report !== null);
  return { kind: run.id === shown?.id ? "open" : "replaced" };
}

/** 報告の根拠の1件。 */
type FindingLayout = {
  readonly title: string;
  readonly body: string;
  readonly references: readonly string[];
};

/**
 * 報告の、描く形。
 *
 * - `unstructured`: 決まった形で書けなかった報告。結論の欄にある平文だけを、本文として出す
 * - `structured`: 結論と、項目のある節。項目のない節は空の並びで、描かない
 */
export type ReportLayout =
  | { readonly kind: "unstructured"; readonly text: string }
  | {
      readonly kind: "structured";
      readonly conclusion: string;
      readonly findings: readonly FindingLayout[];
      readonly unverified: readonly string[];
      readonly nextSteps: readonly string[];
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
    conclusion: report.conclusion,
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
 * 根拠の題を、ただの文と名前の片に分ける。バッククォートで囲んだ部分を、名前の片にする。
 *
 * 題は1行の文字列で、Markdown としては読まない(見出しの中にリンクなどを置かせない)。
 * エージェントが、関数やファイルの名前をバッククォートで囲んで書くので、囲みの記号をそのまま出さず、コードの字体で出す。
 * 閉じていない記号と、中身のない記号は、ただの文字として残す。
 *
 * @param title 根拠の題。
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

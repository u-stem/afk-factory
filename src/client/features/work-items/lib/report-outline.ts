import {
  type ReportLayout,
  reportLayoutOf,
  type ResultView,
} from "@/client/features/work-items/lib/investigation-result";
import { plain, type TextPart } from "@/client/lib/text-parts";
import { titleParts } from "@/client/lib/title-parts";
import { INVESTIGATION_REPORT_HEADINGS } from "@/shared/investigation-report-text";

/**
 * 報告の章と節の `id`。見出しの要素に付け、目次の移動先と、現在地の印に使う。
 *
 * エージェントの文からは作らない。章と節は固定の名前、調査内容の1件は、並びの位置(0 から)で決める。
 */
export const REPORT_IDS = {
  overview: "report-overview",
  scope: "report-scope",
  conclusion: "report-conclusion",
  unverified: "report-unverified",
  nextSteps: "report-next-steps",
  findings: "report-findings",
} as const;

/**
 * 調査内容の1件の見出しの `id`。
 *
 * @param index 調査内容の中での位置(0 から)。題のない件も数える。
 */
export function findingId(index: number): string {
  return `report-finding-${index}`;
}

/** 目次の1項目。`level` は、章が 1、章の中の節が 2。 */
export type OutlineEntry = {
  readonly id: string;
  readonly level: 1 | 2;
  /** 見出しの文。調査内容の題は、エージェントの文なので、名前の片だけをコードの字体にする。 */
  readonly label: readonly TextPart[];
};

/**
 * 目次を出す、項目の数の下限。
 *
 * 概要と結論だけの短い報告は、ひと目で読み終えるので、目次を出さない。
 */
const MIN_OUTLINE_ENTRIES = 3;

/**
 * 概要の章を出すか。概要の文か、調べた範囲があるとき。
 *
 * @param layout 描く形。
 */
export function hasOverviewChapter(layout: ReportLayout): boolean {
  return (
    layout.kind === "structured" &&
    (layout.overview !== "" || layout.scope.length > 0)
  );
}

function entry(
  id: string,
  level: 1 | 2,
  label: string | readonly TextPart[],
): OutlineEntry {
  return {
    id,
    level,
    label: typeof label === "string" ? [plain(label)] : label,
  };
}

/**
 * 報告の目次を作る。章と、章の中の節の2段である。
 *
 * 章は、概要、結論、調査内容の順で、出す章だけを並べる。
 * 節は、調べた範囲(概要の中)、確かめていないことと次の一手(結論の中)、題のある調査内容の1件ずつ(調査内容の中)である。
 * 項目が `MIN_OUTLINE_ENTRIES` に満たないときと、決まった形で書けなかった報告は、空の並びを返す。
 *
 * @param layout 描く形。
 * @returns 目次の項目。画面の見出しと同じ順。目次を出さないときは空。
 */
export function reportOutlineOf(layout: ReportLayout): readonly OutlineEntry[] {
  if (layout.kind === "unstructured") return [];
  const entries: OutlineEntry[] = [
    ...(hasOverviewChapter(layout)
      ? [
          entry(REPORT_IDS.overview, 1, INVESTIGATION_REPORT_HEADINGS.overview),
          ...(layout.scope.length > 0
            ? [entry(REPORT_IDS.scope, 2, INVESTIGATION_REPORT_HEADINGS.scope)]
            : []),
        ]
      : []),
    entry(REPORT_IDS.conclusion, 1, INVESTIGATION_REPORT_HEADINGS.conclusion),
    ...(layout.unverified.length > 0
      ? [
          entry(
            REPORT_IDS.unverified,
            2,
            INVESTIGATION_REPORT_HEADINGS.unverified,
          ),
        ]
      : []),
    ...(layout.nextSteps.length > 0
      ? [
          entry(
            REPORT_IDS.nextSteps,
            2,
            INVESTIGATION_REPORT_HEADINGS.nextSteps,
          ),
        ]
      : []),
    ...(layout.findings.length > 0
      ? [
          entry(REPORT_IDS.findings, 1, INVESTIGATION_REPORT_HEADINGS.findings),
          ...layout.findings.flatMap((finding, index) =>
            finding.title === ""
              ? []
              : [entry(findingId(index), 2, titleParts(finding.title))],
          ),
        ]
      : []),
  ];
  return entries.length >= MIN_OUTLINE_ENTRIES ? entries : [];
}

/**
 * 2つの目次が、同じ項目の並びか。見出しの `id`、段、見出しの文を比べる。
 *
 * 読み直しで、同じ報告の目次が新しい配列で作り直されても、目次の部品を描き直さないために使う。
 *
 * @param before 前の目次の項目。
 * @param after 今の目次の項目。
 */
export function sameOutline(
  before: readonly OutlineEntry[],
  after: readonly OutlineEntry[],
): boolean {
  return (
    before === after ||
    (before.length === after.length &&
      before.every((entry, index) => {
        const other = after[index];
        return (
          other !== undefined &&
          entry.id === other.id &&
          entry.level === other.level &&
          entry.label.length === other.label.length &&
          entry.label.every((part, at) => {
            const otherPart = other.label[at];
            return (
              otherPart !== undefined &&
              part.text === otherPart.text &&
              part.code === otherPart.code
            );
          })
        );
      }))
  );
}

/**
 * 目次を出さないときの、空の並び。
 *
 * 描くたびに同じ値を渡すための定数。目次の部品を、無用に描き直さない。
 */
export const NO_OUTLINE: readonly OutlineEntry[] = [];

/**
 * 「調査結果」のタブの目次を、タブが出すものから決める。
 *
 * 報告を出すときだけ、目次を作る(`reportOutlineOf`)。
 * 報告を描けず、代わりの文を出したとき(`failedRunId` がその報告の実行)は、出さない。代わりの文には、移る先の見出しがないため。
 *
 * @param view 「調査結果」のタブが出すもの(`resultViewOf`)。
 * @param failedRunId 描けなかった報告の実行の ID。なければ null。
 * @returns 目次の項目。出さないときは `NO_OUTLINE`。
 */
export function outlineEntriesFor(
  view: ResultView,
  failedRunId: string | null,
): readonly OutlineEntry[] {
  if (view.kind !== "report" || view.runId === failedRunId) return NO_OUTLINE;
  return reportOutlineOf(reportLayoutOf(view.report));
}

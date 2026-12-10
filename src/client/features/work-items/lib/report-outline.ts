import {
  type ReportLayout,
  titleParts,
} from "@/client/features/work-items/lib/investigation-result";
import { plain, type TextPart } from "@/client/lib/text-parts";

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
export const MIN_OUTLINE_ENTRIES = 3;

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
          entry(REPORT_IDS.overview, 1, "概要"),
          ...(layout.scope.length > 0
            ? [entry(REPORT_IDS.scope, 2, "調べた範囲")]
            : []),
        ]
      : []),
    entry(REPORT_IDS.conclusion, 1, "結論"),
    ...(layout.unverified.length > 0
      ? [entry(REPORT_IDS.unverified, 2, "確かめていないこと")]
      : []),
    ...(layout.nextSteps.length > 0
      ? [entry(REPORT_IDS.nextSteps, 2, "次の一手")]
      : []),
    ...(layout.findings.length > 0
      ? [
          entry(REPORT_IDS.findings, 1, "調査内容"),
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

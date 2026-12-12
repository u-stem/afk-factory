import type { RenderEnv } from "@/cli/context";
import type { Safe } from "@/cli/lib/safe";
import { toOneLine } from "@/cli/lib/text";
import { formatTable } from "@/cli/table";
import type { RepeatedFailures } from "@/shared/api-types";
import { formatDateTime } from "@/shared/date-format";
import { FAILURE_LABELS } from "@/shared/run-labels";

// 検証の名前がない失敗の印。
const NONE = "—";

/**
 * 繰り返している失敗がないときの文。
 *
 * @param threshold しきい値。この回数以上の失敗を、繰り返しとして数える。
 */
export function noRepeatedFailuresText(threshold: number): string {
  return `この期間に同じ失敗が ${threshold} 回以上あったものはありません。`;
}

/**
 * 繰り返している失敗を、表と、失敗ごとの直近の実行にする。
 *
 * 表は、1つの失敗を1行にする。直近の実行は、作業項目の ID と、何回目の実行かを添える。
 * ID は、`afkctl show` に渡せる。失敗の詳細と、作業項目のタイトルは、応答が持たないので出さない。
 *
 * @param report 繰り返している失敗。
 * @param env 端末の状態。
 * @returns 出力する行。1つもなければ、ないことを伝える1行。
 */
export function renderRepeatedFailures(
  report: Safe<RepeatedFailures>,
  env: RenderEnv,
): string[] {
  if (report.groups.length === 0)
    return [noRepeatedFailuresText(report.threshold)];
  const when = (iso: string) =>
    formatDateTime(new Date(iso), env.now, env.timeZone);
  const header = [
    "リポジトリ",
    "失敗の種類",
    "失敗した検証",
    "回数",
    "作業項目",
    "最後の失敗",
  ];
  const table = formatTable(
    [
      {
        cells: header.map((text) => ({ text, paint: env.style.dim })),
      },
      ...report.groups.map((group) => ({
        cells: [
          { text: group.repository, paint: env.style.bold },
          { text: FAILURE_LABELS[group.failureKind] },
          { text: group.failedCheck ?? NONE },
          { text: String(group.runCount) },
          { text: String(group.workItemCount) },
          { text: when(group.lastFailedAt) },
        ],
      })),
    ],
    {
      align: ["left", "left", "left", "right", "right", "left"],
      flex: 1,
      indent: "",
      width: env.width,
    },
  );
  const recent = report.groups.flatMap((group) => [
    "",
    // 表を通らない行なので、サーバーの文字列に含まれる改行を、ここで1行にする。
    // 区切りの空白2つが畳まれないよう、文字列ごとに畳む。
    env.style.bold(
      `${toOneLine(group.repository)}  ${FAILURE_LABELS[group.failureKind]}${group.failedCheck === null ? "" : `（${toOneLine(group.failedCheck)}）`}`,
    ),
    ...formatTable(
      group.evidence.map((run) => ({
        cells: [
          { text: run.workItemId, paint: env.style.dim },
          { text: `${run.attempt} 回目` },
          { text: when(run.startedAt) },
        ],
      })),
      {
        align: ["left", "right", "left"],
        flex: 0,
        indent: "  ",
        width: undefined,
      },
    ),
  ]);
  return [...table, ...recent];
}

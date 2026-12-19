import type { RenderEnv } from "@/cli/context";
import { flowLines } from "@/cli/lib/prose";
import type { Safe } from "@/cli/lib/safe";
import { toOneLine } from "@/cli/lib/text";
import { formatTable, markedCell } from "@/cli/table";
import type { RepeatedFailures } from "@/shared/api-types";
import { claudeCodeVersionsText } from "@/shared/claude-code-version-text";
import { formatDateTime } from "@/shared/date-format";
import { attemptText, FAILURE_LABELS } from "@/shared/run-labels";

// 検証の名前がない失敗の印。
const NONE = "—";

/**
 * 繰り返している失敗がないときの文。
 *
 * @param threshold しきい値。この回数以上の失敗を、繰り返しとして数える。
 * @param claudeCodeVersion 版で絞ったときの、その版。絞らないときは undefined。
 */
export function noRepeatedFailuresText(
  threshold: number,
  claudeCodeVersion: string | undefined,
): string {
  const scope =
    claudeCodeVersion === undefined
      ? ""
      : ` ${claudeCodeVersionsText([claudeCodeVersion])} で`;
  return `この期間に${scope}同じ失敗が${threshold}回以上あったものはありません。`;
}

/**
 * 繰り返している失敗を、表と、失敗ごとの直近の実行にする。
 *
 * 表は、1つの失敗を1行にする。直近の実行は、作業項目の ID と、何回目の実行かを添える。
 * 失敗した実行が使った Claude Code の版は、失敗の名前の下に1行で添える。
 * 端末では、失敗の種類に `✗` を付け、リポジトリを太字にする。
 * 幅が足りなければ、失敗の種類を折る。それでも足りなければ、回数から後ろを、行の下の1行に移す。リポジトリは切らない。
 * ID は、`afkctl show` に渡せる。失敗の詳細と、作業項目のタイトルは、応答が持たないので出さない。
 *
 * @param report 繰り返している失敗。
 * @param env 端末の状態。
 * @param claudeCodeVersion 版で絞ったときの、その版。繰り返しがないときの文に添える。
 * @returns 出力する行。1つもなければ、ないことを伝える1行。
 */
export function renderRepeatedFailures(
  report: Safe<RepeatedFailures>,
  env: RenderEnv,
  claudeCodeVersion: string | undefined,
): string[] {
  if (report.groups.length === 0)
    return [noRepeatedFailuresText(report.threshold, claudeCodeVersion)];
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
          markedCell(env.style, "failed", FAILURE_LABELS[group.failureKind]),
          { text: group.failedCheck ?? NONE },
          { text: String(group.runCount) },
          { text: String(group.workItemCount), paint: env.style.dim },
          { text: when(group.lastFailedAt), paint: env.style.dim },
        ],
      })),
    ],
    {
      align: ["left", "left", "left", "right", "right", "left"],
      flex: 1,
      indent: "",
      width: env.width,
      overflow: "wrap",
      fold: 3,
    },
  );
  const recent = report.groups.flatMap((group) => [
    "",
    // 表を通らない行なので、サーバーの文字列に含まれる改行を、ここで1行にする。
    // 区切りの空白2つが畳まれないよう、文字列ごとに畳む。長ければ、2行目を字下げして折る。
    ...flowLines(
      `${toOneLine(group.repository)}  ${FAILURE_LABELS[group.failureKind]}${group.failedCheck === null ? "" : `（${toOneLine(group.failedCheck)}）`}`,
      { first: "", rest: "  ", width: env.width, paint: env.style.bold },
    ),
    // 版が変わった後に失敗が増えたかを読めるよう、失敗した実行が使った版を、古い失敗から順に出す。知らせた起動がなければ出さない。
    ...(group.claudeCodeVersions.length === 0
      ? []
      : flowLines(claudeCodeVersionsText(group.claudeCodeVersions), {
          first: "  ",
          width: env.width,
          paint: env.style.dim,
        })),
    ...formatTable(
      group.evidence.map((run) => ({
        cells: [
          { text: run.workItemId, paint: env.style.dim },
          { text: attemptText(run.attempt) },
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

import type { RenderEnv } from "@/cli/context";
import type { Safe } from "@/cli/lib/safe";
import type { MarkKind } from "@/cli/lib/style";
import { formatTable, markedCell } from "@/cli/table";
import type { IssueLeftover, LeftoverIssue } from "@/shared/api-types";
import { formatDateTime } from "@/shared/date-format";
import {
  LEFTOVER_STATE_LABELS,
  omissionCountText,
} from "@/shared/issue-leftover-text";
import { issueReference } from "@/shared/source-label";
import { workItemRef } from "@/shared/work-item-ref";

/** 知らせるものがないときの文。 */
const NO_LEFTOVER_TEXT = "マージの後に残っている元の Issue はありません。";

// 一覧の「Issue の状態」の列の印。
const STATE_MARKS = {
  open: "attention",
  unreadable: "idle",
  closing: "running",
  close_failed: "attention",
} as const satisfies Record<IssueLeftover["state"], MarkKind>;

/**
 * 元の Issue が残っているタスクの一覧を、表にする。
 *
 * 入れなかった部分は、数だけを出す。文は、エージェントが書いたもので、`afktory show` が出す。
 *
 * @param items 残っているタスク。
 * @param env 端末の状態。
 * @returns 出力する行。残っているタスクがなければ、ないことを伝える1行。
 */
export function renderLeftoverIssues(
  items: readonly Safe<LeftoverIssue>[],
  env: RenderEnv,
): string[] {
  if (items.length === 0) return [NO_LEFTOVER_TEXT];
  const header = [
    "番号",
    "タイトル",
    "元の Issue",
    "Issue の状態",
    "入れなかった部分",
    "マージ",
  ];
  return formatTable(
    [
      { cells: header.map((text) => ({ text, paint: env.style.dim })) },
      ...items.map(({ issueLeftover, ...item }) => {
        const { state } = issueLeftover;
        return {
          cells: [
            { text: workItemRef(item.number), paint: env.style.dim },
            { text: item.title, paint: env.style.bold },
            { text: issueReference(item.issue) },
            markedCell(
              env.style,
              STATE_MARKS[state],
              LEFTOVER_STATE_LABELS[state],
            ),
            { text: omissionCountText(issueLeftover.omissions) },
            {
              text: formatDateTime(
                new Date(item.mergedAt),
                env.now,
                env.timeZone,
              ),
              paint: env.style.dim,
            },
          ],
        };
      }),
    ],
    {
      align: ["right", "left", "left", "left", "left", "left"],
      flex: 1,
      indent: "",
      width: env.width,
      overflow: "wrap",
      fold: 4,
    },
  );
}

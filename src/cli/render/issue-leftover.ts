import type { RenderEnv } from "@/cli/context";
import type { Safe } from "@/cli/lib/safe";
import type { MarkKind } from "@/cli/lib/style";
import { formatTable, markedCell } from "@/cli/table";
import type { IssueLeftover, LeftoverIssue } from "@/shared/api-types";
import { formatDateTime } from "@/shared/date-format";
import { issueReference } from "@/shared/source-label";

type State = IssueLeftover["state"];
type Omissions = IssueLeftover["omissions"];
type Decider = Extract<
  Omissions,
  { kind: "listed" }
>["parts"][number]["decidedBy"];

/** 知らせるものがないときの文。 */
const NO_LEFTOVER_TEXT = "マージの後に残っている元の Issue はありません。";

/** 項目の詳細に出す、元の Issue の状態の文。状態を確かめられないときは、開いているとも閉じたとも言わない。 */
export const LEFTOVER_STATE_TEXTS = {
  open: "PR をマージした後も、元の Issue が開いたままです。",
  unreadable: "元の Issue の状態を、今は確かめられません。",
  closing: "元の Issue をこれから閉じます。",
  close_failed: "元の Issue は閉じられませんでした。",
} as const satisfies Record<State, string>;

// 一覧の「Issue の状態」の列の、短い言葉と印。
const STATE_CELLS = {
  open: { text: "開いたまま", mark: "attention" },
  unreadable: { text: "確かめられません", mark: "idle" },
  closing: { text: "閉じる予定", mark: "running" },
  close_failed: { text: "閉じられませんでした", mark: "attention" },
} as const satisfies Record<
  State,
  { readonly text: string; readonly mark: MarkKind }
>;

/** 部分ごとに添える、誰が外したかの文。PR の本文の文(`server/domain/pr-omissions.ts`)と同じ言葉にする。 */
export const OMISSION_DECIDER_TEXTS = {
  human: "人が承認した要件で外した",
  agent: "エージェントの判断で入れなかった",
  human_request: "人の修正依頼で変えた",
  unreadable: "誰が外したかは読み取れません",
} as const satisfies Record<Decider, string>;

/**
 * PR に入れなかった部分の数の文。確かめられないときに、「なし」とは言わない。
 *
 * @param omissions 入れなかった部分。
 */
export function omissionCountText(omissions: Omissions): string {
  if (omissions.kind === "unknown") return "確かめられません";
  return omissions.parts.length === 0 ? "なし" : `${omissions.parts.length}件`;
}

/**
 * 元の Issue が残っている項目の一覧を、表にする。
 *
 * 入れなかった部分は、数だけを出す。文は、エージェントが書いたもので、`afkctl show` が出す。
 *
 * @param items 残っている項目。
 * @param env 端末の状態。
 * @returns 出力する行。残っている項目がなければ、ないことを伝える1行。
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
        const state = STATE_CELLS[issueLeftover.state];
        return {
          cells: [
            { text: `#${item.number}`, paint: env.style.dim },
            { text: item.title, paint: env.style.bold },
            { text: issueReference(item.issue) },
            markedCell(env.style, state.mark, state.text),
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

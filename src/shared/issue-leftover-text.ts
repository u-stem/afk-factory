import type { IssueLeftover } from "@/shared/api-types";

type State = IssueLeftover["state"];
type Omissions = IssueLeftover["omissions"];
type Decider = Extract<
  Omissions,
  { kind: "listed" }
>["parts"][number]["decidedBy"];

/**
 * マージの後に残った元の Issue の状態を言う題。文の終わりの句点は、付けない。画面の知らせと `afkctl show` が、同じ文を使う。
 * 状態を確かめられないときは、開いているとも閉じたとも言わない。
 */
export const LEFTOVER_STATE_TITLES = {
  open: "PR をマージした後も、元の Issue が開いたままです",
  unreadable: "元の Issue の状態を、今は確かめられません",
  closing: "元の Issue をこれから閉じます",
  close_failed: "元の Issue は閉じられませんでした",
} as const satisfies Record<State, string>;

/** 一覧の行で、マージの後に残った元の Issue の状態を言う、短い言葉。 */
export const LEFTOVER_STATE_LABELS = {
  open: "開いたまま",
  unreadable: "確かめられません",
  closing: "閉じる予定",
  close_failed: "閉じられませんでした",
} as const satisfies Record<State, string>;

/**
 * 部分ごとに添える、誰が外したかの文。PR の本文の文(`server/domain/pr-omissions.ts`)と同じ言葉にする。
 * `shared` はサーバーの層を import できないので写している。食い違わないことは、テストが確かめる。
 */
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

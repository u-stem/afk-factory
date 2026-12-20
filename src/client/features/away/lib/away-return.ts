import { isListPath } from "@/client/lib/list-tabs";

/** 状態の移りが1つもなかったときの、トーストの文。 */
export const NOTHING_CHANGED_TEXT = "離れている間に、変わったことはありません";

/** 状態の移りはあったが、3つの節がどれも空だったときの、トーストの文。 */
export const NOTHING_FINISHED_TEXT = "離れている間に、終わった作業はありません";

/** 要約へ移らずに留まったときの、トーストの文。操作は `OPEN_SUMMARY_LABEL`。 */
export const STAYED_TEXT = "離席から戻りました";

/** 留まったときのトーストから、要約を開く操作の名前。 */
export const OPEN_SUMMARY_LABEL = "要約を開く";

/** 戻った後に画面がすること。 */
export type ReturnOutcome =
  /** 要約の画面へ移る。 */
  | { readonly kind: "go" }
  /** 今の画面に留まり、トーストから要約を開けるようにする。 */
  | { readonly kind: "stay" }
  /** 今の画面に留まり、何も起きなかったことを文で知らせる。要約は開けない。 */
  | { readonly kind: "nothing"; readonly message: string };

/** タブが覚えている、離席の幕が出たときのパス。 */
export type RememberedAway = {
  readonly id: string;
  readonly path: string;
};

/**
 * 離席から戻った後に、要約へ移るか、留まるかを決める。
 *
 * 3つの節がどれも空なら、要約を持つ意味がないので、移らない。状態の移りが1つもなければ、変わったことがないと言う。
 * 移りがあれば、終わった作業がないと言う。
 * 節に行があるときは、タブが覚えたパス(幕が出たとき)と今のパスで決める。
 * 同じなら、離席の間、同じ画面にいたので、要約へ移る。違えば、通知などで別の画面へ移っていたので、その画面に留まる。
 * 覚えのないタブ(通知が開いた新しい窓、ほかのタブで始めた離席)は、今のパスが作業項目の一覧なら移り、ほかなら留まる。
 * ほかの離席の覚えは、覚えのないものとして扱う。
 *
 * @param input `summary` は終えた離席の要約のうち、行の数を決める部分。`awayId` は終えた離席の ID。
 *   `remembered` はこのタブが覚えている、幕が出たときのパス。覚えがなければ null。`currentPath` は今のパス。
 */
export function returnOutcomeOf(input: {
  readonly summary: {
    readonly turns: readonly unknown[];
    readonly progress: readonly unknown[];
    readonly notices: readonly unknown[];
    readonly transitions: number;
  };
  readonly awayId: string;
  readonly remembered: RememberedAway | null;
  readonly currentPath: string;
}): ReturnOutcome {
  const { summary, awayId, remembered, currentPath } = input;
  const empty =
    summary.turns.length === 0 &&
    summary.progress.length === 0 &&
    summary.notices.length === 0;
  if (empty) {
    return {
      kind: "nothing",
      message:
        summary.transitions === 0
          ? NOTHING_CHANGED_TEXT
          : NOTHING_FINISHED_TEXT,
    };
  }
  if (remembered !== null && remembered.id === awayId) {
    return remembered.path === currentPath ? { kind: "go" } : { kind: "stay" };
  }
  return isListPath(currentPath) ? { kind: "go" } : { kind: "stay" };
}

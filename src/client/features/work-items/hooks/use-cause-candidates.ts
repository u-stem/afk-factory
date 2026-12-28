import { useCallback, useRef, useState } from "react";

import {
  fetchFinishedWorkItems,
  fetchWorkItems,
} from "@/client/features/work-items/api/work-items-api";
import {
  CAUSE_FINISHED_LIMIT,
  type CauseCandidate,
  causeCandidates,
} from "@/client/features/work-items/lib/work-item-cause";

/** 原因のタスクの候補を読む状態。`hasMore` は、終わったタスクに、読まなかったものがあるか。 */
export type CauseCandidateState =
  | { readonly kind: "loading" }
  | {
      readonly kind: "loaded";
      readonly items: readonly CauseCandidate[];
      readonly hasMore: boolean;
    }
  | { readonly kind: "failed" };

/**
 * 原因のタスクの候補を読む。選ぶ欄を開くときだけ読み、開いている間に、裏で読み直さない。
 *
 * 終わっていないタスクと、終わった新しいタスク(`CAUSE_FINISHED_LIMIT` 件まで)を読み、選びやすい順に並べる(`causeCandidates`)。
 * 開き直したときは、前に読んだ一覧を出したまま読み直し、読み終えたら入れ替える。読めなかったときも、前の一覧は残す。
 * 選ぼうとしている行が、途中で動かないようにするため。
 * 入れ替えても、選んだ行は動かさない。選んだ行を決めるのは、欄を開いたときの1度だけである(`CausePicker`)。
 * 重ねて読んだときは、最後に頼んだ答えだけを使う。
 *
 * @param selfId 編集しているタスクの ID。候補から除く。追加のときは undefined。
 * @returns 読む状態 `state`と、開くときに呼ぶ `load`。`load` は、描画をまたいでも同じ関数を返す。
 */
export function useCauseCandidates(selfId: string | undefined) {
  const [state, setState] = useState<CauseCandidateState>({ kind: "loading" });
  const latest = useRef(0);

  const load = useCallback(() => {
    latest.current += 1;
    const ticket = latest.current;
    // 読めなかった後に開き直したときは、読んでいる表示から始める。
    setState((current) =>
      current.kind === "failed" ? { kind: "loading" } : current,
    );
    void Promise.all([
      fetchWorkItems(),
      fetchFinishedWorkItems({
        limit: CAUSE_FINISHED_LIMIT,
        productId: undefined,
      }),
    ]).then(
      ([unfinished, finished]) => {
        if (ticket !== latest.current) return;
        setState({
          kind: "loaded",
          items: causeCandidates(unfinished.items, finished.items, selfId),
          hasMore: finished.hasMore,
        });
      },
      () => {
        if (ticket !== latest.current) return;
        // 前に読んだ一覧は残す。
        setState((current) =>
          current.kind === "loaded" ? current : { kind: "failed" },
        );
      },
    );
  }, [selfId]);

  return { state, load };
}

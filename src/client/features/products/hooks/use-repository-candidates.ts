import { useCallback, useRef, useState } from "react";

import { fetchRepositoryCandidates } from "@/client/features/products/api/products-api";
import { candidateListMessage } from "@/client/features/products/lib/product-errors";
import {
  type CandidateState,
  failLoading,
  type PickerPurpose,
  startLoading,
} from "@/client/features/products/lib/repository-picker";

/**
 * 登録の候補の一覧を読む。開くときと、「再読み込み」を押したときだけ読む。開いている間に、裏で読み直さない。
 *
 * 開き直しと読み直しの間は、前に読んだ一覧を出したままにし、読み終えたら入れ替える。読めなかったときも、一覧は残す。選ぼうとしている行が、途中で動かないようにするため。
 * 重ねて読んだときは、最後に頼んだ答えだけを使う。
 *
 * @param purpose 候補の使い道。サーバーが、もう一方に使われているリポジトリを除く。
 * @returns 読む状態 `state`、開くときに呼ぶ `open`、「再読み込み」で呼ぶ `refresh`。関数は、描画をまたいでも同じものを返す。
 */
export function useRepositoryCandidates(purpose: PickerPurpose) {
  const [state, setState] = useState<CandidateState>({ kind: "loading" });
  const latest = useRef(0);

  const load = useCallback(
    (refresh: boolean) => {
      latest.current += 1;
      const ticket = latest.current;
      setState((current) => startLoading(current, refresh));
      void fetchRepositoryCandidates(refresh, purpose).then((result) => {
        if (ticket !== latest.current) return;
        setState((current) =>
          result.ok
            ? {
                kind: "loaded",
                list: result.list,
                refreshing: false,
                refreshFailure: undefined,
              }
            : failLoading(current, candidateListMessage(result)),
        );
      });
    },
    [purpose],
  );

  return {
    state,
    open: useCallback(() => load(false), [load]),
    refresh: useCallback(() => load(true), [load]),
  };
}

import { useRouter } from "@tanstack/react-router";
import { useEffect, useState } from "react";

import { useOnPhone } from "@/client/components/phone-mode";
import { refreshScheduledChecks } from "@/client/features/products/api/products-api";
import { createRefreshQueue } from "@/client/features/products/lib/refresh-queue";
import { recheckFailureMessage } from "@/client/features/products/lib/repository-blocker-text";

/** 設定ファイルを読み直すプロダクト。`repositories` は、リポジトリの `owner/name`。 */
export type RefreshedProduct = {
  readonly id: string;
  readonly repositories: readonly string[];
};

// 並びが替わると読み直しが走るので、同じものを渡し続ける。
const NO_PRODUCTS: readonly RefreshedProduct[] = [];
const NOTHING_BUSY: ReadonlySet<string> = new Set();
const NO_FAILURES: ReadonlyMap<string, string> = new Map();

/**
 * 設定のファイルを読み直して、画面のデータを新しくする関数と、その状態を返す。
 *
 * 画面を開いたときと、プロダクトかリポジトリが増えたか減ったときは、自分で読み直す。人は「再確認」でも読み直せる。
 * 読み直しは GitHub に問い合わせるので、数秒かかることがある。1つずつ読み、終わるごとに画面を新しくする(`createRefreshQueue`)。
 * 1つのプロダクトで失敗しても次へ進み、理由をプロダクトごとに覚える。
 * 画面を離れたら、読んでいるものだけを終えて止まる。
 * スマホの入口は、読み直しも断るので、スマホの画面では何も読み直さない。
 *
 * @param all 読み直すプロダクト。並びが変わらない間は、読み直さない。
 * @returns 1つのプロダクトを読み直す `refresh`、読んでいるか頼まれて待っているプロダクトの ID `busy`、読み直せなかった理由の文をプロダクトの ID ごとに持つ `failures`。
 */
export function useRefreshScheduledChecks(all: readonly RefreshedProduct[]) {
  const products = useOnPhone() ? NO_PRODUCTS : all;
  const router = useRouter();
  const [busy, setBusy] = useState(NOTHING_BUSY);
  const [failures, setFailures] = useState(NO_FAILURES);
  const [queue] = useState(() =>
    createRefreshQueue({
      read: async (id) => {
        const result = await refreshScheduledChecks(id);
        // 確かめられなくても、確かめられた分の行は新しくなっているので、いつも読み直す。
        await router.invalidate().catch(() => undefined);
        setFailures((known) => {
          const rest = [...known].filter(([other]) => other !== id);
          return new Map(
            result.ok || result.reason === "not_found"
              ? rest
              : [...rest, [id, recheckFailureMessage(result)]],
          );
        });
      },
      onBusyChange: setBusy,
    }),
  );

  useEffect(() => {
    queue.sync(
      // リポジトリのないプロダクトも渡す。最後の1つを外したことを、列が知るため。
      products.map(({ id, repositories }) => ({
        id,
        version: repositories.join(" "),
      })),
    );
    return () => queue.sync([]);
  }, [queue, products]);

  return { refresh: queue.again, busy, failures };
}

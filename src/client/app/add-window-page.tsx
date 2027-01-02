import { getRouteApi, useRouter } from "@tanstack/react-router";

import type { router as appRouter } from "@/client/app/router";
import { useOnPhone } from "@/client/components/phone-mode";
import { reportScreenUse } from "@/client/features/factory/api/factory-api";
import { livePollingInterval } from "@/client/features/factory/lib/live-polling";
import { loadedItems } from "@/client/features/products/lib/product-list";
import { AddWorkItemWindow } from "@/client/features/work-items/components/add-work-item-window";
import { useLivePolling } from "@/client/hooks/use-live-polling";
import { useScreenPresence } from "@/client/hooks/use-screen-presence";
import { useStaleData } from "@/client/hooks/use-stale-data";

// router.tsx がこのファイルを import しているので、rootRoute を import すると循環になる。ID で引く。
const rootApi = getRouteApi("__root__");

/**
 * タスクの追加の入力だけを出す画面(`/add-item`)。アプリの枠(`AppShell`)の外に出す。
 *
 * 枠が受け持つことのうち、選択肢を新しく保つ読み直しと、画面を使っていることの知らせだけを、ここで続ける。
 * 画面が古くなっても、自分では読み込み直さない。入力の途中の画像が消えるため。
 */
export function AddWindowPage() {
  const router = useRouter();
  // 型の引数を省くと any に崩れる(理由は router.tsx の冒頭)。
  const { products, factory, setups } =
    rootApi.useLoaderData<typeof appRouter>();
  const stale = useStaleData();
  useLivePolling(
    livePollingInterval(factory, { itemSettling: false, stale }),
    () => router.invalidate(),
    false,
  );
  useScreenPresence(reportScreenUse, {
    onPhone: useOnPhone(),
    away: factory !== null && factory.away !== null,
  });
  return <AddWorkItemWindow products={loadedItems(products)} setups={setups} />;
}

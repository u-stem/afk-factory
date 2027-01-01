import { staleData } from "@/client/lib/stale-data";

/** 今出しているルートを読み直せるルーター。`useRouter()` が満たす。 */
type Reloadable = {
  readonly invalidate: () => Promise<void>;
  readonly state: {
    readonly matches: readonly { readonly routeId: string }[];
  };
};

/**
 * 今出している画面を読み直し、新しい内容を出せたかを返す。
 *
 * `router.invalidate()` は、読めなくても失敗にならない。loader が、前に読めた値を返すためである(`createReloadSafeLoader`)。
 * 読み直せたかで次の動きを変える所は、`invalidate()` ではなく、これを使う。
 *
 * @param router 画面のルーター。
 * @returns 出しているルートのどれかが前の値のままなら false。
 */
export async function reloadScreen(router: Reloadable): Promise<boolean> {
  try {
    await router.invalidate();
  } catch {
    return false;
  }
  const stale = staleData.snapshot();
  return !router.state.matches.some(({ routeId }) => stale.has(routeId));
}

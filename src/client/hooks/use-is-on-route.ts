import { useRouter, useRouterState } from "@tanstack/react-router";

type MatchRoute = ReturnType<typeof useRouter>["matchRoute"];

/**
 * 開いている画面が、あるパスに当たるかを返す。答えが変わったときだけ、描き直す。
 *
 * ルーターの `useMatchRoute` は使わない。画面が変わらなくても、読み直しの始まりと終わりを受け取り、使う部品とその中を、5秒ごとに2度ずつ描き直すため。
 * アプリの枠で使うと、画面全体が描き直され、スクロールが引っかかる。
 *
 * @param read `matchRoute` で調べて、当たるかを答える関数。
 */
export function useIsOnRoute(
  read: (matchRoute: MatchRoute) => boolean,
): boolean {
  const router = useRouter();
  return useRouterState({ select: () => read(router.matchRoute) });
}

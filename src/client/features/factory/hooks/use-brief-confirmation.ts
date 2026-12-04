import { useCallback, useEffect, useState } from "react";

// 済んだことを示す表示を、出しておく時間。
const CONFIRMATION_MS = 2000;

/**
 * 操作が済んだことを、少しの間だけ示すための印を持つ。保存とコピーのボタンの印に使う。
 *
 * 出している間にもう一度出すと、その時から数え直す。
 *
 * @returns 印を出しているか `shown`、出す `show`、すぐ下ろす `hide`。関数は、描画をまたいでも同じものを返す。
 */
export function useBriefConfirmation() {
  // 出した回数。出し直すたびに替わるので、タイマーを数え直せる。下ろしている間は undefined。
  const [shownCount, setShownCount] = useState<number | undefined>(undefined);
  useEffect(() => {
    if (shownCount === undefined) return;
    const timer = setTimeout(() => setShownCount(undefined), CONFIRMATION_MS);
    return () => clearTimeout(timer);
  }, [shownCount]);
  const show = useCallback(() => {
    setShownCount((count) => (count ?? 0) + 1);
  }, []);
  const hide = useCallback(() => setShownCount(undefined), []);
  return { shown: shownCount !== undefined, show, hide };
}

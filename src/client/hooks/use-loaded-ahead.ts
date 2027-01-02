import { useEffect, useLayoutEffect, useRef, useState } from "react";

/**
 * 隣のタブの中身を、開く前に読む。指で払ったときに、読み終わるのを待たせないため。
 *
 * @param key 読むものを見分ける文字列。変わると読み直す。undefined の間は読まない。
 * @param load 読む関数。鍵を受け取る。読めなければ、何も返さない。開くときに、ふつうに読むため。
 * @returns 読めたもの。まだ読めていないときと、読まない間は undefined。
 */
export function useLoadedAhead<T>(
  key: string | undefined,
  load: (key: string) => Promise<T>,
): T | undefined {
  const [ahead, setAhead] = useState<{
    readonly key: string;
    readonly value: T;
  }>();
  const latest = useRef(load);
  useLayoutEffect(() => {
    latest.current = load;
  });
  useEffect(() => {
    if (key === undefined) return;
    let wanted = true;
    void latest.current(key).then(
      (value) => {
        if (wanted) setAhead({ key, value });
      },
      () => undefined,
    );
    return () => {
      wanted = false;
    };
  }, [key]);
  return ahead?.key === key ? ahead?.value : undefined;
}

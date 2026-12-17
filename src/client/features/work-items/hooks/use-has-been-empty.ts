import { useEffect, useRef } from "react";

/**
 * この画面で、一覧が空だったことがあるかを返す。あれば、一覧が空から入れ替わって現れる行を動かす。
 *
 * 描画の最中は読むだけにし、真への更新は `useEffect` で行う。
 * 入れ替わりの待ちの間に再描画されても、値が戻らないようにするため。
 *
 * @param count 今の一覧の件数。0 になった時点で、空だったことを覚える。
 * @returns 描画を始めてから一度でも `count` が 0 だったか。一度真になると、画面を作り直すまで戻らない。
 */
export function useHasBeenEmpty(count: number): boolean {
  const hasBeenEmpty = useRef(count === 0);
  useEffect(() => {
    if (count === 0) hasBeenEmpty.current = true;
  }, [count]);
  return hasBeenEmpty.current;
}

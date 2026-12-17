import { useEffect, useRef } from "react";

// この画面で、一覧が空だったことがあるか。あれば、一覧が空から入れ替わって現れる行を動かす。
// 描画の最中は読むだけにする。入れ替わりの待ちの間に再描画されても、値が戻らないようにするため。
export function useHasBeenEmpty(count: number): boolean {
  const hasBeenEmpty = useRef(count === 0);
  useEffect(() => {
    if (count === 0) hasBeenEmpty.current = true;
  }, [count]);
  return hasBeenEmpty.current;
}

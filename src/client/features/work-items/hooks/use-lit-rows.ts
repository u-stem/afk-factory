import { useEffect, useState } from "react";

/**
 * 今の描画で入る行の地を、光らせるかを決める。
 *
 * 前に読めた内容で開いた画面では、開いた後の読み直しで、今の内容に替わる。そこで入る行は、画面を開いたことの続きなので、光らせない。
 * 今の内容に替わる描画では、まだ偽を返す。真にするのは、その描画を終えた後である。
 *
 * @param caughtUp 出している内容が、開いた後に読んだものか。前に読めた内容なら偽。
 */
export function useLitRows(caughtUp: boolean): boolean {
  const [lit, setLit] = useState(caughtUp);
  useEffect(() => {
    setLit(caughtUp);
  }, [caughtUp]);
  return lit;
}

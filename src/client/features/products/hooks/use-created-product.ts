import { useEffect, useState } from "react";

// 追加のダイアログで作ったばかりのプロダクトの ID。そのプロダクトの設定の画面が、着いたときに1度だけ読む。
let createdProductId: string | undefined;

/**
 * 作ったばかりのプロダクトを覚える。追加のダイアログが、そのプロダクトの画面へ移る前に呼ぶ。
 *
 * @param id 作ったプロダクトの ID。
 */
export function markCreatedProduct(id: string): void {
  createdProductId = id;
}

/**
 * 覚えた、作ったばかりのプロダクトを忘れる。画面へ移れなかったときと、画面が印を使ったときに呼ぶ。
 *
 * 覚えているのが別のプロダクトなら、忘れない。続けて作った後のプロダクトの印を、前の保存が消さないため。
 *
 * @param id 忘れるプロダクトの ID。
 */
export function forgetCreatedProduct(id: string): void {
  if (createdProductId === id) createdProductId = undefined;
}

/**
 * 作ったばかりのプロダクトの画面に、着いたところかを返す。
 *
 * 描画の中では読むだけにし、忘れるのはエフェクトで行う。開発の StrictMode は、初期値の関数を2回呼ぶため。
 * 印は、最初に描いた部品だけが使う。後で同じプロダクトの画面を開いても、true にならない。
 *
 * @param productId 描いているプロダクトの ID。
 * @returns 追加のダイアログで作って、すぐこの画面へ移ってきたなら true。部品が作り直されるまで変わらない。
 */
export function useArrivedFromCreation(productId: string): boolean {
  const [arrived] = useState(() => createdProductId === productId);
  useEffect(() => {
    if (arrived) forgetCreatedProduct(productId);
  }, [arrived, productId]);
  return arrived;
}

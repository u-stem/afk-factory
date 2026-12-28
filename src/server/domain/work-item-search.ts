/**
 * タスクを探すときの、語の読み方。
 *
 * 当て方の決まりは docs/ui/sidebar.md の「コマンドパレット」にある。
 * 画面は、終わっていないタスクを自分で当てるので、同じ読み方を `client/features/work-items/lib/work-item-search.ts` にも持つ。
 * 2つが揃っていることは、`work-item-search-server-parity.medium.test.ts` が確かめる。
 */

import { workItemDigits } from "@/server/domain/work-item-ref";

/** 探す語の1つ。タスクは、すべての語に当たるときに当たる。 */
export type SearchTerm = {
  /** 題の部分と比べる語。打ったままの文字。 */
  readonly text: string;
  /** 番号の形の語(`143`、`#143`、`AFK-143`)の数字。番号の前方と比べる。番号の形でなければ null。 */
  readonly digits: string | null;
};

/**
 * 打った文を、探す語に分ける。空白(全角を含む)で区切る。
 *
 * @param query 打った文。
 * @returns 語の並び。空か空白だけの文では空で、絞らないことを表す。
 */
export function searchTermsOf(query: string): readonly SearchTerm[] {
  return query
    .split(/\s+/)
    .filter((word) => word !== "")
    .map((text) => ({
      text,
      // 日本語の入力のままでも番号を打てるよう、全角の `＃` と英数字は、半角に直してから見る。
      digits: workItemDigits(text.normalize("NFKC")) ?? null,
    }));
}

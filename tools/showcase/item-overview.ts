/** 説明の長いタスクと、その図解の見本。図解には、説明に書いてあることだけを描いてある。 */

import type { Overview } from "@/server/domain/overview";
import { createSqliteItemOverviewRepository } from "@/server/infrastructure/db/sqlite-item-overview-repository";

import type { ShowcaseContext } from "./context";

/** 図解のあるタスクの題。 */
export const DESCRIBED_TITLE = "注文の取り消しを、店の人の承認なしで済ませる";

/** 図解のあるタスクの説明。図解を作る長さ(`ITEM_OVERVIEW_MIN_LENGTH`)を超える。 */
export const LONG_DESCRIPTION = `## 何をしたいか

- 発送の準備を始める前の注文は、客が自分で取り消せるようにする
- 店の人の承認は、準備を始めた後の注文だけに残す

## きっかけ

- 取り消しの依頼は、どれも店の人が注文の画面を開いて承認している
- 先週は42件あり、すべて承認した
  - 断った依頼は、1件もない
- 夜に来た依頼は、翌朝まで待たせている
  - その間に発送の準備が始まり、送料を店が負担した注文が3件あった

## 今の状態

- 客が「取り消しを依頼」を押すと、注文の状態は \`cancel_requested\` になる
  - 処理は \`src/orders/cancel.ts\` の \`requestCancel\` である
  - 店の人が承認すると、\`approveCancel\` が在庫と代金を戻す
- 準備を始めたかは、\`orders.packed_at\` が空でないことで分かる
- 代金は、支払いのサービスに頼んで戻す
  - 頼みが失敗すると、注文の状態は変わらず、記録だけが残る
- 取り消しの知らせは、客にだけメールで届く

## 決めたこと

- 準備を始める前の注文は、押したその場で取り消す
  - 在庫を戻してから、代金を戻す
- 準備を始めた後の注文は、今と同じく、店の人の承認を待つ
- 押す前に、取り消すと元に戻せないことを伝える
- 代金を戻せなかったときは、店の人に知らせ、注文の画面に「返金の確認が必要」と出す
  - 在庫は戻したままにする
- 店の人には、取り消された注文を、朝に1回まとめて知らせる

## 受け入れ条件

- 準備を始める前の注文で「取り消す」を押すと、承認を待たずに、取り消し済みになる
- 同時に準備が始まった注文は、取り消さず、承認を待つ
- 代金を戻せなかった注文が、店の人の画面の先頭に出る
- 同じ注文で「取り消す」を2回押しても、代金は1回だけ戻る
- 取り消し済みの注文を開いても、「取り消す」は出ない
- 朝の知らせに、前の日に取り消された注文の番号と金額が並ぶ

## しないこと

- 一部の商品だけの取り消しは、扱わない
- 発送した後の返品は、変えない
- 取り消しの理由を、客に聞かない

## 手がかり

- \`src/orders/cancel.ts\`
- \`src/orders/cancel.test.ts\`
- \`src/payments/refund.ts\`
- \`docs/orders.md\` の「取り消し」
`;

/** `LONG_DESCRIPTION` の図解。 */
export const DESCRIPTION_OVERVIEW: Overview = {
  before:
    "注文を取り消すたびに店の人の承認を待ち、夜の依頼は翌朝まで進まない。",
  after:
    "発送の準備を始める前なら、押したその場で取り消せ、承認は準備の後だけになる。",
  blocks: [
    {
      kind: "flow",
      title: "取り消しの流れ",
      trunk: [
        { text: "客が「取り消す」を押す", tone: "plain" },
        { text: "準備を始めたか見る", tone: "main" },
      ],
      branches: [
        {
          when: { text: "まだ始めていない", tone: "main" },
          action: "在庫と代金を戻す",
          note: "店の人の承認は、待たない",
          result: { text: "取り消し済み", tone: "good" },
        },
        {
          when: { text: "始めている", tone: "plain" },
          action: "今と同じく、店の人の承認を待つ",
          note: null,
          result: { text: "承認待ち", tone: "person" },
        },
        {
          when: { text: "代金を戻せない", tone: "caution" },
          action: "店の人に知らせ、注文の画面の先頭に出す",
          note: "在庫は、戻したままにする",
          result: { text: "返金の確認が必要", tone: "caution" },
        },
      ],
    },
    {
      kind: "numbers",
      title: "先週の取り消しの依頼",
      items: [
        { value: "42件", note: "すべて承認した" },
        { value: "3件", note: "翌朝まで待つ間に、送料を店が負担した" },
      ],
    },
    {
      kind: "tags",
      title: "しないこと",
      items: [
        { text: "一部の商品だけの取り消し", tone: "plain" },
        { text: "発送した後の返品の変更", tone: "plain" },
        { text: "取り消しの理由を聞く", tone: "plain" },
      ],
    },
  ],
};

/**
 * 説明の長いタスクと、その図解を足す。
 *
 * @param context 見本を書く道具。
 */
export function seedItemOverview({ db, addItem, ago }: ShowcaseContext): void {
  const id = addItem("described", {
    title: DESCRIBED_TITLE,
    kind: "feature",
    description: LONG_DESCRIPTION,
    product: "store",
    createdAgoMinutes: 60 * 15,
  });
  createSqliteItemOverviewRepository(db).record(
    { id, title: DESCRIBED_TITLE, description: LONG_DESCRIPTION },
    DESCRIPTION_OVERVIEW,
    ago(60 * 15 - 1),
  );
}

/**
 * 設計の反証の見本。
 *
 * 反論の中身は、要件と設計の見本(`gate-document-fixtures.ts`)に合わせる。
 */

import type { RefutationResult } from "@/server/domain/design-refutation";

/**
 * まとめた門の見本(`COMBINED_GATE_TITLE`)の反証。
 *
 * 直さなかった MUST を1件持つ。画面が、開いたまま出す反論である。直した反論と、受け取らなかった反論も持つ。
 */
export const COMBINED_GATE_REFUTATION: RefutationResult = {
  outcome: "refuted",
  reason: null,
  objections: [
    {
      label: "must",
      about: "flow",
      title: "2つの注文が同時に確定すると、同じ商品を2回知らせる",
      body: [
        "知らせた時刻は、メールを送れた後に書く。1つ目の注文が送っている間に、2つ目の注文が確定すると、時刻はまだ空である。",
        "",
        "2つ目も「下回った」と判断して、同じ商品のメールをもう1通送る。",
      ].join("\n"),
      evidence: [
        { kind: "code", path: "src/orders/confirm.ts", line: 48 },
        { kind: "criterion", number: 3 },
      ],
      answer: {
        status: "declined",
        reason:
          "確定の処理は `src/orders/queue.ts:21` で1件ずつ流れるので、同時には確定しない。",
      },
    },
    {
      label: "must",
      about: "impact",
      title: "注文の取り消しで戻る在庫が、抜けている",
      body: "在庫を戻すのは、手で直す画面だけではない。注文の取り消しも、在庫を増やす。知らせた時刻を消さないと、次に下回ったときに知らせない。",
      evidence: [{ kind: "code", path: "src/orders/cancel.ts", line: 33 }],
      answer: {
        status: "fixed",
        reason: "取り消しでも、知らせた時刻を消すことを、方針に足した。",
      },
    },
    {
      label: "imo",
      about: "test",
      title: "送れなかったときの確かめは、2通目が届くところまで見たい",
      body: "送れなかった後に、次の確定でもう一度送ることは、この変更の決まりである。今の節は、確定が取り消されないことだけを確かめる。",
      evidence: [{ kind: "criterion", number: 2 }],
      answer: {
        status: "fixed",
        reason: "次の確定で送ることを、テストの節に足した。",
      },
    },
  ],
  dropped: [
    {
      label: "nits",
      title: "知らせる数の列に、既定の値がない",
      reason: "evidence_not_found",
    },
  ],
  answerStop: null,
};

/** 設計の確認を待つ見本(`DESIGN_GATE_TITLE`)の反証。直さなかった MUST がないので、画面は1行に畳む。 */
export const DESIGN_GATE_REFUTATION: RefutationResult = {
  outcome: "refuted",
  reason: null,
  objections: [
    {
      label: "must",
      about: "interface",
      title: "終わりの日の注文が、時差の分だけ抜ける",
      body: "注文の日時は、世界標準時で保存している。店の時刻の日付のまま比べると、終わりの日の夕方から後の注文が入らない。",
      evidence: [{ kind: "code", path: "src/orders/query.ts", line: 72 }],
      answer: {
        status: "fixed",
        reason: "期間を世界標準時の範囲に直してから比べることを、節に足した。",
      },
    },
  ],
  dropped: [],
  answerStop: null,
};

/** 書き直した設計の見本(`DESIGN_REDONE_TITLE`)の反証。上限に達して、終えられなかった。 */
export const REDONE_REFUTATION: RefutationResult = {
  outcome: "failed",
  reason: "budget_cap",
};

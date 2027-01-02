import { describe, expect, test } from "bun:test";

import { REVIEW_METHODS } from "@/server/application/bundled-methods.test-support";
import {
  aspectFieldLine,
  aspectLines,
} from "@/server/application/review-aspect-prompt";
import { REVIEW_ASPECTS } from "@/server/domain/review-aspect";

// 頼みのうち、観点ごとの行だけを取り出す。
const linesOf = (text: string) => text.split("\n").slice(1, -2);

const security = (content: string) =>
  linesOf(
    aspectLines(["security"], [{ name: "afk-review-security.md", content }]),
  );

describe("aspectLines", () => {
  test("has one line for each aspect that applies, in the given order", () => {
    expect(
      aspectLines(["acceptance", "impact", "migration"], REVIEW_METHODS)
        .split("\n")
        .flatMap((line) => /^ {2}- `(\w+)`: /.exec(line)?.[1] ?? []),
    ).toEqual(["acceptance", "impact", "migration"]);
  });

  // 見方をファイルに移しても、差し替えのない実行が受け取る文は変わらない。
  test("keeps the text of every aspect when nothing is replaced", () => {
    expect(linesOf(aspectLines(REVIEW_ASPECTS, REVIEW_METHODS))).toEqual([
      "  - `acceptance`: 受け入れる人です。頼まれたことと、渡した条件を、空、境界、失敗、途中でやめた場合まで満たすかを見ます。",
      "    - 外部のサービスへ送る処理では、自分の上限(大きさ、件数、回数など)を、相手の上限と照らしてください。相手の上限は、プランや権限で変わる場合も見ます。自分の上限のほうが大きければ、相手に断られたときに、利用者が原因に気づけるかを見ます。相手の上限を確かめられなければ、確かめられなかったこととして書いてください。",
      "  - `impact`: 今ある機能を守る人です。この変更で動きが変わる、ほかの場所、状態、場合をすべて挙げ、1つずつ、壊れないかを見ます。挙げた場所は、問題がなくても、見た結果を添えて、報告の `checked` に「**影響**: 」で始めて書いてください。1件に収まらなければ、3件までに分けてください。",
      "  - `design`: 設計した人です。渡した設計と違う所、設計の前提が成り立っていない所、設計にあって作られていない所を見ます。設計どおりでも、壊れる所は指摘にしてください。",
      "  - `ui`: 使う人です。見た目、操作、出力の文で、迷う所、読めない所、できなくなる操作を見ます。",
      "    - リポジトリの指示(CLAUDE.md など)が指す、画面の決まりの文書に照らしてください。変えた部品や形の名前で検索して、関わる節を読みます。",
      "    - 同じ画面と、リポジトリのほかの画面が、同じ問題を解いている既存の形(先例)とも比べてください。部品の選び方と、値の表し方(既定の値に従うか、上書きするかなど)です。",
      "    - 食い違いは、決まりの文書の場所(ファイルと節)か、先例のファイルを本文に添えて、指摘にしてください。決まりの文書に反するものは、実害がなければ `nits` にしてください。再レビューで、書く指摘の範囲や印を絞るよう頼んだときは、その決まりに従ってください。",
      "  - `security`: 攻撃する人です。外からの入力、権限のない人の操作、秘密の値と個人情報の出る先、開くだけで動くコマンドを、悪用できないかを見ます。",
      "  - `migration`: 切り替え作業をする人です。今あるデータと、動いている前の版に当てたときに失敗しないか、途中で止まったときに続けられるか、戻せるかを見ます。",
      "  - `interface`: 連携先の開発者です。入力、出力、既定、エラーの形が変わって、今の使い方が壊れないか、文書と合うかを見ます。",
      "  - `operation`: 運用する人です。量や頻度が増えたときに持つか、止まったときに気づけるか、設定と既定で安全に動くかを見ます。",
    ]);
  });

  test("puts a replaced method under the stance when it starts with a heading", () => {
    expect(security("# 見方\r\n\r\n- 鍵の出る先を見る。\n")).toEqual([
      "  - `security`: 攻撃する人です。",
      "    # 見方",
      "    - 鍵の出る先を見る。",
    ]);
  });

  test.each(["-", "*", "+", "・", "1."])(
    "puts a replaced method under the stance when it starts with a list (%s)",
    (mark) => {
      expect(security(`${mark} 鍵の出る先を見る。`)).toEqual([
        "  - `security`: 攻撃する人です。",
        `    ${mark} 鍵の出る先を見る。`,
      ]);
    },
  );

  test("continues the stance with the first sentence of a replaced method", () => {
    expect(security("鍵の出る先を見ます。\n- ログも見る。")).toEqual([
      "  - `security`: 攻撃する人です。鍵の出る先を見ます。",
      "    - ログも見る。",
    ]);
  });

  test("keeps the fixed rule of an aspect whose method is replaced", () => {
    expect(
      aspectLines(
        ["design"],
        [{ name: "afk-review-design.md", content: "- 図を見る" }],
      ),
    ).toContain("設計どおりでも、壊れる所は指摘にしてください。");
  });

  test("keeps the rule about the marks of the screens when the method is replaced", () => {
    expect(
      aspectLines(
        ["ui"],
        [{ name: "afk-review-ui.md", content: "- 色を見る" }],
      ),
    ).toContain("実害がなければ `nits`");
  });

  test("puts the rules of the prompt above a replaced method", () => {
    expect(aspectLines(["security"], REVIEW_METHODS)).toContain(
      "決まりと食い違うときは、決まりを優先してください。",
    );
  });

  test("does not ask about the rules of the screens without that aspect", () => {
    expect(aspectLines(["acceptance", "impact"], REVIEW_METHODS)).not.toContain(
      "画面の決まり",
    );
  });
});

describe("aspectFieldLine", () => {
  test("offers only the aspects that the review read for", () => {
    expect(aspectFieldLine(["acceptance", "security"])).toContain(
      "`acceptance`、`security` のどれか",
    );
  });
});

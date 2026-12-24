import type { MethodFile } from "@/server/domain/stage-methods";

/**
 * 同梱のレビューの見方と、同じ中身の見本。
 *
 * small のテストは、同梱のファイルを読めないので、これを使う。
 * 同梱のものと同じことは、`extension-files.medium.test.ts` が確かめる。
 */
export const REVIEW_METHODS: readonly MethodFile[] = [
  {
    name: "afk-review-acceptance.md",
    content:
      "頼まれたことと、渡した条件を、空、境界、失敗、途中でやめた場合まで満たすかを見ます。",
  },
  {
    name: "afk-review-design.md",
    content:
      "渡した設計と違う所、設計の前提が成り立っていない所、設計にあって作られていない所を見ます。",
  },
  {
    name: "afk-review-ui.md",
    content: [
      "見た目、操作、出力の文で、迷う所、読めない所、できなくなる操作を見ます。",
      "",
      "- リポジトリの指示(CLAUDE.md など)が指す、画面の決まりの文書に照らしてください。変えた部品や形の名前で検索して、関わる節を読みます。",
      "- 同じ画面と、リポジトリのほかの画面が、同じ問題を解いている既存の形(先例)とも比べてください。部品の選び方と、値の表し方(既定の値に従うか、上書きするかなど)です。",
    ].join("\n"),
  },
  {
    name: "afk-review-security.md",
    content:
      "外からの入力、権限のない人の操作、秘密の値と個人情報の出る先を、悪用できないかを見ます。",
  },
  {
    name: "afk-review-migration.md",
    content:
      "今あるデータと、動いている前の版に当てたときに失敗しないか、途中で止まったときに続けられるか、戻せるかを見ます。",
  },
  {
    name: "afk-review-interface.md",
    content:
      "入力、出力、既定、エラーの形が変わって、今の使い方が壊れないか、文書と合うかを見ます。",
  },
  {
    name: "afk-review-operation.md",
    content:
      "量や頻度が増えたときに持つか、止まったときに気づけるか、設定と既定で安全に動くかを見ます。",
  },
];

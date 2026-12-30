/**
 * 調査報告の見出し。画面の調査結果のタブ(章、目次、平文)と、`afktory show` が、同じ名前を同じ順で使う。
 *
 * キーの並びが、報告に出す順である。`references` は、調査内容の1件の下に付く小見出しで、章ではない。
 * 見出しの名前を替えるときは、ここだけを直す。
 */
export const INVESTIGATION_REPORT_HEADINGS = {
  overview: "概要",
  scope: "調べた範囲",
  conclusion: "結論",
  unverified: "確認していないこと",
  nextSteps: "次の一手",
  findings: "調査内容",
  references: "参照",
} as const;

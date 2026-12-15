/**
 * 監査の指摘が答える、「防げた段」の語の一覧。ファクトリーのどの段が、その問題を防げたかを表す。
 *
 * 監査の頼みの文は、この一覧から作る。指摘の本文には、この中の1語を書かせる。
 * 語は、後から数えるときの鍵なので、並べ替えても書き換えても、数え方が変わる。
 * 呼び名は、文書の用語に合わせる(`docs/factory/pipeline.md` と `docs/glossary.md`)。
 * 「登録の前の確かめ」は、作業項目を足す前の確かめ、「設計」は、設計から始めるパターンの設計、「検証」は、実行の検証、「修正の実行」は、確認待ちの PR を直す実行である。
 */
export const AUDIT_PREVENTABLE_STAGES = [
  "登録の前の確かめ",
  "設計",
  "実装",
  "検証",
  "レビュー",
  "修正の実行",
  "PR の本文",
  "人の確認",
  "該当なし",
] as const;

/** 監査の指摘が答える、「直す所」の語の一覧。監査の頼みの文は、この一覧から作る。 */
export const AUDIT_FIX_TARGETS = [
  "ファクトリーの仕組み",
  "プロダクトのコード",
  "両方",
] as const;

/** 指摘の本文の先頭に書かせる、「防げた段」の行の見出し。 */
export const AUDIT_STAGE_LINE_LABEL = "防げた段";

/** 指摘の本文の先頭に書かせる、「直す所」の行の見出し。 */
export const AUDIT_TARGET_LINE_LABEL = "直す所";

// 段ごとの意味。エージェントが、語を選ぶ手がかりにする。
const STAGE_MEANINGS: Readonly<
  Record<(typeof AUDIT_PREVENTABLE_STAGES)[number], string>
> = {
  登録の前の確かめ: "頼みが曖昧か足りず、着手の前に確かめていれば防げた",
  設計: "設計の段で決めていれば防げた",
  実装: "実装が、頼みどおりに作れていれば防げた",
  検証: "テストや検査が落としていれば防げた",
  レビュー:
    "レビューが見つけていれば、または、見送った指摘を直していれば防げた",
  修正の実行: "指摘を渡した後の修正が、直し損ねたか、新しい問題を足した",
  "PR の本文": "PR の本文が、実際の変更を正しく説明していれば防げた",
  人の確認: "人の確認で気づけた",
  該当なし: "ファクトリーのどの段も、防げなかった",
};

// 直す所ごとの意味。
const TARGET_MEANINGS: Readonly<
  Record<(typeof AUDIT_FIX_TARGETS)[number], string>
> = {
  ファクトリーの仕組み:
    "プロンプト、段の作り、決まり、検査など、ファクトリーの側を直す",
  プロダクトのコード: "見直した PR が変えたコードを直す",
  両方: "ファクトリーの側と、プロダクトのコードの両方を直す",
};

/**
 * 指摘ごとの、「防げた段」と「直す所」を答えさせる、監査の頼みの文を作る。
 *
 * 指摘の本文の先頭に、決まった2行を書かせる。語は、一覧(`AUDIT_PREVENTABLE_STAGES`、`AUDIT_FIX_TARGETS`)から1つ選ばせる。
 * 一覧が、頼みの文と、後から数える側の、唯一の元である。
 *
 * @returns 頼みの文の行。
 */
export function attributionInstructions(): string[] {
  return [
    "指摘の本文の先頭に、次の2行を、この形のまま書いてください。",
    "",
    `${AUDIT_STAGE_LINE_LABEL}: <語を1つ>`,
    `${AUDIT_TARGET_LINE_LABEL}: <語を1つ>`,
    "",
    `「${AUDIT_STAGE_LINE_LABEL}」は、ファクトリー(PR を作り、レビューし、直す仕組み)の、どの段が、この問題を防げたかです。次の語から1つ選んでください。`,
    "",
    ...AUDIT_PREVENTABLE_STAGES.map(
      (stage) => `- ${stage}: ${STAGE_MEANINGS[stage]}`,
    ),
    "",
    `「${AUDIT_TARGET_LINE_LABEL}」は、この問題を直すために、何を直すかです。次の語から1つ選んでください。`,
    "",
    ...AUDIT_FIX_TARGETS.map(
      (target) => `- ${target}: ${TARGET_MEANINGS[target]}`,
    ),
    "",
    "語は、ここに書いたとおりに、書き換えずに書いてください。複数を選ばないでください。",
    "「問題なし」のときは、指摘がないので、この2行は要りません。",
  ];
}

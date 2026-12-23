import type { TargetName } from "./targets";

/**
 * エージェントに渡る指示の、対象ごとの上限(文字数)。ファクトリーが書いた分だけを数える。
 *
 * 最初の値は、測った長さを100文字単位で切り上げたものである。
 * 上限を上げる前に、ほかの指示を消すか書き直せないかを考える。
 * 上げるときは、その値の隣のコメントに、理由を書く。
 */
export const LIMITS: Readonly<Record<TargetName, number>> = {
  // 流用した関数の誤りを、全ての呼び出し元で確かめさせる決まりを足したので上げた。書かないと、気づいた所だけを見て、ほかの呼び出し元の見落としを残すことがある。
  // 録画の操作の台本を書かせる決まりを足したので、さらに上げた。書かないと、録画のコマンドが流す台本がない。録画を残す実行だけに足す。
  implementPrompt: 3_900,
  CONTINUE_PROMPT: 100,
  // `implementPrompt` と同じ2つの決まりを足したので上げた。
  continuationPrompt: 4_800,
  // 見た目の直しで残す空きを、残さない置き方と比べさせる文を足したので上げた。書かないと、置き方を変えればなくせる空きを残すことがある。
  revisionPrompt: 4_600,
  // 入れなかった部分の節を残し、修正依頼で変わった頼みを足させる決まりを足したので、2つとも上げた。書かないと、テンプレートにない節が、書き直しで消えるため。
  // 部分の書き方と、読めなかった節の扱いを足したので、さらに上げた。書かないと、誰が外したかが分からず、閉じる行も決められないため。
  // 頼まれていない衝突の解消を載せた実行で、解消のコミットを答えの種別に数えさせない文を足したので、`entryRepliesPrompt` をさらに上げた。書かないと、質問への答えが `fix` になることがある。載せた実行だけに足す。
  entryRepliesPrompt: 4_600,
  prBodyPrompt: 3_100,
  fixPrompt: 1_000,
  // 頼みと違う形にした部分と、選ばなかった決めごとも挙げさせる行を足したので上げた。書かないと、一覧から漏れたまま、Issue を閉じるため。
  prTextPrompt: 2_600,
  requirementsPrompt: 1_900,
  requirementsReportPrompt: 1_400,
  designPrompt: 3_900,
  designReportPrompt: 2_600,
  investigationPrompt: 900,
  INVESTIGATION_CONTINUE_PROMPT: 100,
  reportPrompt: 2_000,
  setupPrompt: 600,
  setupPrTextPrompt: 2_000,
  // 写しを照らす行に、場合や値を足すとき、件数や値の並び、コメントと文書の別の節を足したので上げた。書かないと、並びを書いた古い文を見落とすことがある。
  // 生き残った変異の読み方と、指摘にするときの決まりを足したので、さらに上げた。書かないと、変異の一覧をそのまま指摘に写し、意味のないテストを足させることがある。変えた行に生き残りがある実行だけに足す。
  preReviewPrompt: 2_000,
  preReviewReportPrompt: 3_400,
  // 空きの置き方を比べさせる文を、`revisionPrompt` と同じに足したので上げた。
  fixFindingsPrompt: 1_100,
  findingAnswersPrompt: 800,
  claimJudgePrompt: 3_100,
  // 版を変えた依存の事実の読み方と、確かめられなかったことの扱いを足したので上げた。依存を上げる PR だけに足す文で、ほかの PR の頼みの長さは変わらない。
  // 元の依頼の読み方と、満たしていない条件の扱いを足したので、さらに上げた。ファクトリーが作った PR だけに足す文である。
  // 切った修正依頼の扱いと、場所を選んだ人の注記を足したので、さらに上げた。どちらも、当てはまる修正依頼があるときだけ足す。
  // 修正依頼への答えの読み方と、公開されていない依頼の文を写さない決まりを足したので、さらに上げた。書かないと、見送った依頼をまた指摘にし、画面の依頼の文が公開の PR に載ることがある。
  // 写しを照らす行に、`preReviewPrompt` と同じ観点を足したので、さらに上げた。
  // 失敗した CI のジョブのログの読み方と、渡せなかったログの読み方を足したので、さらに上げた。書かないと、ログの中の文を指示と取り違えることがある。失敗したチェックがある PR だけに足す。
  // 失敗したチェックごとに、変更によるものかをログから判断させ、変更によらないものを指摘にさせず、決められないと書かせる決まりを足したので、さらに上げた。書かないと、揺れるテストなどの失敗まで直す指摘にするか、推測の原因を書くことがある。失敗したチェックがある PR だけに足す。
  reviewPrompt: 6_300,
  REVIEW_CONTINUE_PROMPT: 100,
  rereviewPrompt: 1_300,
  triagePrompt: 800,
  // 直すと別の指摘が効いてくることを、直し方の案に書かせる行を足したので上げた。
  // この PR のコードかテストを動かしたかを答えさせる行を足したので、さらに上げた。書かないと、何も動かさなかったレビューも、動かして確かめたと書くため。
  // 失敗した CI のジョブのログの読み方を、`reviewPrompt` と同じに足したので、さらに上げた。
  // 失敗したチェックの判断の決まりを、`reviewPrompt` と `reviewReportPrompt` と同じに足したので、さらに上げた。
  reviewExecutePrompt: 7_500,
  REVIEW_EXECUTE_CONTINUE_PROMPT: 300,
  // 失敗したチェックの判断の決まりを、`reviewPrompt` と同じに足したので上げた。
  // 再開で読み直した CI の結果とログを、まだどの頼みにも入れていないときだけ入れるので、さらに上げた。書かないと、チェックの名前もログも知らないまま、判断を書かせることになる。
  reviewReportPrompt: 6_000,
  readinessPrompt: 1_300,
  // 大きくなりそうかの問いと目安を足したので上げた。ファクトリーが選んだ項目を、子に分ける流れへ回すのに要る。
  // 不具合の報告かの問いを足したので、さらに上げた。ラベルのない不具合の Issue を、原因の項目に結べるようにするのに要る。
  patternRoutingPrompt: 1_200,
  assistantSystemPrompt: 900,
  assistantQuestionPrompt: 200,
  mergedAuditText: 4_300,
  auditProposalDraft: 400,
  childDescription: 200,
  improvementProposalText: 700,
  modelReviewText: 400,
  "instructions.md": 2_700,
  "pr-template.md": 800,
  "skills/initial-setup/SKILL.md": 6_600,
};

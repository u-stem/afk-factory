import type { TargetName } from "./targets";

/**
 * エージェントに渡る指示の、対象ごとの上限(文字数)。ファクトリーが書いた分だけを数える。
 *
 * 最初の値は、測った長さを100文字単位で切り上げたものである。
 * 上限を上げる前に、ほかの指示を消すか書き直せないかを考える。
 * 上げるときは、その値の隣のコメントに、理由を書く。
 */
export const LIMITS: Readonly<Record<TargetName, number>> = {
  implementPrompt: 3_500,
  CONTINUE_PROMPT: 100,
  continuationPrompt: 4_400,
  revisionPrompt: 4_500,
  // 入れなかった部分の節を残し、修正依頼で変わった頼みを足させる決まりを足したので、2つとも上げた。書かないと、テンプレートにない節が、書き直しで消えるため。
  // 部分の書き方と、読めなかった節の扱いを足したので、さらに上げた。書かないと、誰が外したかが分からず、閉じる行も決められないため。
  entryRepliesPrompt: 4_500,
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
  preReviewPrompt: 1_500,
  preReviewReportPrompt: 3_400,
  fixFindingsPrompt: 1_000,
  findingAnswersPrompt: 800,
  claimJudgePrompt: 3_100,
  // 版を変えた依存の事実の読み方と、確かめられなかったことの扱いを足したので上げた。依存を上げる PR だけに足す文で、ほかの PR の頼みの長さは変わらない。
  // 元の依頼の読み方と、満たしていない条件の扱いを足したので、さらに上げた。ファクトリーが作った PR だけに足す文である。
  // 切った修正依頼の扱いと、場所を選んだ人の注記を足したので、さらに上げた。どちらも、当てはまる修正依頼があるときだけ足す。
  // 修正依頼への答えの読み方と、公開されていない依頼の文を写さない決まりを足したので、さらに上げた。書かないと、見送った依頼をまた指摘にし、画面の依頼の文が公開の PR に載ることがある。
  reviewPrompt: 5_500,
  REVIEW_CONTINUE_PROMPT: 100,
  rereviewPrompt: 1_300,
  triagePrompt: 800,
  // 直すと別の指摘が効いてくることを、直し方の案に書かせる行を足したので上げた。
  reviewExecutePrompt: 6_400,
  REVIEW_EXECUTE_CONTINUE_PROMPT: 300,
  reviewReportPrompt: 4_900,
  readinessPrompt: 1_300,
  // 大きくなりそうかの問いと目安を足したので上げた。ファクトリーが選んだ項目を、子に分ける流れへ回すのに要る。
  // 不具合の報告かの問いを足したので、さらに上げた。ラベルのない不具合の Issue を、原因の項目に結べるようにするのに要る。
  patternRoutingPrompt: 1_200,
  mergedAuditText: 4_300,
  auditProposalDraft: 400,
  childDescription: 200,
  improvementProposalText: 700,
  modelReviewText: 400,
  "instructions.md": 2_700,
  "pr-template.md": 800,
  "skills/initial-setup/SKILL.md": 6_600,
};

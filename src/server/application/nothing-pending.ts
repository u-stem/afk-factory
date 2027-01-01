import type { ListedWorkItem } from "@/server/application/list-work-items";

/**
 * 終わった仕事の行の、進んでいる仕事にしか使わない欄。
 *
 * 着手できない理由、並んでいる修正依頼、PR の衝突、元の Issue の変化、マージの後の問題などである。引くための読みを、終わったタスクの数だけ足さないため、いつも同じ値にする。
 */
export const NOTHING_PENDING = {
  startBlocker: null,
  changeRequestQueued: false,
  pullRequestConflicting: false,
  pullRequestCiFailed: false,
  issueChanged: false,
  postMergeProblem: null,
  inputState: null,
  briefKind: null,
  continuationWait: null,
  findingFixWait: null,
  findingFixOrigin: null,
  blockedBy: [],
  factoryWait: null,
  cautioned: false,
  stopResume: "none",
} as const satisfies Partial<ListedWorkItem>;

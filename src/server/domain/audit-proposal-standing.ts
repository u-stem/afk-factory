import type { AuditSeverity } from "@/server/domain/audit-attribution";
import { isOneOf } from "@/server/domain/is-one-of";
import type { WorkItemStatus } from "@/server/domain/work-item";

/**
 * 提案の扱い。保存する値である。
 *
 * - `open`: まだタスクにしていない
 * - `accepted`: タスクを足した。足したタスクが完全に消えても、もう一度足さないための印でもある
 * - `dismissed`: 人が見送った。今は選べない。前に選んだものだけが残る
 */
export const AUDIT_PROPOSAL_TREATMENTS = [
  "open",
  "accepted",
  "dismissed",
] as const;

/** 提案の扱い。 */
export type AuditProposalTreatment = (typeof AUDIT_PROPOSAL_TREATMENTS)[number];

/**
 * 保存した値が、提案の扱いかを答える。読み戻すときの確かめに使う。
 *
 * @param value 確かめる値。
 */
export function isAuditProposalTreatment(
  value: string,
): value is AuditProposalTreatment {
  return isOneOf(AUDIT_PROPOSAL_TREATMENTS, value);
}

/**
 * 提案の状態。画面の一覧の区切りで、上から並べる順である。
 *
 * - `candidate`: タスクにする条件を満たし、まだ足していない。設定の行き先がないときに、残る
 * - `linked`: 案から足したタスクがある。完了していても、ここである
 * - `once`: 1つの監査だけが挙げた
 * - `dismissed`: 直さないと決めた。人が見送ったか、案から足したタスクを、人がやめた
 */
export const AUDIT_PROPOSAL_STATES = [
  "candidate",
  "linked",
  "once",
  "dismissed",
] as const;

/** 提案の状態。 */
type AuditProposalState = (typeof AUDIT_PROPOSAL_STATES)[number];

/**
 * 案をタスクにする、案を挙げた監査の数。
 *
 * 1回だけでは、その PR だけの事情と見分けられない。2つの監査が同じ案を挙げたら、直す値打ちがあるとみなす。
 */
const ITEM_AUDITS = 2;

/** 提案に結んだタスク。 */
export type AuditProposalLinkedItem = {
  readonly id: string;
  readonly number: number;
  readonly status: WorkItemStatus;
  /** 完了か中止になった時刻。終わっていなければ null。 */
  readonly finishedAt: Date | null;
  /** 削除の印があるか。 */
  readonly deleted: boolean;
};

/** 案を挙げた指摘1件の、数えるのに要る事実。 */
export type AuditedWork = {
  /** 指摘を挙げた監査のタスクの ID。 */
  readonly workItemId: string;
  readonly severity: AuditSeverity;
  /** 監査が見直した作業を、始めた時刻。その実行が、完全に消えていれば null。 */
  readonly startedAt: Date | null;
};

/** 案の状態を決める事実。どれも、期間で絞らない。 */
export type AuditProposalHistory = {
  readonly treatment: AuditProposalTreatment;
  /** いちばん新しく結んだタスク。中止か削除のものも入る。1件も結んでいなければ null。 */
  readonly workItem: AuditProposalLinkedItem | null;
  /** 案を挙げた指摘すべて。並びは問わない。 */
  readonly sightings: readonly AuditedWork[];
};

/** 案の今。 */
export type AuditProposalStanding = {
  readonly state: AuditProposalState;
  /** 結んだタスクが完了した後に始めた作業で、案を挙げた監査の数。 */
  readonly recurrences: number;
  /** ファクトリーが、案からタスクを足す番か。 */
  readonly needsItem: boolean;
};

// 人がやめたタスクか。完了したタスクの削除は、履歴の片付けなので、やめたとはみなさない。
function isDropped({ status, deleted }: AuditProposalLinkedItem): boolean {
  return status === "canceled" || (deleted && status !== "done");
}

// タスクにしてよいだけ挙がったか。「重大」は、1回でも足りる。
function isEnough(works: readonly AuditedWork[]): boolean {
  return (
    countAudits(works) >= ITEM_AUDITS ||
    works.some(({ severity }) => severity === "critical")
  );
}

/**
 * 指摘を挙げた監査の数を数える。同じ監査の2件は、1回と数える。
 *
 * @param sightings 案を挙げた指摘。
 */
export function countAudits(
  sightings: readonly Pick<AuditedWork, "workItemId">[],
): number {
  return new Set(sightings.map(({ workItemId }) => workItemId)).size;
}

/**
 * 指摘が、案から足したタスクの完了の後に始めた作業で、見つかったものかを答える。
 *
 * 監査の時刻でなく、見直した作業を始めた時刻で決める。直す前に始めた作業を、直した後に監査しても、また起きたとは言えないためである。
 * 始めた時刻が分からない作業は、数えない。
 *
 * @param workItem 案に結んだタスク。なければ null。
 * @param sighting 案を挙げた指摘。
 */
export function isAfterFix(
  workItem: AuditProposalLinkedItem | null,
  { startedAt }: Pick<AuditedWork, "startedAt">,
): boolean {
  if (workItem?.status !== "done") return false;
  const { finishedAt } = workItem;
  return finishedAt !== null && startedAt !== null && startedAt > finishedAt;
}

/**
 * 案の状態と、ファクトリーがタスクを足す番かを決める。
 *
 * タスクにするのは、2つ以上の監査が挙げた案と、重さが「重大」の案である。
 * 案から足したタスクが完了した案は、その後に始めた作業で、同じだけ挙がったら、もう一度タスクにする。
 * 人がやめた案は、何回挙がっても、タスクにしない。
 *
 * @param history 案の事実。
 */
export function standingOf(
  history: AuditProposalHistory,
): AuditProposalStanding {
  const { treatment, workItem, sightings } = history;
  // 「対応した」のに、結んだタスクがないのは、そのタスクが完全に消えた案である。もう一度足さない。
  const stopped =
    workItem === null ? treatment === "accepted" : isDropped(workItem);
  if (treatment === "dismissed" || stopped) {
    return { state: "dismissed", recurrences: 0, needsItem: false };
  }
  if (workItem !== null) {
    const recurred = sightings.filter((sighting) =>
      isAfterFix(workItem, sighting),
    );
    return {
      state: "linked",
      recurrences: countAudits(recurred),
      needsItem: isEnough(recurred),
    };
  }
  const needsItem = isEnough(sightings);
  return {
    state: needsItem ? "candidate" : "once",
    recurrences: 0,
    needsItem,
  };
}

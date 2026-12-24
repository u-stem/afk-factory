import {
  AUDIT_SEVERITIES,
  type AuditFixTarget,
  type AuditPreventableStage,
  type AuditSeverity,
} from "@/server/domain/audit-attribution";
import { isOneOf } from "@/server/domain/is-one-of";
import type { ReviewAspect } from "@/server/domain/review-aspect";
import type { WorkItemStatus } from "@/server/domain/work-item";

/**
 * 改善案の扱い。
 *
 * - `open`: まだ決めていない
 * - `accepted`: 対応すると決めた
 * - `dismissed`: 見送ると決めた
 *
 * 人が選ぶ(`SetAuditProposalTreatment`)。案を足すときは `open` である。値の並びは、保存した値の読み戻しの確かめにも使う。
 */
export const AUDIT_PROPOSAL_TREATMENTS = [
  "open",
  "accepted",
  "dismissed",
] as const;

/** 改善案の扱い。 */
export type AuditProposalTreatment = (typeof AUDIT_PROPOSAL_TREATMENTS)[number];

/**
 * 保存した値が、改善案の扱いかを答える。読み戻すときの確かめに使う。
 *
 * @param value 確かめる値。
 */
export function isAuditProposalTreatment(
  value: string,
): value is AuditProposalTreatment {
  return isOneOf(AUDIT_PROPOSAL_TREATMENTS, value);
}

/** 監査の頼みの文に載せる、いまある改善案の数の上限。 */
export const AUDIT_PROPOSALS_PROMPT_MAX = 15;

/** 監査の頼みの文に載せる、直した後に再発していない改善案の数の上限。上の枠とは別に数える。 */
export const AUDIT_FIXED_PROPOSALS_PROMPT_MAX = 15;

/** 案から作る作業項目の下書きに載せる、案を挙げた指摘の件数の上限。新しい監査から数える。 */
export const AUDIT_PROPOSAL_DRAFT_FINDINGS_MAX = 3;

/** 下書きに載せる、指摘の見出しの長さの上限(コードポイントの数)。超えたら先頭だけを残す。 */
export const AUDIT_PROPOSAL_DRAFT_FINDING_TITLE_MAX = 120;

/** 下書きに載せる、指摘の本文の長さの上限(コードポイントの数)。超えたら先頭だけを残す。 */
export const AUDIT_PROPOSAL_DRAFT_FINDING_BODY_MAX = 600;

/**
 * 下書きの説明の長さの上限(UTF-16 の単位の数)。
 *
 * 超えるときは、古い指摘から、まるごと省く。1件を、途中で切らない。
 * 見出しと本文の上限と、指摘の件数の上限で、先頭の1件は、いつもこの上限に収まる。
 */
export const AUDIT_PROPOSAL_DRAFT_MAX = 4000;

/** 改善案1つの、全期間の数え方。頼みの文に載せる案を選ぶのに使う。 */
export type KnownAuditProposal = {
  /** 表示用の通し番号。1 から。 */
  readonly number: number;
  /** 整えた、1行の題。 */
  readonly title: string;
  /** 案を作った指摘が答えた、防げた段。 */
  readonly stage: AuditPreventableStage;
  /** 案を挙げた指摘の観点のうち、いちばん多くの監査が答えたもの。同じ数なら、後に挙がったもの。観点の記録がなければ null。 */
  readonly aspect: ReviewAspect | null;
  readonly treatment: AuditProposalTreatment;
  /** この案を挙げた監査の数。同じ監査の中の2件は、1回と数える。 */
  readonly count: number;
  /** 最後に挙げられた時刻。まだ1回も数えていなければ null。 */
  readonly lastSeenAt: Date | null;
  /** 案を作った時刻。 */
  readonly createdAt: Date;
  /** 結んだ作業項目が完了して、その後に挙がっていないか(`isFixedProposal`)。 */
  readonly fixed: boolean;
};

// 新しさは、最後に挙げられた時刻で決める。1回もなければ、作った時刻を使う。
function recency(proposal: KnownAuditProposal): number {
  return (proposal.lastSeenAt ?? proposal.createdAt).getTime();
}

// 対応すると決めた案は、1。ほかは 0。
function accepted(proposal: KnownAuditProposal): number {
  return proposal.treatment === "accepted" ? 1 : 0;
}

/**
 * 案を並べる比較。扱いが `accepted` の案が先、次に回数の多い順、同じなら新しい順、同じなら番号の小さい順。
 *
 * 対応すると決めた案は、回数が少なくても、監査のエージェントに見えるようにするため。
 *
 * @param a 比べる案。
 * @param b 比べる案。
 */
export function compareProposals(
  a: KnownAuditProposal,
  b: KnownAuditProposal,
): number {
  return (
    accepted(b) - accepted(a) ||
    b.count - a.count ||
    recency(b) - recency(a) ||
    a.number - b.number
  );
}

/**
 * 頼みの文に載せる案を選ぶ。
 *
 * 扱いが `open` か `accepted` の案だけを、`compareProposals` の順に、`AUDIT_PROPOSALS_PROMPT_MAX` 件まで返す。
 * 見送った案(`dismissed`)は載せない。見送った案を、監査が選び直さないため。
 * 直した後に再発していない案(`fixed`)は、この枠に入れず、別に返す。直した案が、まだ直していない案を押し出さないため。
 * 再び挙がれば、`fixed` でなくなるので、枠に戻る。
 *
 * @param proposals 全期間の案。
 * @returns 載せる案と、上限のために省いた案の数。`fixed` は、直した案のうち新しい順の `AUDIT_FIXED_PROPOSALS_PROMPT_MAX` 件で、`fixedOmitted` は、そこから省いた数。
 */
export function selectProposalsForPrompt(
  proposals: readonly KnownAuditProposal[],
): {
  readonly shown: readonly KnownAuditProposal[];
  readonly omitted: number;
  readonly fixed: readonly KnownAuditProposal[];
  readonly fixedOmitted: number;
} {
  const kept = proposals.filter(({ treatment }) => treatment !== "dismissed");
  const live = kept.filter(({ fixed }) => !fixed).sort(compareProposals);
  const fixed = kept
    .filter((proposal) => proposal.fixed)
    .sort((a, b) => recency(b) - recency(a) || a.number - b.number);
  return {
    shown: live.slice(0, AUDIT_PROPOSALS_PROMPT_MAX),
    omitted: Math.max(0, live.length - AUDIT_PROPOSALS_PROMPT_MAX),
    fixed: fixed.slice(0, AUDIT_FIXED_PROPOSALS_PROMPT_MAX),
    fixedOmitted: Math.max(0, fixed.length - AUDIT_FIXED_PROPOSALS_PROMPT_MAX),
  };
}

/** 期間の中の、指摘1件が改善案に当たった記録。報告の元の行。 */
export type AuditSightingRow = {
  readonly proposalNumber: number;
  readonly title: string;
  readonly stage: AuditPreventableStage;
  readonly treatment: AuditProposalTreatment;
  /** 指摘を挙げた監査の項目の ID。 */
  readonly workItemId: string;
  /** 指摘を挙げた監査の項目の番号。 */
  readonly workItemNumber: number;
  /** 見直した PR(`owner/name#N`)。PR を作った実行が、完全に消えていれば null。 */
  readonly pullRequest: string | null;
  readonly severity: AuditSeverity;
  readonly fixTarget: AuditFixTarget;
  /** 報告が確定した時刻。 */
  readonly at: Date;
};

/** 改善案に結んだ作業項目。 */
type AuditProposalLinkedItem = {
  readonly id: string;
  readonly number: number;
  readonly status: WorkItemStatus;
  /** 完了か中止になった時刻。終わっていなければ null。 */
  readonly finishedAt: Date | null;
};

/**
 * 改善案に結んだ、生きている作業項目。案ごとに1つで、いちばん新しく結んだもの。
 *
 * 生きているとは、削除の印がなく、中止でもないこと。完了は生きている。
 * `lastSeenAt` は、案を最後に挙げた時刻で、期間では絞らない。再発かどうかは、期間によらず決めるため。
 */
export type AuditProposalLink = {
  readonly proposalNumber: number;
  readonly workItem: AuditProposalLinkedItem;
  /** すべての期間で、案を最後に挙げた時刻。1回も挙がっていなければ null。 */
  readonly lastSeenAt: Date | null;
};

/** 期間の中の、監査の数。 */
export type AuditCounts = {
  /** 期間に足した監査の数。結論が出ていないものも含む。 */
  readonly total: number;
  /** 「問題なし」で完了にした監査の数。 */
  readonly clean: number;
  /** 「指摘あり」で確認待ちに回した監査の数。 */
  readonly found: number;
  /** 期間の監査の報告で、改善案を読めなかった指摘の数。 */
  readonly unreadable: number;
};

/** 案の根拠。案を挙げた監査1つにつき1行。 */
type AuditProposalEvidence = {
  /** 監査の項目の ID。画面が詳細へ移るのに使う。 */
  readonly workItemId: string;
  readonly workItemNumber: number;
  readonly pullRequest: string | null;
  /** この監査が、この案に当てた指摘のうち、いちばん重い重さ。 */
  readonly severity: AuditSeverity;
  /** 同じ指摘の、直す所。 */
  readonly fixTarget: AuditFixTarget;
  readonly at: Date;
};

/** 期間の中の、改善案1つ。 */
type AuditProposalEntry = {
  readonly number: number;
  readonly title: string;
  readonly stage: AuditPreventableStage;
  readonly treatment: AuditProposalTreatment;
  /** 期間の中で、この案を挙げた監査の数。 */
  readonly count: number;
  /** 期間の中の指摘のうち、いちばん重い重さ。 */
  readonly severity: AuditSeverity;
  readonly firstAt: Date;
  readonly lastAt: Date;
  /** 根拠。新しい順。 */
  readonly evidence: readonly AuditProposalEvidence[];
  /** 結んだ、生きている作業項目のうち、いちばん新しいもの。なければ null。 */
  readonly workItem: AuditProposalLinkedItem | null;
  /** 結んだ項目が完了した後に、案が再び挙がったか。`hasRecurred` が決める。 */
  readonly recurred: boolean;
};

/** 期間の、監査の数と、改善案の一覧。 */
export type AuditProposalReport = {
  readonly audits: AuditCounts;
  /** 回数の多い順、同じなら最後が新しい順、同じなら番号の小さい順。 */
  readonly proposals: readonly AuditProposalEntry[];
};

// 重さの高さ。小さいほど重い。
function weight(severity: AuditSeverity): number {
  return AUDIT_SEVERITIES.indexOf(severity);
}

// 同じ監査の、同じ案への指摘を1つにする。重いほうを残し、同じ重さなら先に来たものを残す。
function heavier(a: AuditSightingRow, b: AuditSightingRow): AuditSightingRow {
  return weight(b.severity) < weight(a.severity) ? b : a;
}

/**
 * 案に結んだ項目が完了した後に、案が再び挙がったかを答える。
 *
 * 結んだ項目が完了で、案を最後に挙げた時刻が、その項目の完了より後なら、再発である。
 * 進行中の項目と、中止の項目(結びは生きていない)は、日付によらず再発にしない。
 * 案を挙げた時刻は、古い監査の結論を出し直すと、書き直される(`recordAuditSightings`)。
 * 出し直した古い監査も、新しい挙がりに見える。この制約は直さない。
 *
 * 案を挙げた時刻は、一覧の期間で絞らない。期間を絞った一覧でも、画面と同じ答えにするため。
 *
 * @param workItem 案に結んだ、生きている作業項目。なければ null。
 * @param lastSeenAt すべての期間で、案を最後に挙げた時刻。なければ null。
 */
export function hasRecurred(
  workItem: AuditProposalLinkedItem | null,
  lastSeenAt: Date | null,
): boolean {
  if (workItem === null || workItem.status !== "done") return false;
  if (workItem.finishedAt === null || lastSeenAt === null) return false;
  return lastSeenAt > workItem.finishedAt;
}

/**
 * 案を直した後、再び挙がっていないかを答える。
 *
 * 直したとは、案に結んだ、生きている作業項目が完了したことである。結ばずに直した案は、分からないので、直していないとみなす。
 *
 * @param link 案の結び。なければ undefined。
 */
export function isFixedProposal(link: AuditProposalLink | undefined): boolean {
  return (
    link?.workItem.status === "done" &&
    !hasRecurred(link.workItem, link.lastSeenAt)
  );
}

// 1つの案の記録から、一覧の1行を作る。記録は、1件以上ある。
function toEntry(
  rows: readonly [AuditSightingRow, ...AuditSightingRow[]],
  link: AuditProposalLink | undefined,
): AuditProposalEntry {
  const workItem = link?.workItem ?? null;
  const [first] = rows;
  const perAudit = new Map<string, AuditSightingRow>();
  for (const row of rows) {
    const same = perAudit.get(row.workItemId);
    perAudit.set(row.workItemId, same === undefined ? row : heavier(same, row));
  }
  const evidence = [...perAudit.values()]
    .map((row): AuditProposalEvidence => ({
      workItemId: row.workItemId,
      workItemNumber: row.workItemNumber,
      pullRequest: row.pullRequest,
      severity: row.severity,
      fixTarget: row.fixTarget,
      at: row.at,
    }))
    .sort(
      (a, b) =>
        b.at.getTime() - a.at.getTime() || b.workItemNumber - a.workItemNumber,
    );
  // `Date` を作らず、記録の時刻から、いちばん古いものと新しいものを選ぶ。
  const firstAt = rows.reduce(
    (earliest, row) => (row.at < earliest ? row.at : earliest),
    first.at,
  );
  const lastAt = rows.reduce(
    (latest, row) => (row.at > latest ? row.at : latest),
    first.at,
  );
  return {
    number: first.proposalNumber,
    title: first.title,
    stage: first.stage,
    treatment: first.treatment,
    count: perAudit.size,
    severity: rows.reduce(heavier).severity,
    firstAt,
    lastAt,
    evidence,
    workItem,
    recurred: hasRecurred(workItem, link?.lastSeenAt ?? null),
  };
}

/**
 * 期間の中の指摘の記録から、改善案の一覧を作る。
 *
 * 回数は、その案を挙げた監査の数である。同じ監査の中で、同じ案に当たった指摘が2件あっても、1回と数える。
 * 指摘を挙げられていない案は、期間の中に記録がないので、一覧に出ない。
 *
 * 結んだ作業項目(`links`)は、案の番号で引いて、案に添える。期間では絞らない。
 * 再発(`recurred`)も、結びが持つ、すべての期間で最後に挙げた時刻から決める。`lastAt` は、期間の中の時刻なので、使わない。
 *
 * @param input `audits` は期間の監査の数。`rows` は期間の中の指摘の記録。`links` は、案に結んだ、生きている作業項目。
 */
export function summarizeAuditProposals(input: {
  readonly audits: AuditCounts;
  readonly rows: readonly AuditSightingRow[];
  readonly links: readonly AuditProposalLink[];
}): AuditProposalReport {
  const grouped = new Map<number, [AuditSightingRow, ...AuditSightingRow[]]>();
  for (const row of input.rows) {
    const same = grouped.get(row.proposalNumber);
    if (same === undefined) grouped.set(row.proposalNumber, [row]);
    else same.push(row);
  }
  return {
    audits: input.audits,
    proposals: [...grouped.values()]
      .map((rows) =>
        toEntry(
          rows,
          input.links.find(
            (link) => link.proposalNumber === rows[0].proposalNumber,
          ),
        ),
      )
      .sort(
        (a, b) =>
          b.count - a.count ||
          b.lastAt.getTime() - a.lastAt.getTime() ||
          a.number - b.number,
      ),
  };
}

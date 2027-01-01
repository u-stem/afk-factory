import {
  AUDIT_SEVERITIES,
  type AuditFixTarget,
  type AuditPreventableStage,
  type AuditSeverity,
} from "@/server/domain/audit-attribution";
import {
  type AuditedWork,
  type AuditProposalHistory,
  type AuditProposalLinkedItem,
  type AuditProposalStanding,
  countAudits,
  isAfterFix,
  standingOf,
} from "@/server/domain/audit-proposal-standing";
import type { ReviewAspect } from "@/server/domain/review-aspect";

/**
 * 監査の報告を書かせる頼みに載せる、いまある提案の数の上限。
 *
 * 載らない提案は、同じ問題がまた起きても番号を選べず、別の題の新しい提案になる。全件が載る大きさにし、増え続けたときの歯止めにだけ使う。
 * 1件は40字ほどなので、上限でも、報告の頼みは1万字ほどである。
 */
export const AUDIT_PROPOSALS_PROMPT_MAX = 200;

/** 案から足すタスクの説明に載せる、案を挙げた指摘の件数の上限。新しい監査から数える。 */
export const AUDIT_PROPOSAL_DRAFT_FINDINGS_MAX = 3;

/** 説明に載せる、指摘の見出しの長さの上限(コードポイントの数)。超えたら先頭だけを残す。 */
export const AUDIT_PROPOSAL_DRAFT_FINDING_TITLE_MAX = 120;

/** 説明に載せる、指摘の本文の長さの上限(コードポイントの数)。超えたら先頭だけを残す。 */
export const AUDIT_PROPOSAL_DRAFT_FINDING_BODY_MAX = 600;

/**
 * 案から足すタスクの説明の長さの上限(UTF-16 の単位の数)。
 *
 * 超えるときは、古い指摘から、まるごと省く。1件を、途中で切らない。
 * 見出しと本文の上限と、指摘の件数の上限で、先頭の1件は、いつもこの上限に収まる。
 */
export const AUDIT_PROPOSAL_DRAFT_MAX = 4000;

/** 提案1つの、全期間の数え方。頼みの文に載せる案を選ぶのに使う。 */
export type KnownAuditProposal = {
  /** 表示用の通し番号。1 から。 */
  readonly number: number;
  /** 整えた、1行の題。 */
  readonly title: string;
  /** 案を作った指摘が答えた、防げた段。 */
  readonly stage: AuditPreventableStage;
  /** 案を挙げた指摘の観点のうち、いちばん多くの監査が答えたもの。同じ数なら、後に挙がったもの。観点の記録がなければ null。 */
  readonly aspect: ReviewAspect | null;
  /** この案を挙げた監査の数。同じ監査の中の2件は、1回と数える。 */
  readonly count: number;
  /** 最後に挙げられた時刻。まだ1回も数えていなければ null。 */
  readonly lastSeenAt: Date | null;
  /** 案を作った時刻。 */
  readonly createdAt: Date;
};

// 新しさは、最後に挙げられた時刻で決める。1回もなければ、作った時刻を使う。
function recency(proposal: KnownAuditProposal): number {
  return (proposal.lastSeenAt ?? proposal.createdAt).getTime();
}

/**
 * 頼みの文に載せる案を選ぶ。回数の多い順、同じなら新しい順、同じなら番号の小さい順に、`AUDIT_PROPOSALS_PROMPT_MAX` 件まで返す。
 *
 * 扱いによらず選ぶ。見送った案と、直した案も、また起きたら同じ番号で数えるためである。
 *
 * @param proposals 全期間の案。
 * @returns 載せる案と、上限のために省いた案の数。
 */
export function selectProposalsForPrompt(
  proposals: readonly KnownAuditProposal[],
): {
  readonly shown: readonly KnownAuditProposal[];
  readonly omitted: number;
} {
  const sorted = proposals.toSorted(
    (a, b) =>
      b.count - a.count || recency(b) - recency(a) || a.number - b.number,
  );
  return {
    shown: sorted.slice(0, AUDIT_PROPOSALS_PROMPT_MAX),
    omitted: Math.max(0, sorted.length - AUDIT_PROPOSALS_PROMPT_MAX),
  };
}

/** 期間の中の、指摘1件が提案に当たった記録。報告の元の行。 */
export type AuditSightingRow = {
  readonly proposalNumber: number;
  /** 指摘を挙げた監査のタスクの ID。 */
  readonly workItemId: string;
  /** 指摘を挙げた監査のタスクの番号。 */
  readonly workItemNumber: number;
  /** 見直した PR(`owner/name#N`)。PR を作った実行が、完全に消えていれば null。 */
  readonly pullRequest: string | null;
  readonly severity: AuditSeverity;
  readonly fixTarget: AuditFixTarget;
  /** 報告が確定した時刻。 */
  readonly at: Date;
};

/** 案を挙げた指摘1件の、所在。指摘の文は持たない。 */
export type AuditSightingPlace = AuditedWork & {
  readonly workItemNumber: number;
  /** 見直した PR(`owner/name#N`)。PR を作った実行が、完全に消えていれば null。 */
  readonly pullRequest: string | null;
  /** 報告の指摘の、並びの中の位置。0 から。 */
  readonly findingIndex: number;
  /** 報告が確定した時刻。 */
  readonly at: Date;
};

/** 案1つの、期間で絞らない事実。案の状態と、案の詳細と、案から足すタスクの文の元である。 */
export type AuditProposalSource = Omit<AuditProposalHistory, "sightings"> & {
  readonly number: number;
  readonly title: string;
  readonly stage: AuditPreventableStage;
  readonly sightings: readonly AuditSightingPlace[];
};

/** 案から前に足して、完了したタスク。 */
export type AuditProposalFix = {
  readonly workItemNumber: number;
  /** 直した PR(`owner/name#N`)。PR を出さずに完了したか、記録が消えていれば null。 */
  readonly pullRequest: string | null;
};

/** 報告から読んだ、指摘の見出しと本文。 */
export type AuditFindingText = {
  readonly title: string;
  readonly body: string;
};

/** 期間の中の、監査の数。 */
export type AuditCounts = {
  /** 期間に足した監査の数。結論が出ていないものも含む。 */
  readonly total: number;
  /** 「問題なし」で完了にした監査の数。 */
  readonly clean: number;
  /** 「指摘あり」で確認待ちに回した監査の数。 */
  readonly found: number;
  /** 期間の監査の報告で、提案を読めなかった指摘の数。 */
  readonly unreadable: number;
};

/** 案の根拠。案を挙げた監査1つにつき1行。 */
type AuditProposalEvidence = {
  /** 監査のタスクの ID。画面が詳細へ移るのに使う。 */
  readonly workItemId: string;
  readonly workItemNumber: number;
  readonly pullRequest: string | null;
  /** この監査が、この案に当てた指摘のうち、いちばん重い重さ。 */
  readonly severity: AuditSeverity;
  /** 同じ指摘の、直す所。 */
  readonly fixTarget: AuditFixTarget;
  readonly at: Date;
};

/** 期間の中の、提案1つ。 */
type AuditProposalEntry = {
  readonly number: number;
  readonly title: string;
  readonly stage: AuditPreventableStage;
  /** 期間の中で、この案を挙げた監査の数。 */
  readonly count: number;
  /** 期間の中の指摘のうち、いちばん重い重さ。 */
  readonly severity: AuditSeverity;
  readonly firstAt: Date;
  readonly lastAt: Date;
  /** 根拠。新しい順。 */
  readonly evidence: readonly AuditProposalEvidence[];
  /** いちばん新しく結んだタスク。なければ null。 */
  readonly workItem: AuditProposalLinkedItem | null;
} & Pick<AuditProposalStanding, "state" | "recurrences">;

/** 期間の、監査の数と、提案の一覧。 */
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

// 1つの案の記録から、一覧の1行を作る。記録は、1件以上ある。
function toEntry(
  rows: readonly [AuditSightingRow, ...AuditSightingRow[]],
  source: AuditProposalSource,
): AuditProposalEntry {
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
  const { state, recurrences } = standingOf(source);
  return {
    number: source.number,
    title: source.title,
    stage: source.stage,
    state,
    count: perAudit.size,
    severity: rows.reduce(heavier).severity,
    firstAt,
    lastAt,
    evidence,
    workItem: source.workItem,
    recurrences,
  };
}

/** 提案を挙げた指摘1件。 */
type AuditProposalFinding = Omit<
  AuditSightingPlace,
  "findingIndex" | "startedAt"
> & {
  /** 人が読む文。報告から読めなければ null。 */
  readonly text: AuditFindingText | null;
  /** 案から足したタスクが完了した後に始めた作業で、見つかったか(`isAfterFix`)。 */
  readonly afterFix: boolean;
};

/** 提案1つの詳細。 */
export type AuditProposalDetail = Pick<
  AuditProposalEntry,
  | "number"
  | "title"
  | "stage"
  | "state"
  | "count"
  | "severity"
  | "workItem"
  | "recurrences"
> & {
  /** 案を挙げた指摘すべて。直した後に始めた作業のものを先に、それぞれの中は、新しい監査から並べ、同じ監査では、重い順にする。 */
  readonly findings: readonly AuditProposalFinding[];
};

/**
 * 案を挙げた指摘を、読む順に並べる。新しい監査が先で、同じ監査では、重いもの、報告で先のものが先である。
 *
 * @param sightings 案を挙げた指摘すべて。
 */
export function inReadingOrder(
  sightings: readonly AuditSightingPlace[],
): readonly AuditSightingPlace[] {
  return sightings.toSorted(
    (a, b) =>
      b.at.getTime() - a.at.getTime() ||
      b.workItemNumber - a.workItemNumber ||
      weight(a.severity) - weight(b.severity) ||
      a.findingIndex - b.findingIndex,
  );
}

/**
 * 提案1つの詳細を作る。
 *
 * 回数は、一覧と同じく、案を挙げた監査の数である。指摘は、同じ監査の2件も、別々に並べる。
 *
 * @param input `source` は案。`findings` は、案を挙げた指摘と、その文(読めなければ undefined)。読む順(`inReadingOrder`)で渡す。
 * @returns 詳細。指摘が1件も残っていなければ undefined。一覧にも出ない案である。
 */
export function auditProposalDetail(input: {
  readonly source: AuditProposalSource;
  readonly findings: readonly {
    readonly place: AuditSightingPlace;
    readonly text: AuditFindingText | undefined;
  }[];
}): AuditProposalDetail | undefined {
  const { source, findings } = input;
  const [first, ...rest] = findings.map(({ place }) => place);
  if (first === undefined) return undefined;
  const { state, recurrences } = standingOf(source);
  return {
    number: source.number,
    title: source.title,
    stage: source.stage,
    state,
    count: countAudits(findings.map(({ place }) => place)),
    severity: rest.reduce(
      (heaviest, { severity }) =>
        weight(severity) < weight(heaviest) ? severity : heaviest,
      first.severity,
    ),
    workItem: source.workItem,
    recurrences,
    findings: findings
      .map(({ place, text }) => ({
        workItemId: place.workItemId,
        workItemNumber: place.workItemNumber,
        pullRequest: place.pullRequest,
        severity: place.severity,
        at: place.at,
        text: text ?? null,
        afterFix: isAfterFix(source.workItem, place),
      }))
      .toSorted((a, b) => Number(b.afterFix) - Number(a.afterFix)),
  };
}

/**
 * 期間の中の指摘の記録から、提案の一覧を作る。
 *
 * 回数は、その案を挙げた監査の数である。同じ監査の中で、同じ案に当たった指摘が2件あっても、1回と数える。
 * 指摘を挙げられていない案は、期間の中に記録がないので、一覧に出ない。
 *
 * 案の状態と、結んだタスクと、完了の後に挙がった回数は、期間で絞らない事実(`sources`)から決める。
 *
 * @param input `audits` は期間の監査の数。`rows` は期間の中の指摘の記録。`sources` は、いまある案のすべて。
 */
export function summarizeAuditProposals(input: {
  readonly audits: AuditCounts;
  readonly rows: readonly AuditSightingRow[];
  readonly sources: readonly AuditProposalSource[];
}): AuditProposalReport {
  const grouped = new Map<number, [AuditSightingRow, ...AuditSightingRow[]]>();
  for (const row of input.rows) {
    const same = grouped.get(row.proposalNumber);
    if (same === undefined) grouped.set(row.proposalNumber, [row]);
    else same.push(row);
  }
  return {
    audits: input.audits,
    proposals: input.sources
      .flatMap((source) => {
        const rows = grouped.get(source.number);
        return rows === undefined ? [] : [toEntry(rows, source)];
      })
      .sort(
        (a, b) =>
          b.count - a.count ||
          b.lastAt.getTime() - a.lastAt.getTime() ||
          a.number - b.number,
      ),
  };
}

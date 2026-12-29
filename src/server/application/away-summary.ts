import type {
  ListedWorkItem,
  ListWorkItems,
} from "@/server/application/list-work-items";
import type {
  AwayHistory,
  AwayItem,
} from "@/server/application/ports/away-history";
import type {
  AwayEnd,
  AwayPeriod,
  EndedAwayPeriod,
} from "@/server/application/ports/away-period-repository";
import type { PrClaimCheckRepository } from "@/server/application/ports/pr-claim-check-repository";
import type { ProductRepository } from "@/server/application/ports/product-repository";
import type {
  Run,
  RunRepository,
} from "@/server/application/ports/run-repository";
import type { ServerVersion } from "@/server/application/ports/server-version";
import type { WorkItemSplitRepository } from "@/server/application/ports/work-item-split-repository";
import {
  type AwayStatusChange,
  type AwayTurn,
  limitedMsOf,
  progressOf,
  turnsDuringAway,
  workMsOf,
} from "@/server/domain/away";
import type { ChangeSummary } from "@/server/domain/change-summary";
import {
  HUMAN_TURN_KINDS,
  type HumanTurnKind,
} from "@/server/domain/human-turn";
import type { PostMergeProblem } from "@/server/domain/post-merge";
import { hasContradiction } from "@/server/domain/pr-claim-check";
import { RISK_TIERS, type RiskAssessment } from "@/server/domain/risk-tier";
import type { FailureKind, PauseReason } from "@/server/domain/run";
import {
  countScheduledChecks,
  type ScheduledCheckCount,
} from "@/server/domain/scheduled-check-round";
import type { WorkItemKind, WorkItemStatus } from "@/server/domain/work-item";

/** 要約の1行になるタスク。 */
export type AwayItemRow = {
  readonly workItemId: string;
  readonly number: number;
  readonly title: string;
  readonly kind: WorkItemKind;
  /** 今の状態。 */
  readonly status: WorkItemStatus;
  /** 効いているプロダクトの名前。未定なら null。 */
  readonly productName: string | null;
  readonly pullRequest: {
    readonly number: number;
    readonly url: string;
  } | null;
  /** PR の変更の大きさ。記録がなければ null。 */
  readonly changeSummary: ChangeSummary | null;
  /** PR の危険度。記録がなければ null。 */
  readonly risk: RiskAssessment | null;
  /** PR の本文に、記録と合わない主張があるか。 */
  readonly contradicted: boolean;
  /** 失敗のタスクの、最後の実行の失敗の種類。 */
  readonly failureKind: FailureKind | null;
  /** 一時停止のタスクの、最後の実行の理由。 */
  readonly pauseReason: PauseReason | null;
  /** マージの後の CI を待つタスクの、人に知らせる問題。問題がなければ null。 */
  readonly postMergeProblem: PostMergeProblem | null;
  /** 設計でサブタスクに分けた親か。画面が、行の行き先を決めるのに使う。 */
  readonly splitParent: boolean;
  /** 人の番になった時刻、または終わった時刻。記録から分からなければ null。 */
  readonly at: Date | null;
};

/** 要約の「お知らせ」。記録から確実に分かるものだけを持つ。 */
export type AwayNotice =
  | {
      readonly kind: "limit";
      /** 利用の上限で、実行が止まっていた時間。 */
      readonly limitedMs: number;
    }
  | {
      readonly kind: "update";
      /** 離席を始めた版と、終えた版のタグ。 */
      readonly from: string;
      readonly to: string;
    }
  | {
      readonly kind: "defect";
      /** 離席の間に監査が見つけて、扱いが決まっていない不具合の数。 */
      readonly count: number;
    }
  | {
      readonly kind: "proposal";
      /** 離席の間にできて、扱いが決まっていない提案の数。 */
      readonly count: number;
    }
  | {
      readonly kind: "scheduled_checks";
      /** 離席の間に流れた点検の、結果ごとの件数。1つ以上ある。 */
      readonly counts: readonly ScheduledCheckCount[];
    };

/** 終えた離席の要約。 */
export type AwaySummary = {
  readonly id: string;
  readonly startedAt: Date;
  readonly endedAt: Date;
  /** あなたの番。確認しやすい順。 */
  readonly turns: readonly AwayItemRow[];
  /** 進んだこと。新しい順。 */
  readonly progress: readonly AwayItemRow[];
  readonly notices: readonly AwayNotice[];
  /** ファクトリーの作業の時間と費用。どちらも 0 なら null。 */
  readonly work: {
    readonly workMs: number;
    readonly costUsd: number;
  } | null;
  /** 離席の間の、タスクの状態の移り変わりの数。 */
  readonly transitions: number;
};

/** 続いている離席の、今の様子。幕が出す。 */
export type AwayView = {
  readonly id: string;
  readonly startedAt: Date;
  /** 終えるとき、離席が入れた自動進行を切に戻すか。人が操作したか、もともと入っていたときは偽。 */
  readonly turnsOffAutoRun: boolean;
  /** 離れてから今までの件数。終えたときの要約と、同じ計算である。 */
  readonly counts: {
    readonly turns: number;
    readonly progress: number;
  };
};

/** 離席の要約を読む操作。 */
export type AwayReader = {
  /** 今、人の番のタスクの ID。離席を始めるときに記録する。 */
  humanTurnIds(): readonly string[];
  /** 続いている離席の、今の様子を返す。 */
  view(period: AwayPeriod): AwayView;
  /** 終えようとしている離席の、終わりの記録を作る。書くのは呼び出し側である。 */
  closing(period: AwayPeriod, at: Date): AwayEnd;
  /** 終えた離席の要約を返す。 */
  summary(period: EndedAwayPeriod): AwaySummary;
};

// 人の番のタスクと、番の種類。
type TurnEntry = {
  readonly workItemId: string;
  readonly status: WorkItemStatus;
  readonly item: ListedWorkItem;
  readonly kind: HumanTurnKind;
};

// 並びに使う、危険度の高い順の位置。危険度で並べるのは、PR だけである。
function riskRankOf(kind: HumanTurnKind, risk: RiskAssessment | null): number {
  return kind === "pull_request" ? riskRank(risk) : 0;
}

// 危険度の高い順の位置。記録のないタスクは、最後に置く。PR 以外のタスクは、記録がないので、同じ位置に並ぶ。
function riskRank(risk: RiskAssessment | null): number {
  return risk === null
    ? RISK_TIERS.length
    : RISK_TIERS.length - 1 - RISK_TIERS.indexOf(risk.tier);
}

// 値の並びの、最初の null でない値。なければ null。
function firstOf<Value>(values: readonly (Value | null)[]): Value | null {
  return values.find((value): value is Value => value !== null) ?? null;
}

// 実行の一覧(新しい順)から、PR の行に添える材料を選ぶ。
function pullRequestFacts(
  runs: readonly Run[],
  claimChecks: Pick<PrClaimCheckRepository, "find">,
) {
  const checked = firstOf(runs.map((run) => claimChecks.find(run.id) ?? null));
  return {
    pullRequest: firstOf(
      runs.map((run) =>
        run.prNumber !== null && run.prUrl !== null
          ? { number: run.prNumber, url: run.prUrl }
          : null,
      ),
    ),
    changeSummary: firstOf(runs.map((run) => run.changeSummary)),
    risk: firstOf(runs.map((run) => run.risk)),
    contradicted: checked !== null && hasContradiction(checked),
  };
}

// 件数にも要約にも載せる「進んだこと」か。今も完了かマージ後の CI 待ちのタスクだけを載せる。
// 中止したタスク、削除したタスク(状態がない)、再レビューを頼んで完了から戻したタスクは、載せない。
function isProgressVisible(status: WorkItemStatus | undefined): boolean {
  return status === "done" || status === "merge_checking";
}

// マージ後の CI の問題を、読まないときの値。
const NO_PROBLEMS: ReadonlyMap<string, PostMergeProblem> = new Map();

// 終わりを決めるときに、読めなかった値の代わりに使う値。
const NOT_MEASURED: {
  readonly turns: readonly AwayTurn[];
  readonly workMs: number;
  readonly limitedMs: number;
} = { turns: [], workMs: 0, limitedMs: 0 };

/**
 * 離席の要約を読む操作を作る。
 *
 * 幕の件数と、終えたときの要約は、同じ計算で決める。
 * タスクは、離席の記録に ID だけを持つので、読むたびにまとめて引く。完全に消えたタスクは、要約から落とす。
 * 読みが失敗しても、離席を続けることと終えることは止めない。
 * 計算できない値は、空か 0 にして、例外を `onError` に渡す。幕の件数が読めなくても、離席は続いているものとして返す。
 * 開き直した要約は、タスクの今の状態と、今も残っている提案の数で出し直す。番の並びと時刻、作業の時間、費用、点検の件数は、終えたときに記録した値である。
 *
 * @param deps `listWorkItems` は、今のタスクと、人の番の材料。
 *   `splits` は、サブタスクに分けた親を見分けるのに使う。
 *   `history` は、状態の履歴とタスクと費用と設定の履歴と提案と点検の結果の読み出し。`version` は、動いているサーバーの版。
 *   `onError` は、読みの失敗の記録の出し先。
 * @returns 人の番のタスクの ID、幕の様子、終わりの記録、要約を返す操作。
 */
export function createAwayReader(deps: {
  readonly listWorkItems: ListWorkItems;
  readonly products: Pick<ProductRepository, "list">;
  readonly runs: Pick<RunRepository, "listByWorkItem">;
  readonly claimChecks: Pick<PrClaimCheckRepository, "find">;
  readonly splits: Pick<WorkItemSplitRepository, "findByParent">;
  readonly history: AwayHistory;
  readonly version: ServerVersion;
  readonly onError: (error: unknown) => void;
}): AwayReader {
  // 計算が投げたら、記録して、代わりの値を返す。
  function attempt<Value>(compute: () => Value, fallback: Value): Value {
    try {
      return compute();
    } catch (error) {
      deps.onError(error);
      return fallback;
    }
  }

  // 今のタスクのうち、人の番のもの。番かは、一覧が決めている(`ListedWorkItem.turn`)。
  function currentTurns(items: readonly ListedWorkItem[]): TurnEntry[] {
    return items.flatMap((item) =>
      item.turn == null
        ? []
        : [
            {
              workItemId: item.id,
              status: item.status,
              item,
              kind: item.turn,
            },
          ],
    );
  }

  // 離席の間の移り変わりと、その間に番になったタスク。
  function duringAway(
    period: AwayPeriod,
    lastChangeId: number,
    items: readonly ListedWorkItem[],
  ) {
    const changes = deps.history.statusChanges(
      period.firstChangeId,
      lastChangeId,
    );
    return {
      changes,
      turns: turnsDuringAway({
        current: currentTurns(items),
        turnsAtStart: new Set(period.turnsAtStart),
        changes,
      }),
    };
  }

  // 「進んだこと」の元。番のタスクを除く。今は進み終わっていないタスクと削除済みのタスクを除くのは、呼び出し側が、タスクを引いてからである。
  function progressCandidates(
    changes: readonly AwayStatusChange[],
    turnIds: ReadonlySet<string>,
  ) {
    return progressOf(changes).filter(
      (progress) => !turnIds.has(progress.workItemId),
    );
  }

  function rowOf(
    item: AwayItem,
    at: Date | null,
    productNames: ReadonlyMap<string, string>,
    problems: ReadonlyMap<string, PostMergeProblem>,
  ): AwayItemRow {
    const runs = deps.runs.listByWorkItem(item.id);
    const latest = runs[0];
    return {
      workItemId: item.id,
      number: item.number,
      title: item.title,
      kind: item.kind,
      status: item.status,
      // 消したプロダクトは、一覧にないので、名前を持たない。
      productName:
        item.productId === null
          ? null
          : (productNames.get(item.productId) ?? null),
      ...pullRequestFacts(runs, deps.claimChecks),
      failureKind:
        item.status === "failed" ? (latest?.failureKind ?? null) : null,
      pauseReason:
        item.status === "paused" ? (latest?.pauseReason ?? null) : null,
      postMergeProblem: problems.get(item.id) ?? null,
      splitParent: deps.splits.findByParent(item.id) !== undefined,
      at,
    };
  }

  // 1行の読みが失敗したら、その行だけを落とす。
  function rowsOf(
    item: AwayItem,
    at: Date | null,
    productNames: ReadonlyMap<string, string>,
    problems: ReadonlyMap<string, PostMergeProblem>,
  ): AwayItemRow[] {
    return attempt(() => [rowOf(item, at, productNames, problems)], []);
  }

  function productNames(): ReadonlyMap<string, string> {
    return new Map(
      deps.products
        .list()
        .map((product) => [product.id, product.name] as const),
    );
  }

  // 一覧のタスクを、行の材料にする。
  function awayItemOf(item: ListedWorkItem): AwayItem {
    return {
      id: item.id,
      number: item.number,
      title: item.title,
      kind: item.kind,
      status: item.status,
      productId: item.effectiveProductId,
    };
  }

  // 人の番のタスクを、要約の並びにする。種類の順、PR は危険度の高い順、同じなら新しい順、それも同じなら番号の順。
  function sortedTurns(
    turns: readonly (TurnEntry & { readonly at: Date | null })[],
  ) {
    const names = attempt(productNames, new Map<string, string>());
    return turns
      .flatMap((turn) =>
        rowsOf(awayItemOf(turn.item), turn.at, names, NO_PROBLEMS).map(
          (row) => ({
            turn,
            row,
          }),
        ),
      )
      .sort(
        (a, b) =>
          HUMAN_TURN_KINDS.indexOf(a.turn.kind) -
            HUMAN_TURN_KINDS.indexOf(b.turn.kind) ||
          riskRankOf(a.turn.kind, a.row.risk) -
            riskRankOf(b.turn.kind, b.row.risk) ||
          // 時刻が分からない行は、いちばん古い行として並べる。
          (b.turn.at?.getTime() ?? 0) - (a.turn.at?.getTime() ?? 0) ||
          a.row.number - b.row.number,
      )
      .map(({ turn }): AwayTurn => ({
        workItemId: turn.workItemId,
        at: turn.at,
      }));
  }

  // 幕の件数が読んだ、状態の履歴。履歴は足すだけなので、前に読んだ行は、読み直さずに使い、足された行だけを読む。
  // 履歴の行は、読み直しのたびに数千行になりうるので、読み直しの費用の大半を占めるため。
  // 離席ごとに1つだけ持つ。タスクを完全に消して、履歴の行が消えても、件数は消えたタスクを数えないので、前に読んだ行が残っていても、件数は変わらない。
  let seen: {
    readonly periodId: string;
    readonly lastChangeId: number;
    readonly changes: readonly AwayStatusChange[];
  } | null = null;

  // 幕の件数のために、履歴を読む。
  function changesForCounts(period: AwayPeriod, lastChangeId: number) {
    const before =
      seen !== null &&
      seen.periodId === period.id &&
      seen.lastChangeId <= lastChangeId
        ? seen
        : null;
    const changes = [
      ...(before?.changes ?? []),
      ...deps.history.statusChanges(
        before?.lastChangeId ?? period.firstChangeId,
        lastChangeId,
      ),
    ];
    seen = { periodId: period.id, lastChangeId, changes };
    return changes;
  }

  // 幕の件数。要約と同じ、番と進んだことの選び方で数える。
  function countsOf(period: AwayPeriod) {
    const lastChangeId = deps.history.maxStatusChangeId();
    const changes = changesForCounts(period, lastChangeId);
    const turns = turnsDuringAway({
      current: currentTurns(deps.listWorkItems().items),
      turnsAtStart: new Set(period.turnsAtStart),
      changes,
    });
    const turnIds = new Set(turns.map((turn) => turn.workItemId));
    const candidates = progressCandidates(changes, turnIds);
    // 題や PR は要らないので、状態だけを、1回の問い合わせで引く。
    const statuses = deps.history.liveStatuses(
      candidates.map((progress) => progress.workItemId),
    );
    return {
      turns: turns.length,
      progress: candidates.filter((progress) =>
        isProgressVisible(statuses.get(progress.workItemId)),
      ).length,
    };
  }

  // 離席の期間の費用(米ドル)。始めに終わっていなかった実行は、始めの費用を引く。
  function costOf(period: AwayPeriod): number {
    const costs = deps.history.runCosts(period.startedAt, [
      ...period.costsAtStart.keys(),
    ]);
    let costUsd = 0;
    for (const [id, cost] of costs) {
      costUsd += Math.max(0, cost - (period.costsAtStart.get(id) ?? 0));
    }
    return costUsd;
  }

  return {
    humanTurnIds: () =>
      attempt(
        () =>
          currentTurns(deps.listWorkItems().items).map(
            (turn) => turn.workItemId,
          ),
        [],
      ),

    view(period) {
      return {
        id: period.id,
        startedAt: period.startedAt,
        turnsOffAutoRun: attempt(
          () =>
            period.autoRunChangeId !== null &&
            deps.history.latestAutoRunChangeId() === period.autoRunChangeId,
          false,
        ),
        counts: attempt(() => countsOf(period), { turns: 0, progress: 0 }),
      };
    },

    closing(period, at) {
      // 時計が戻っても、終わりを始めより前にしない。時間と期間が負にならないようにする。
      const endedAt =
        at.getTime() < period.startedAt.getTime() ? period.startedAt : at;
      const startMs = period.startedAt.getTime();
      const endMs = endedAt.getTime();
      const lastChangeId = attempt(
        () => deps.history.maxStatusChangeId(),
        period.firstChangeId,
      );
      const measured = attempt(() => {
        const items = deps.listWorkItems().items;
        const { changes, turns } = duringAway(period, lastChangeId, items);
        const running = items
          .filter((item) => item.status === "running")
          .map((item) => item.id);
        return {
          turns: sortedTurns(turns),
          workMs: workMsOf(changes, new Set(running), startMs, endMs),
          limitedMs: limitedMsOf(
            changes,
            deps.history.autoRunOffAt(period.startedAt, endedAt),
            startMs,
            endMs,
          ),
        };
      }, NOT_MEASURED);
      return {
        endedAt,
        lastChangeId,
        endTag: deps.version.tag,
        endCommit: deps.version.commit,
        turns: measured.turns,
        workMs: measured.workMs,
        costUsd: attempt(() => costOf(period), 0),
        limitedMs: measured.limitedMs,
        scheduledChecks: attempt(
          () =>
            countScheduledChecks(
              deps.history.scheduledCheckOutcomes(period.startedAt, endedAt),
            ),
          [],
        ),
      };
    },

    summary(period) {
      const { end } = period;
      const changes = attempt(
        () =>
          deps.history.statusChanges(period.firstChangeId, end.lastChangeId),
        [],
      );
      const names = attempt(productNames, new Map<string, string>());
      const turnIds = new Set(end.turns.map((turn) => turn.workItemId));
      const candidates = progressCandidates(changes, turnIds);
      const items = attempt(
        () =>
          deps.history.liveItems([
            ...turnIds,
            ...candidates.map((progress) => progress.workItemId),
          ]),
        new Map<string, AwayItem>(),
      );
      // 終えた後に人が対応したタスクは、番から落とす。今の番を読めないときは、落とさずに、終えたときの番をすべて出す。
      // マージ後の CI の問題も、今のタスクから読む。読めないときは、問題を添えない。
      const current = attempt(
        () => {
          const listed = deps.listWorkItems().items;
          return {
            turns: new Set(currentTurns(listed).map((turn) => turn.workItemId)),
            problems: new Map(
              listed.flatMap((item) =>
                item.postMergeProblem === null
                  ? []
                  : [[item.id, item.postMergeProblem] as const],
              ),
            ),
          };
        },
        { turns: turnIds, problems: NO_PROBLEMS },
      );
      const stillTurns = current.turns;
      const turnRows = end.turns.flatMap((turn) => {
        const item = items.get(turn.workItemId);
        return item === undefined || !stillTurns.has(turn.workItemId)
          ? []
          : rowsOf(item, turn.at, names, current.problems);
      });
      const progress = candidates.flatMap((candidate) => {
        const item = items.get(candidate.workItemId);
        return item === undefined || !isProgressVisible(item.status)
          ? []
          : rowsOf(item, candidate.at, names, current.problems);
      });
      const defects = attempt(
        () => deps.history.openDefectCount(period.startedAt, end.endedAt),
        0,
      );
      const proposals = attempt(
        () => deps.history.openProposalCount(period.startedAt, end.endedAt),
        0,
      );
      const from = period.startTag;
      const to = end.endTag;
      return {
        id: period.id,
        startedAt: period.startedAt,
        endedAt: end.endedAt,
        turns: turnRows,
        progress,
        notices: [
          ...(end.limitedMs > 0
            ? [{ kind: "limit" as const, limitedMs: end.limitedMs }]
            : []),
          ...(from !== null && to !== null && from !== to
            ? [{ kind: "update" as const, from, to }]
            : []),
          ...(defects > 0 ? [{ kind: "defect" as const, count: defects }] : []),
          ...(proposals > 0
            ? [{ kind: "proposal" as const, count: proposals }]
            : []),
          ...(end.scheduledChecks.length > 0
            ? [
                {
                  kind: "scheduled_checks" as const,
                  counts: end.scheduledChecks,
                },
              ]
            : []),
        ],
        work:
          end.workMs === 0 && end.costUsd === 0
            ? null
            : { workMs: end.workMs, costUsd: end.costUsd },
        transitions: changes.length,
      };
    },
  };
}

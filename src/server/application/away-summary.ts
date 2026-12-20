import type {
  ListedWorkItem,
  ListWorkItems,
} from "@/server/application/list-work-items";
import type { AwayHistory } from "@/server/application/ports/away-history";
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
import type { WorkItemRepository } from "@/server/application/ports/work-item-repository";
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
  humanTurnOf,
} from "@/server/domain/human-turn";
import { hasContradiction } from "@/server/domain/pr-claim-check";
import { RISK_TIERS, type RiskAssessment } from "@/server/domain/risk-tier";
import type { FailureKind, PauseReason } from "@/server/domain/run";
import type {
  WorkItem,
  WorkItemKind,
  WorkItemStatus,
} from "@/server/domain/work-item";

/** 要約の1行になる作業項目。 */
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
  /** 失敗の項目の、最後の実行の失敗の種類。 */
  readonly failureKind: FailureKind | null;
  /** 一時停止の項目の、最後の実行の理由。 */
  readonly pauseReason: PauseReason | null;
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
      readonly kind: "proposal";
      /** 離席の間にできて、扱いが決まっていない改善案の数。 */
      readonly count: number;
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
  /** 離席の間の、状態の移り変わりの数。0 なら、何も起きていない。 */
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
  /** 今、人の番の項目の ID。離席を始めるときに記録する。 */
  humanTurnIds(): readonly string[];
  /** 続いている離席の、今の様子を返す。 */
  view(period: AwayPeriod): AwayView;
  /** 終えようとしている離席の、終わりの記録を作る。書くのは呼び出し側である。 */
  closing(period: AwayPeriod, at: Date): AwayEnd;
  /** 終えた離席の要約を返す。 */
  summary(period: EndedAwayPeriod): AwaySummary;
};

// 人の番の項目と、番の種類。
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

// 危険度の高い順の位置。記録のない項目は、最後に置く。PR 以外の項目は、記録がないので、同じ位置に並ぶ。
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

/**
 * 離席の要約を読む操作を作る。
 *
 * 幕の件数と、終えたときの要約は、同じ計算で決める。
 * 項目は、離席の記録に ID だけを持つので、読むたびに項目を引く。完全に消えた項目は、要約から落とす。
 *
 * @param deps `listWorkItems` は、今の項目と、人の番の材料。`workItems` は、終わった項目を引く。
 *   `history` は、状態の履歴と費用と設定の履歴と改善案の読み出し。`version` は、動いているサーバーの版。
 */
export function createAwayReader(deps: {
  readonly listWorkItems: ListWorkItems;
  readonly workItems: Pick<WorkItemRepository, "findById">;
  readonly products: Pick<ProductRepository, "list">;
  readonly runs: Pick<RunRepository, "listByWorkItem">;
  readonly claimChecks: Pick<PrClaimCheckRepository, "find">;
  readonly history: AwayHistory;
  readonly version: ServerVersion;
}): AwayReader {
  // 今の項目のうち、人の番のもの。
  function currentTurns(items: readonly ListedWorkItem[]): TurnEntry[] {
    return items.flatMap((item) => {
      const kind = humanTurnOf(item);
      return kind === null
        ? []
        : [{ workItemId: item.id, status: item.status, item, kind }];
    });
  }

  // 離席の間の移り変わりと、その間に番になった項目。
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

  // 要約の「進んだこと」の元。中止、削除済み、番の項目は除く。
  function progressRows(
    changes: readonly AwayStatusChange[],
    turnIds: ReadonlySet<string>,
  ) {
    return progressOf(changes).flatMap((progress) => {
      const item = deps.workItems.findById(progress.workItemId);
      if (
        item === undefined ||
        item.status === "canceled" ||
        turnIds.has(item.id)
      ) {
        return [];
      }
      return [{ item, at: progress.at }];
    });
  }

  function rowOf(
    item: Pick<
      WorkItem,
      "id" | "number" | "title" | "kind" | "status" | "effectiveProductId"
    >,
    at: Date | null,
    productNames: ReadonlyMap<string, string>,
  ): AwayItemRow {
    const runs = deps.runs.listByWorkItem(item.id);
    const latest = runs[0];
    return {
      workItemId: item.id,
      number: item.number,
      title: item.title,
      kind: item.kind,
      status: item.status,
      productName:
        item.effectiveProductId === null
          ? null
          : (productNames.get(item.effectiveProductId) ?? null),
      ...pullRequestFacts(runs, deps.claimChecks),
      failureKind:
        item.status === "failed" ? (latest?.failureKind ?? null) : null,
      pauseReason:
        item.status === "paused" ? (latest?.pauseReason ?? null) : null,
      at,
    };
  }

  function productNames(): ReadonlyMap<string, string> {
    return new Map(
      deps.products
        .list()
        .map((product) => [product.id, product.name] as const),
    );
  }

  // 人の番の項目を、要約の並びにする。種類の順、PR は危険度の高い順、同じなら新しい順、それも同じなら番号の順。
  function sortedTurns(
    turns: readonly (TurnEntry & { readonly at: Date | null })[],
  ) {
    const names = productNames();
    return turns
      .map((turn) => ({ turn, row: rowOf(turn.item, turn.at, names) }))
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

  return {
    humanTurnIds: () =>
      currentTurns(deps.listWorkItems().items).map((turn) => turn.workItemId),

    view(period) {
      const lastChangeId = deps.history.maxStatusChangeId();
      const { changes, turns } = duringAway(
        period,
        lastChangeId,
        deps.listWorkItems().items,
      );
      const turnIds = new Set(turns.map((turn) => turn.workItemId));
      return {
        id: period.id,
        startedAt: period.startedAt,
        turnsOffAutoRun:
          period.autoRunChangeId !== null &&
          deps.history.latestAutoRunChangeId() === period.autoRunChangeId,
        counts: {
          turns: turns.length,
          progress: progressRows(changes, turnIds).length,
        },
      };
    },

    closing(period, at) {
      const lastChangeId = deps.history.maxStatusChangeId();
      const items = deps.listWorkItems().items;
      const { changes, turns } = duringAway(period, lastChangeId, items);
      const startMs = period.startedAt.getTime();
      const endMs = at.getTime();
      const running = items
        .filter((item) => item.status === "running")
        .map((item) => item.id);
      const costs = deps.history.runCosts(period.startedAt, [
        ...period.costsAtStart.keys(),
      ]);
      let costUsd = 0;
      for (const [id, cost] of costs) {
        costUsd += Math.max(0, cost - (period.costsAtStart.get(id) ?? 0));
      }
      return {
        endedAt: at,
        lastChangeId,
        endTag: deps.version.tag,
        endCommit: deps.version.commit,
        turns: sortedTurns(turns),
        workMs: workMsOf(changes, new Set(running), startMs, endMs),
        costUsd,
        limitedMs: limitedMsOf(
          changes,
          deps.history.autoRunOffAt(period.startedAt, at),
          startMs,
          endMs,
        ),
      };
    },

    summary(period) {
      const { end } = period;
      const changes = deps.history.statusChanges(
        period.firstChangeId,
        end.lastChangeId,
      );
      const names = productNames();
      const turnRows = end.turns.flatMap((turn) => {
        const item = deps.workItems.findById(turn.workItemId);
        return item === undefined ? [] : [rowOf(item, turn.at, names)];
      });
      const turnIds = new Set(end.turns.map((turn) => turn.workItemId));
      const progress = progressRows(changes, turnIds).map(({ item, at }) =>
        rowOf(item, at, names),
      );
      const proposals = deps.history.openProposalCount(
        period.startedAt,
        end.endedAt,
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
          ...(proposals > 0
            ? [{ kind: "proposal" as const, count: proposals }]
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

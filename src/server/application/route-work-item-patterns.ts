import { livePausedRuns } from "@/server/application/paused-runs";
import type { IdGenerator } from "@/server/application/ports/id-generator";
import type {
  PatternRoutingAnswer,
  PatternRoutingFormat,
} from "@/server/application/ports/pattern-routing-format";
import type { ProductRepository } from "@/server/application/ports/product-repository";
import type { RunRepository } from "@/server/application/ports/run-repository";
import type { WorkItemImageRepository } from "@/server/application/ports/work-item-image-repository";
import type { WorkItemRepository } from "@/server/application/ports/work-item-repository";
import { readRunSettings } from "@/server/application/run-settings";
import {
  automatedWorkIdle,
  loginIdle,
} from "@/server/application/start-conditions";
import {
  diagnosis,
  judgeWithoutTools,
  type ToollessJudgementDeps,
  type ToollessJudgementSpec,
  untracedOutcome,
} from "@/server/application/toolless-judgement";
import {
  patternRoutingPrompt,
  type PatternRoutingSubject,
} from "@/server/application/work-item-pattern-routing-prompts";
import { patternOfRun } from "@/server/domain/flow-pattern";
import {
  judgedKindOf,
  needsPatternJudgement,
  PATTERN_ROUTING_LIMITS,
  routeOf,
} from "@/server/domain/pattern-routing";
import { latestImplementationRun } from "@/server/domain/run";
import type { WorkItem } from "@/server/domain/work-item";
import { effectiveRepository } from "@/server/domain/work-item-repository-choice";

/** パターンの判断が使う、保存先とポート。 */
type Deps = ToollessJudgementDeps & {
  /** 待つタスクを、着手と同じ並びで読む。タスクと実行は、判断の前に読み直す。 */
  readonly workItems: Pick<
    WorkItemRepository,
    | "listStartCandidates"
    | "findById"
    | "markPatternJudged"
    | "clearPatternJudged"
    | "chooseRoutedPattern"
  >;
  /** 利用の上限で一時停止した実行と、タスクの最新の実行を読む。 */
  readonly runs: Pick<RunRepository, "listPaused" | "listByWorkItem">;
  /** リポジトリが決まるタスクだけを判断するためにリポジトリを、選ぶパターンを払えるかを見るために実行の上限の上書きを読む。 */
  readonly products: Pick<ProductRepository, "list" | "findRunLimits">;
  /** 付いている画像の枚数を数える。 */
  readonly images: Pick<WorkItemImageRepository, "list" | "listFailures">;
  readonly format: PatternRoutingFormat;
  /** 区切りの名前に付ける、推測できない値を作る。 */
  readonly ids: IdGenerator;
  /** 判断ごとの診断の1行を、ログに残す。タスクの文も、エージェントの文も渡さない。 */
  readonly log: (message: string) => void;
  /** 判断を終えたとき(印を書いたタスクが、判断を待たずに着手できるようになったとき)に呼ぶ。着手の確かめを急がせる。 */
  readonly onSettled: () => void;
};

/** パターンの判断のユースケース。 */
export type RouteWorkItemPatterns = {
  /**
   * 1回分の判断を流す。待つタスクを、着手と同じ並びで、1つずつ判断する。
   *
   * @param signal 止める合図。出たら、次のタスクに進まず、動いているエージェントを止める。
   */
  round(signal: AbortSignal): Promise<void>;
  /**
   * タスクが、今、判断の途中かを答える。
   *
   * 判断の途中のタスクは、印を書いた後でも、選びを書くまで着手しない。着手の確かめが読む。
   *
   * @param id タスクの ID。
   */
  isJudging(id: string): boolean;
};

// 判断の名前。ログの文に入る。
const LABEL = "pattern judgement";

/**
 * 着手の前の、パターンの判断のユースケースを作る。
 *
 * ファクトリーがパターンを選ぶタスク(`routesPattern`)のうち、着手待ちで、パターンを誰も選んでいないものを、着手の前に1つずつ判断する。
 * 判断は、タスクのタイトルと説明と、画像の枚数だけを読む、道具を渡さないエージェントが答える(`judgeWithoutTools`)。リポジトリは読ませない。
 * 起こす前の条件は、着手と同じ読み出しで、副作用なしに見る。自動進行が入っていて、ログインがあり、利用の上限と使用率の上限に当たっていないときだけ流す。
 * 新しい作業の開始を止めている間(`FactoryHold`)も、流さない。動いている判断は、止めない。
 * 1つでも外れていれば、何も書かずに戻る。着手の確かめも、同じ理由で何も始めない。
 * 候補は、着手の確かめが取る並びで、リポジトリが決まるタスクだけを取る。決まらないタスクは、着手できないので判断しない。
 *
 * タスクごとの流れは、次のとおり。
 * - 実装の段階で、コミットなしの失敗(`no_commits`)をした実行が、今の文より後に始まっていれば、起こさずに要件から始めるパターンを選ぶ。
 *   やり直す前に、実装から始めて詰まった証拠があるので、同じ文を判断し直さない。理由は書かない
 * - そうでなければ、起こす前に、判断を試みた印を書く(`markPatternJudged`)。使えない理由(ログインと利用の上限)で断った判断には、印を書かない。
 *   起こした後の失敗(時間切れ、金額の上限、エージェントの失敗、読めない答え、拡張の食い違い)は、印を書いた後の失敗になる。
 *   ただし、動かした後に、利用の上限に当たったか、止める合図が出て、答えがないときと、起こす前に新しい作業の開始を止める頼みが来たときは、印を消す(`clearPatternJudged`)。判断を終えられなかっただけなので、次の回に判断し直す。
 *   印が書けなければ(文が変わった)、そのタスクは飛ばす。印を書いたタスクは、選びを書かなくても、既定のパターンで着手する。判断し直す場合は、docs/factory/pipeline.md の「着手の前のパターンの判断」にある。
 * - 答えを読めたら、所見と、タスクの実行に効く上限(`readRunSettings`)から選んだパターンと理由と、判断の後の種別(`judgedKindOf`)を書く(`chooseRoutedPattern`)。書けなければ(判断の間に人が文を変えたか、選んだ)、答えを捨てる。
 *   判断の間の更新が印を移したとき(開始日時の変更など)は、今の版に書く(`judgedVersionOf`)。判断の間に保留にされたタスクにも書く
 *
 * 判断は、サーバーで1つずつ流す。登録の前の確かめとは、別の印で流し、互いに断らない。
 * 判断の途中のタスクは、`isJudging` で答える。判断を終えたら、`onSettled` で着手の確かめを急がせる。
 * 診断の1行は、判断ごとに残す。タスクの文も理由も書かない。
 *
 * @param deps タスクと実行とプロダクトの保存先、ログインと利用の上限、エージェント、拡張の書き込み、使い捨ての場所、ログ。
 * @returns 判断の1回分を流す関数と、判断の途中かを答える関数。
 */
export function createRouteWorkItemPatterns(deps: Deps): RouteWorkItemPatterns {
  const state: RoundState = { running: false, judging: undefined };
  return {
    isJudging: (id) => state.judging === id,
    async round(signal) {
      // 流す回は1つだけ。判定から立てるまでに await を挟まない。
      if (state.running) return;
      state.running = true;
      try {
        await route(deps, signal, state);
      } finally {
        state.running = false;
        state.judging = undefined;
      }
    },
  };
}

// 回の状態。登録の前の確かめの印とは、別に持つ。
type RoundState = {
  /** 回が流れているか。 */
  running: boolean;
  /** 今、判断しているタスク。判断は1つずつなので、1つだけ持つ。 */
  judging: string | undefined;
};

// 待つタスクを、1つずつ判断する。前のタスクの判断の間に、状態は変わるので、タスクごとに候補を読み直す。
async function route(
  deps: Deps,
  signal: AbortSignal,
  state: RoundState,
): Promise<void> {
  const tried = new Set<string>();
  // 待つタスクがなければ、ログインを読まずに戻る。15秒ごとの回で、何もないのに読まないため。
  if (nextCandidate(deps, tried) === undefined) return;
  if (!(await available(deps))) return;
  for (;;) {
    if (signal.aborted) return;
    // 待つ間に、自動進行が切れたか、利用の上限に達したかもしれない。ログインは、起こすときに起こす側が読む。
    if (idleReason(deps) !== undefined) return;
    const id = nextCandidate(deps, tried);
    if (id === undefined) return;
    tried.add(id);
    state.judging = id;
    const outcome = await routeOneSafely(deps, id, signal);
    state.judging = undefined;
    // 使えない理由で断られたら、次のタスクも断られる。ここで戻る。
    if (outcome === "unavailable") return;
    if (outcome === "settled") deps.onSettled();
  }
}

// 起こす前の、副作用のない条件。着手と同じ読み出しで見る。新しい作業の開始を止めている間は、何も書かずに戻る。
function idleReason(deps: Deps): string | undefined {
  if (deps.hold.active()) return "held";
  return automatedWorkIdle({
    rateLimit: deps.status.lastRateLimit(),
    settings: deps.settings.get(),
    paused: livePausedRuns(deps),
    now: deps.clock.now(),
  });
}

// ログインがあり、起こす前の条件に当たっていないかを答える。読めないログインは、ログインしていないときと同じに扱う。
async function available(deps: Deps): Promise<boolean> {
  if (idleReason(deps) !== undefined) return false;
  const login = await deps.status.login();
  return loginIdle({ login, now: deps.clock.now() }) === undefined;
}

// 判断を待つタスクのうち、着手の確かめが取る並びで、まだ試していない最初のものの ID。
// リポジトリが決まらないタスクは、着手できないので取らない。
function nextCandidate(
  deps: Deps,
  tried: ReadonlySet<string>,
): string | undefined {
  const repositories = new Map(
    deps.products
      .list()
      .map((product) => [product.id, product.repositories] as const),
  );
  return deps.workItems
    .listStartCandidates()
    .find(
      (candidate) =>
        candidate.awaitsPatternJudgement &&
        !tried.has(candidate.id) &&
        candidate.productId !== null &&
        effectiveRepository(
          candidate.repository,
          repositories.get(candidate.productId),
        ) !== null,
    )?.id;
}

// 印を書く前に投げられた例外(タスクの読み出しなど)は、ここで記録して、次のタスクへ進む。
// 印を書いた後の例外は、`routeOne` が受ける。
async function routeOneSafely(
  deps: Deps,
  id: string,
  signal: AbortSignal,
): Promise<Outcome> {
  try {
    return await routeOne(deps, id, signal);
  } catch (error) {
    deps.logError("Failed to judge the pattern of a work item", error);
    return "skipped";
  }
}

/**
 * 1つのタスクの判断の終わり方。
 *
 * - `unavailable`: 判断を終えられず、回を止める。使えない理由(ログインと利用の上限)で起こさずに断られたか、新しい作業の開始を止めていて起こさなかったか、動かした後に、利用の上限に当たったか、止める合図が出た。印は、書いていないか、書いて消した(`clearPatternJudged`)
 * - `settled`: 選びを書いたか、書こうとして断られたか、印を書いて失敗した。着手の確かめを急がせる
 * - `skipped`: タスクが変わっていて、何も書かずに飛ばした
 */
type Outcome = "unavailable" | "settled" | "skipped";

async function routeOne(
  deps: Deps,
  id: string,
  signal: AbortSignal,
): Promise<Outcome> {
  const item = deps.workItems.findById(id);
  // 読み直すと、もう待っていなければ、飛ばす。
  if (item === undefined || !needsPatternJudgement(item)) return "skipped";
  const startedAt = deps.clock.now().getTime();
  if (failedWithoutCommits(deps, item)) {
    const chosen = deps.workItems.chooseRoutedPattern(id, item.updatedAt, {
      kind: item.kind,
      pattern: "requirements_first",
      reason: null,
      hardToUndo: null,
    });
    deps.log(
      diagnosis(
        LABEL,
        untracedOutcome("run_evidence"),
        deps.clock.now().getTime() - startedAt,
      ),
    );
    return chosen ? "settled" : "skipped";
  }
  let marked = false;
  const spec: ToollessJudgementSpec<PatternRoutingAnswer> = {
    label: LABEL,
    // モデルと effort は、登録の前の確かめと同じ設定で選ぶ。判断を足したが、設定は足さない。
    purpose: "readiness",
    prompt: () =>
      patternRoutingPrompt(subjectOf(deps, item), () => deps.ids.generate()),
    format: deps.format,
    limits: PATTERN_ROUTING_LIMITS,
    // 印は、起こすと決まった後に書く。使えない理由で断ると、印を書かずに戻る。
    beforeLaunch: () => {
      marked = deps.workItems.markPatternJudged(id, item.updatedAt);
      return marked;
    },
  };
  // 例外は、印を書いたかが分かる、ここで受ける。印を書いた後に、止める合図が出ていれば、答えがないので、印を消す。
  try {
    const { result, trace } = await judgeWithoutTools(deps, spec, signal);
    deps.log(diagnosis(LABEL, trace, deps.clock.now().getTime() - startedAt));
    // 印を書いた後に、利用の上限に当たったか、止める合図が出て、答えを得られなかったときは、印を消す。
    // タスクの失敗ではなく、判断を終えられなかっただけなので、既定のパターンで着手させず、次の回に判断し直す。
    // 止める合図が出ても、答えを読めていれば、選びを書く。
    // 新しい作業の開始を止める頼みが来て、起こさなかったときも、印を消す。更新の後に、判断し直すため。
    const held = result.kind === "held";
    if (
      marked &&
      (result.kind === "usage_limited" ||
        held ||
        (signal.aborted && result.kind !== "judged"))
    ) {
      deps.workItems.clearPatternJudged(
        id,
        judgedVersionOf(deps, item).updatedAt,
      );
      return "unavailable";
    }
    if (
      result.kind === "not_logged_in" ||
      result.kind === "usage_limited" ||
      held
    ) {
      return "unavailable";
    }
    if (!marked) return "skipped";
    if (result.kind === "judged") {
      // 判断の間に、人が文を変えたか、パターンを選んだときは、保存先が断る。答えは捨てる。
      const judged = judgedVersionOf(deps, item);
      deps.workItems.chooseRoutedPattern(id, judged.updatedAt, {
        kind: judgedKindOf(judged, result.answer.defectReport),
        // 上限は、実行が始めるときに読む値と同じく、タスクのプロダクトの上書きを重ねる。
        pattern: routeOf(
          result.answer.findings,
          readRunSettings(deps, judged.effectiveProductId),
        ),
        reason: result.answer.reason,
        hardToUndo: result.answer.findings.hardToUndo,
      });
    }
    return "settled";
  } catch (error) {
    deps.logError("Failed to judge the pattern of a work item", error);
    if (!marked) return "skipped";
    if (signal.aborted) {
      deps.workItems.clearPatternJudged(
        id,
        judgedVersionOf(deps, item).updatedAt,
      );
      return "unavailable";
    }
    return "settled";
  }
}

// 判断の結果を書く先の、タスクの版。
// 判断の間の更新が、印を新しい更新日時へ移していれば(`patternMarkAfterUpdate`)、今の版を返す。
// 印を移した更新は、判断をやり直させない。読んだときの版にだけ書くと、1回の判断が、結果を残さずに終わるため。
// 人が文を変えたときは、印が移らないので、読んだときの版を返す。保存先が書き込みを断り、次の回に判断し直す。
// Issue のタスクは、MCP の入口が文を変えたときも、印が新しい更新日時になる。その答えは別の文のものなので、読んだときの版を返して、捨てる。
function judgedVersionOf(deps: Deps, item: WorkItem): WorkItem {
  const current = deps.workItems.findById(item.id);
  // 判断の間に削除されたタスクは、読めない。
  if (current === undefined) return item;
  if (
    item.source === "github_issue" &&
    (current.title !== item.title || current.description !== item.description)
  ) {
    return item;
  }
  return current.patternJudgedAt?.getTime() === current.updatedAt.getTime()
    ? current
    : item;
}

// エージェントが読む文。タイトルと説明と、画像の枚数だけを渡す。
function subjectOf(deps: Deps, item: WorkItem): PatternRoutingSubject {
  return {
    title: item.title,
    description: item.description,
    imageCount: deps.images
      .listFailures(item.id)
      .reduce(
        (sum, { count }) => sum + count,
        deps.images.list(item.id).length,
      ),
  };
}

// 実装から始めて、何もコミットせずに失敗した実行が、今の文のものかを答える。
// 修正の実行は数えない(PR を作る側の最新の実行だけを見る)。
// 文を直していれば(文を直した時刻が実行の開始より後)、証拠にしない。種別やリポジトリだけを直しても、証拠は残る。
// 更新日時では決めない。更新日時は、文を直さない更新でも進むため。
function failedWithoutCommits(deps: Deps, item: WorkItem): boolean {
  const latest = latestImplementationRun(deps.runs.listByWorkItem(item.id));
  if (latest === undefined) return false;
  const textChangedAt = item.textUpdatedAt ?? null;
  return (
    latest.result === "failed" &&
    latest.failureKind === "no_commits" &&
    latest.phase === "implementing" &&
    patternOfRun(latest, item.kind) === "implementation" &&
    (textChangedAt === null ||
      textChangedAt.getTime() <= latest.startedAt.getTime())
  );
}

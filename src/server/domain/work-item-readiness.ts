import { startBlocker } from "@/server/domain/start-blocker";
import { effectiveRepository } from "@/server/domain/work-item-repository-choice";

/**
 * 登録の前の確かめ(`check_work_item`)の限り。
 *
 * 1回の確かめが使える金額と時間は、実行の上限とは別に、ここで決める。設定にはしない。
 * `items` と `text` は、エージェントが挙げる足りないものの数と長さで、`--json-schema` の形にも同じ値を書く。
 */
export const READINESS_LIMITS = {
  /** 1回の確かめが使える金額(米ドル)。 */
  budgetUsd: 0.5,
  /** 1回の確かめが使える時間(ミリ秒)。 */
  timeoutMs: 90_000,
  /** エージェントが挙げる足りないものの数の上限。 */
  items: 5,
  /** 足りないもの1件の文の長さの上限(文字数)。 */
  text: 300,
} as const;

/**
 * MCP の入口から頼める、登録の前の確かめの数の上限。
 *
 * 確かめは、頼むたびに、ファクトリーのエージェントを起こし、利用の枠と金額を使う。
 * MCP の入口は、接続したモデルが頼むので、人が押す画面と CLI と違い、数を抑える。画面と CLI には掛けない。
 * 設定にはしない。MCP の入口から変えられないようにするため。
 */
export const READINESS_MCP_LIMIT = {
  /** 窓の中で頼める数。 */
  calls: 10,
  /** 数える窓の長さ(ミリ秒)。 */
  windowMs: 60 * 60 * 1000,
  /**
   * この入口から頼んだ確かめ全体の時間の限り(ミリ秒)。呼び出しの始まりから数える。
   *
   * Claude Code の文書(https://code.claude.com/docs/en/mcp)では、HTTP の MCP サーバーは、要求ごとに、
   * 既定で60秒以内に応答を始めなければならない。この入口は、確かめを終えてから応答するので、超えると、費用を払った答えを受け取れない。
   * ほかのクライアントの限りは、違うことがある。
   * ログインの確かめなど、起こす前にかかった時間を引いた残りで、エージェントを止める。
   * 残りで、`timed_out` と、ファクトリーが決めた足りないものを返せるようにする。
   */
  timeoutMs: 50_000,
} as const;

/** リポジトリについて、着手できない理由の一覧。リポジトリがない、か、選んでいない。 */
export const REPOSITORY_BLOCKERS = [
  "no_repository",
  "repository_not_chosen",
] as const;

/**
 * 足りないもの1件。
 *
 * ファクトリーが決めるもの(`product`、`repository`)は、着手できない理由(`blocker`)の名前を持つ。
 * 文は、画面と CLI が、着手できない理由と同じ文(`START_BLOCKER_LABELS`)にする。サーバーは、画面向けの文を持たない。
 * エージェントが挙げるもの(`description`)は、タイトルと説明の文の足りない点である。文は、エージェントが書いた信頼しない文である。
 */
export type ReadinessItem =
  | { readonly kind: "product"; readonly blocker: "no_product" }
  | {
      readonly kind: "repository";
      readonly blocker: (typeof REPOSITORY_BLOCKERS)[number];
    }
  | { readonly kind: "description"; readonly text: string };

/** エージェントが判断を返したか。返さなかったときは、その理由。 */
export const READINESS_AGENT_STATES = [
  "judged",
  "not_logged_in",
  "usage_limited",
  "timed_out",
  "failed",
  "held",
] as const;

export type ReadinessAgentState = (typeof READINESS_AGENT_STATES)[number];

/** 登録の前の確かめの答え。 */
export type WorkItemReadiness = {
  /** 足りないもの。ファクトリーが決めるものが先で、エージェントが挙げるものが後。 */
  readonly items: readonly ReadinessItem[];
  readonly agent: ReadinessAgentState;
};

/**
 * ファクトリーだけで決められる、足りないものを答える。エージェントは使わない。
 *
 * 着手できない理由と同じ決め方(`startBlocker`、`effectiveRepository`)で、着手待ちのタスクとして確かめる。
 * 設定のファイルと拡張リポジトリの印は、リポジトリを確かめた後に付くので、ここでは見ない。
 *
 * @param input `productRepositories` は効いているプロダクトのリポジトリの正式な表記。プロダクトが未定なら undefined。
 *   `repository` は利用者が選んだリポジトリの正式な表記。選んでいなければ null。
 * @returns 足りないもの。なければ空。
 */
export function factoryReadinessItems(input: {
  readonly productRepositories: readonly string[] | undefined;
  readonly repository: string | null;
}): readonly ReadinessItem[] {
  const blocker = startBlocker({
    status: "todo",
    productRepositories: input.productRepositories,
    repository: effectiveRepository(
      input.repository,
      input.productRepositories,
    ),
    // 開始日時は、足りないものではない。
    waitsForStartAfter: false,
    block: null,
  });
  switch (blocker) {
    case "no_product":
      return [{ kind: "product", blocker }];
    case "no_repository":
    case "repository_not_chosen":
      return [{ kind: "repository", blocker }];
    default:
      return [];
  }
}

/**
 * 答えが「足りないものはない」かを答える。
 *
 * エージェントが判断を返さなかったときは、足りないものが空でも、足りないものがないとは言えない。
 *
 * @param readiness 答え。
 */
export function isReady(readiness: WorkItemReadiness): boolean {
  return readiness.items.length === 0 && readiness.agent === "judged";
}

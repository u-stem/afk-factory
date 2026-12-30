import type { Clock } from "@/server/application/ports/clock";
import type { DockerReadiness } from "@/server/application/ports/docker-readiness";
import type { DockerProblem } from "@/server/domain/start-blocker";

/** 準備ができている答えを、読み直さずに使い回す長さ(ミリ秒)。着手の確かめのたびに、道具を2回動かさないため。 */
export const DOCKER_READY_CACHE_MS = 60 * 1000;

/** VM を使う準備の確かめの記憶。 */
export type DockerCheck = {
  /** 準備を確かめ直す。準備ができている答えが新しければ、確かめない。 */
  refresh(): Promise<void>;
  /** 最後に確かめた、足りないもの。足りているか、まだ確かめていなければ null。 */
  problem(): DockerProblem | null;
  /** 使い回している答えを捨てる。次の `refresh` は、必ず確かめる。実行が終わったときに呼ぶ。 */
  forget(): void;
  /** 覚えている不足を捨てる。確かめ直さない間に人が直しても、古い不足を言い続けないため。VM を使う作業が待っていないときに呼ぶ。 */
  dismiss(): void;
};

/**
 * VM を使う準備の確かめの記憶を作る。
 *
 * 足りない答えは使い回さない。人が準備を終えたときに、次の確かめで気づくため。
 *
 * @param deps 準備の読み口と、時計。
 */
export function createDockerCheck(deps: {
  readonly readiness: DockerReadiness;
  readonly clock: Clock;
}): DockerCheck {
  let problem: DockerProblem | null = null;
  // 準備ができていると確かめた時刻(ミリ秒)。
  let readyAtMs: number | null = null;
  return {
    async refresh() {
      const nowMs = deps.clock.now().getTime();
      if (readyAtMs !== null && nowMs - readyAtMs < DOCKER_READY_CACHE_MS) {
        return;
      }
      problem = await deps.readiness.read();
      readyAtMs = problem === null ? nowMs : null;
    },
    problem: () => problem,
    forget() {
      readyAtMs = null;
    },
    dismiss() {
      problem = null;
    },
  };
}

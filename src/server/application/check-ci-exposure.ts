import type {
  CiExposureRecords,
  CiRepositoryRecord,
} from "@/server/application/ports/ci-exposure-records";
import type { CiExposureSource } from "@/server/application/ports/ci-exposure-source";
import type { Clock } from "@/server/application/ports/clock";
import type { StartBlocks } from "@/server/application/start-blocks";
import {
  ciExposureState,
  judgeCiExposure,
  reusableCiExposure,
} from "@/server/domain/ci-exposure";
import type { GhFailure } from "@/server/domain/gh-failure";

/**
 * CI を確かめた答え。
 *
 * `clear` は、安全か、受け入れ済みか、止めて進めること(`held`)。
 * `needs_decision` は、人の判断が要ること。`repositoryId` は記録した行の ID で、保存した行がなければ null。
 * `failed` は、gh で問い合わせられなかった理由。
 */
export type CiCheckOutcome =
  | { readonly kind: "clear" }
  | { readonly kind: "needs_decision"; readonly repositoryId: string | null }
  | { readonly kind: "failed"; readonly failure: GhFailure };

/**
 * リポジトリの CI を確かめる関数。
 *
 * `target` は、プロダクトの ID(なければ null)、リポジトリの正式な名前、GitHub の ID(分からなければ null)。
 * `options.reuse` が false なら、記録した結果を使わずに GitHub に問い合わせる。既定は true。
 */
export type CheckCiExposure = (
  target: {
    readonly productId: string | null;
    readonly fullName: string;
    readonly githubId: string | null;
  },
  options?: { readonly reuse?: boolean },
) => Promise<CiCheckOutcome>;

const CLEAR: CiCheckOutcome = { kind: "clear" };

// 名前で引いた行が、確かめたいリポジトリのものかを見る。
// 改名の後に、新しい名前を同じプロダクトの別のリポジトリの行が持つと、名前では別のリポジトリの行に当たるため。
// どちらかが ID を持たなければ、名前を信じる。
function sameRepository(
  record: CiRepositoryRecord,
  githubId: string | null,
): boolean {
  const stored = record.repository.githubId;
  return stored === null || githubId === null || stored === githubId;
}

/**
 * リポジトリの CI の状態を調べて記録し、着手してよいかを答えるユースケースを作る。
 *
 * 登録の後、着手と再開の前、画面の「確かめ直す」が、どれもこの関数を使う。
 * 記録した結果が、安全か受け入れ済みか止めて進めていて、`GITHUB_CACHE_MAX_AGE_MS` より新しければ、問い合わせずに使う(`reusableCiExposure`)。
 * ほかは GitHub で設定を読み、`judgeCiExposure` で判定し、保存した行に時刻と一緒に書く。
 * 書く前に行を読み直し、GitHub を待つ間に足された受け入れも使う。待つ間に外された行には書かない。
 * 読み直した行に、この確かめより新しい結果があれば、書かず、印にも触れずに、その結果で答える。
 * 安全か受け入れ済みか止めて進めていると分かったら、そのリポジトリの CI の印を、すぐ外す。
 * 保存した行のないリポジトリ(プロダクトが消えた一時停止の項目など)は、記録せずに毎回調べる。受け入れはないものとする。
 * gh で問い合わせられなければ、何も書かずに失敗の種類を返す。リポジトリの側の問題ではないため。
 *
 * @param deps 記録の保存先、CI の設定を読む ports、着手できない印の置き場、時刻の ports。
 * @returns リポジトリを受け取り、確かめた答えを返す関数。
 */
export function createCheckCiExposure(deps: {
  readonly records: Pick<
    CiExposureRecords,
    "findByName" | "find" | "recordCheck"
  >;
  readonly source: CiExposureSource;
  readonly blocks: Pick<StartBlocks, "clearCiExposure">;
  readonly clock: Clock;
}): CheckCiExposure {
  return async (target, options = {}) => {
    const found =
      target.productId === null
        ? undefined
        : deps.records.findByName(target.productId, target.fullName);
    const record =
      found !== undefined && sameRepository(found, target.githubId)
        ? found
        : undefined;
    if (
      options.reuse !== false &&
      record !== undefined &&
      reusableCiExposure(record.check, record.acceptance, deps.clock.now())
    ) {
      return CLEAR;
    }
    // 調べた時刻は、問い合わせの前に取る。答えを待つ間の分だけ、結果を新しく見せないため。
    const startedAt = deps.clock.now();
    const answer = await deps.source.read(target.fullName);
    if (!answer.ok) return { kind: "failed", failure: answer.failure };
    const check = {
      findings: judgeCiExposure(answer.value),
      checkedAt: startedAt,
      actionsEnabled: answer.value.actionsEnabled !== false,
    };
    // GitHub を待つ間に、受け入れられたか、外されたかもしれないので、読み直す。ここから書き込みまでは同期で走る。
    const current =
      record === undefined
        ? undefined
        : deps.records.find(record.repository.productId, record.repository.id);
    if (current === undefined) {
      return ciExposureState(check, null) === "safe"
        ? CLEAR
        : { kind: "needs_decision", repositoryId: null };
    }
    // 待つ間に、別の確かめが、より新しい結果を書き終えているかもしれない。
    // 古い読みで上書きせず、印にも触れずに、書かれた新しい結果で答える。
    const newer = current.check !== null && current.check.checkedAt > startedAt;
    if (newer) {
      return ciExposureState(current.check, current.acceptance) ===
        "needs_decision"
        ? { kind: "needs_decision", repositoryId: current.repository.id }
        : CLEAR;
    }
    deps.records.recordCheck(current.repository.id, check);
    if (ciExposureState(check, current.acceptance) === "needs_decision") {
      return { kind: "needs_decision", repositoryId: current.repository.id };
    }
    deps.blocks.clearCiExposure(current.repository.id);
    return CLEAR;
  };
}

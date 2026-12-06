import type {
  CiAcceptance,
  CiAcceptanceChoice,
  CiExposureCheck,
  CiFinding,
} from "@/server/domain/ci-exposure";
import type { StoredRepository } from "@/server/domain/repository-identity";

/**
 * リポジトリの行と、最後に CI の状態を調べた結果と、そのリポジトリの最新の受け入れ。
 *
 * まだ調べていなければ `check` は null。受け入れがなければ `acceptance` は null。
 */
export type CiRepositoryRecord = {
  readonly repository: StoredRepository;
  readonly check: CiExposureCheck | null;
  readonly acceptance: CiAcceptance | null;
};

/**
 * 足す受け入れ。
 *
 * `githubId` と `fullName` は、受け入れたときのリポジトリの行の値。`accepted` は、受け入れた見つかったもの。
 * `choice` は人が選んだ進め方(`CI_ACCEPTANCE_CHOICES`)。
 */
export type NewCiAcceptance = {
  readonly id: string;
  readonly productId: string;
  readonly githubId: string | null;
  readonly fullName: string;
  readonly choice: CiAcceptanceChoice;
  readonly accepted: readonly CiFinding[];
  readonly decidedAt: Date;
};

/**
 * リポジトリの CI の状態を調べた結果と、人の受け入れの保存先。
 *
 * 読むのは、生きているプロダクトのリポジトリの行だけ。
 * 受け入れは足すだけで、書き換えず、消さない。リポジトリを外しても残る。
 * 読み戻した記録の形が正しくなければ、行の ID を付けた例外を投げる。
 */
export interface CiExposureRecords {
  /** プロダクトの、行の ID のリポジトリの記録を返す。なければ undefined。 */
  find(productId: string, repositoryId: string): CiRepositoryRecord | undefined;

  /** プロダクトの、正式な表記が `fullName` のリポジトリの記録を返す。大文字と小文字は区別する。なければ undefined。 */
  findByName(
    productId: string,
    fullName: string,
  ): CiRepositoryRecord | undefined;

  /** プロダクトのすべてのリポジトリの記録を、行の ID を鍵にして返す。 */
  listByProduct(productId: string): ReadonlyMap<string, CiRepositoryRecord>;

  /** リポジトリの行に、調べた結果と時刻を書く。行がなければ何もしない。 */
  recordCheck(repositoryId: string, check: CiExposureCheck): void;

  /** 受け入れを1行足す。 */
  addAcceptance(acceptance: NewCiAcceptance): void;
}

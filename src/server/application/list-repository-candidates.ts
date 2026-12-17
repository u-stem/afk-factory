import type { Clock } from "@/server/application/ports/clock";
import type {
  GithubAnswer,
  GithubRepositories,
} from "@/server/application/ports/github-repositories";
import type { ProductRepository } from "@/server/application/ports/product-repository";
import type {
  CachedCandidates,
  RepositoryCandidateCache,
} from "@/server/application/ports/repository-candidate-cache";
import { isFreshAnswer } from "@/server/domain/github-cache";
import { repositoryCandidates } from "@/server/domain/repository-access";
import { includesRepository } from "@/server/domain/repository-identity";

/**
 * 候補の使い道の一覧。`work` は作業するリポジトリの登録、`extension` は拡張リポジトリを結ぶこと。
 *
 * 使い道ごとに、もう一方に使われているリポジトリを除く。
 */
export const CANDIDATE_PURPOSES = ["work", "extension"] as const;

type CandidatePurpose = (typeof CANDIDATE_PURPOSES)[number];

export type ListRepositoryCandidates = (options: {
  readonly refresh: boolean;
  readonly purpose: CandidatePurpose;
}) => Promise<GithubAnswer<CachedCandidates>>;

/**
 * 登録の候補の一覧を返すユースケースを作る。
 *
 * 10 分以内に読んだ一覧を覚えていれば、GitHub に問い合わせずにそれを返す(`isFreshAnswer`)。
 * 覚えていないか古ければ、gh で読み直し、使ってよいもの(`repositoryCandidates`)だけを、読んだ時刻と一緒に覚えてから返す。
 * `refresh` なら、覚えた一覧にかかわらず読み直す。作ったばかりのリポジトリや、変えたばかりの権限を出すため。
 * 返すときに、使い道(`purpose`)ごとに、もう一方に使われているリポジトリを除く。覚える一覧は、除く前のものである。
 * 作業するリポジトリの候補からは、どれかのプロダクトの拡張リポジトリを除く。拡張リポジトリの候補からは、どれかのプロダクトの作業するリポジトリを除く。
 * 消したプロダクトのものも数える。登録や結ぶ操作の断りと同じ範囲で除くので、候補にあるのに断られることがない。
 * 読めなければ、覚えた一覧は変えずに、失敗の種類を返す。
 * ページの数の上限で読み切れなかったときは、読んだところまでを返し、切れたことを `onError` で知らせる。
 *
 * @param deps 一覧の置き場、GitHub の問い合わせ、プロダクトの保存先、時刻の ports と、切れたことを知らせる先(`onError`)。
 * @returns 読み直すかと使い道を受け取り、一覧と読んだ時刻か、失敗の種類を返す関数。
 */
export function createListRepositoryCandidates(deps: {
  readonly cache: RepositoryCandidateCache;
  readonly github: Pick<GithubRepositories, "listViewerRepositories">;
  readonly products: Pick<
    ProductRepository,
    "listExtensionRepositories" | "listWorkRepositories"
  >;
  readonly clock: Clock;
  readonly onError: (error: unknown) => void;
}): ListRepositoryCandidates {
  // もう一方の使い道に使われているものを除く。
  const forPurpose = (
    list: CachedCandidates,
    purpose: CandidatePurpose,
  ): CachedCandidates => {
    const taken =
      purpose === "work"
        ? deps.products.listExtensionRepositories()
        : deps.products.listWorkRepositories();
    return {
      ...list,
      candidates: list.candidates.filter(
        (candidate) => !includesRepository(taken, candidate),
      ),
    };
  };
  return async ({ refresh, purpose }) => {
    const cached = refresh ? undefined : deps.cache.read();
    if (
      cached !== undefined &&
      isFreshAnswer(cached.fetchedAt, deps.clock.now())
    ) {
      return { ok: true, value: forPurpose(cached, purpose) };
    }
    const answer = await deps.github.listViewerRepositories();
    if (!answer.ok) return answer;
    if (answer.value.truncated) {
      deps.onError(
        new Error(
          `the repository list was cut off at the page cap; ${answer.value.repositories.length} repositories read`,
        ),
      );
    }
    const list = {
      fetchedAt: deps.clock.now(),
      candidates: repositoryCandidates(
        answer.value.repositories,
        answer.value.viewerLogin,
      ),
    };
    deps.cache.write(list);
    return { ok: true, value: forPurpose(list, purpose) };
  };
}

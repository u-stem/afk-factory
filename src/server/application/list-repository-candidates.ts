import type { Clock } from "@/server/application/ports/clock";
import type {
  GithubAnswer,
  GithubRepositories,
} from "@/server/application/ports/github-repositories";
import type {
  CachedCandidates,
  RepositoryCandidateCache,
} from "@/server/application/ports/repository-candidate-cache";
import { isFreshAnswer } from "@/server/domain/github-cache";
import { repositoryCandidates } from "@/server/domain/repository-access";

export type ListRepositoryCandidates = (options: {
  readonly refresh: boolean;
}) => Promise<GithubAnswer<CachedCandidates>>;

/**
 * 登録の候補の一覧を返すユースケースを作る。
 *
 * 10 分以内に読んだ一覧を覚えていれば、GitHub に問い合わせずにそれを返す(`isFreshAnswer`)。
 * 覚えていないか古ければ、gh で読み直し、使ってよいもの(`repositoryCandidates`)だけを、読んだ時刻と一緒に覚えてから返す。
 * `refresh` なら、覚えた一覧にかかわらず読み直す。作ったばかりのリポジトリや、変えたばかりの権限を出すため。
 * 読めなければ、覚えた一覧は変えずに、失敗の種類を返す。
 * ページの数の上限で読み切れなかったときは、読んだところまでを返し、切れたことを `onError` で知らせる。
 *
 * @param deps 一覧の置き場、GitHub の問い合わせ、時刻の ports と、切れたことを知らせる先(`onError`)。
 * @returns 読み直すかを受け取り、一覧と読んだ時刻か、失敗の種類を返す関数。
 */
export function createListRepositoryCandidates(deps: {
  readonly cache: RepositoryCandidateCache;
  readonly github: Pick<GithubRepositories, "listViewerRepositories">;
  readonly clock: Clock;
  readonly onError: (error: unknown) => void;
}): ListRepositoryCandidates {
  return async ({ refresh }) => {
    const cached = refresh ? undefined : deps.cache.read();
    if (
      cached !== undefined &&
      isFreshAnswer(cached.fetchedAt, deps.clock.now())
    ) {
      return { ok: true, value: cached };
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
    return { ok: true, value: list };
  };
}

import type { RepositoryCandidate } from "@/server/domain/repository-access";

/** 覚えた候補の一覧と、gh で読んだ時刻。 */
export type CachedCandidates = {
  readonly fetchedAt: Date;
  readonly candidates: readonly RepositoryCandidate[];
};

/**
 * 登録の候補の一覧を覚えておく場所。GitHub への問い合わせを減らすために使う。
 *
 * 一覧は1つだけ持つ。読み戻した値が正しくなければ、例外を投げる。
 */
export interface RepositoryCandidateCache {
  /** 覚えた一覧を返す。まだ読んでいなければ undefined を返す。 */
  read(): CachedCandidates | undefined;

  /** 一覧を、読んだ時刻と一緒に覚える。前の一覧は丸ごと置き換える。 */
  write(list: CachedCandidates): void;
}

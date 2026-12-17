/**
 * GitHub が答えたリポジトリのうち、使ってよいかの判定と、登録の候補に要る値。
 *
 * `githubId` は GraphQL のノードの ID で、改名や移動をしても変わらない。
 * `permission` は、ログインしているユーザーの権限(GitHub の `RepositoryPermission` の値)。GitHub が返さなければ null。
 */
export type GithubRepository = {
  readonly githubId: string;
  readonly fullName: string;
  readonly isPrivate: boolean;
  readonly isArchived: boolean;
  readonly permission: string | null;
  readonly owner:
    | { readonly kind: "user"; readonly login: string }
    | {
        readonly kind: "organization";
        readonly login: string;
        readonly viewerIsMember: boolean;
      };
};

/**
 * リポジトリを使ってはいけない理由の一覧。API の本文と、着手できない理由に、そのまま載る。
 *
 * `not_found` は ID でも名前でも見つからないこと、`owner_outside` は owner が自分でも所属する組織でもないこと、
 * `no_push` は権限が `WRITE` に届かないこと、`archived` はアーカイブされていることを表す。
 */
export const REPOSITORY_DENIALS = [
  "not_found",
  "owner_outside",
  "no_push",
  "archived",
] as const;

/** リポジトリを使ってはいけない理由。 */
export type RepositoryDenial = (typeof REPOSITORY_DENIALS)[number];

/** 登録の候補。画面の一覧に並ぶ。 */
export type RepositoryCandidate = {
  readonly githubId: string;
  readonly fullName: string;
  readonly isPrivate: boolean;
};

// push できる権限。`MODERATE` や、後から GitHub が足す値は、push できないものとして扱う。
const PUSH_PERMISSIONS: ReadonlySet<string> = new Set([
  "WRITE",
  "MAINTAIN",
  "ADMIN",
]);

// 他人の個人のリポジトリに共同作業者として入っているものは、範囲を狭くするために使わない。
// GitHub のユーザー名は大文字と小文字を区別しないので、区別せずに比べる。
function ownedOnViewerSide(
  owner: GithubRepository["owner"],
  viewerLogin: string,
): boolean {
  return owner.kind === "user"
    ? owner.login.toLowerCase() === viewerLogin.toLowerCase()
    : owner.viewerIsMember;
}

/**
 * リポジトリを使ってよいかを決める。候補の一覧、登録、元に戻す、着手と再開の前の確かめが、どれもこの関数を使う。
 *
 * 使ってよいのは、owner がログインしているユーザーか所属する組織で、権限が `WRITE`、`MAINTAIN`、`ADMIN` のどれかで、
 * アーカイブされていないリポジトリだけ。
 * アーカイブされたリポジトリは読むだけになり、push で必ず失敗するため。
 * 理由は、見つからない、owner、権限、アーカイブの順に確かめる。
 *
 * @param repository GitHub が答えたリポジトリ。見つからなければ null。
 * @param viewerLogin gh でログインしているユーザーの名前。
 * @returns 使ってはいけない理由。使ってよければ null。
 */
export function judgeRepositoryAccess(
  repository: GithubRepository | null,
  viewerLogin: string,
): RepositoryDenial | null {
  if (repository === null) return "not_found";
  if (!ownedOnViewerSide(repository.owner, viewerLogin)) {
    return "owner_outside";
  }
  if (
    repository.permission === null ||
    !PUSH_PERMISSIONS.has(repository.permission)
  ) {
    return "no_push";
  }
  return repository.isArchived ? "archived" : null;
}

// 大文字と小文字を区別せずに並べ、同じなら区別した順にする。プロダクトのリポジトリの一覧と同じ順にするため。
function compareFullNames(
  a: RepositoryCandidate,
  b: RepositoryCandidate,
): number {
  const left = a.fullName.toLowerCase();
  const right = b.fullName.toLowerCase();
  if (left !== right) return left < right ? -1 : 1;
  if (a.fullName === b.fullName) return 0;
  return a.fullName < b.fullName ? -1 : 1;
}

/**
 * GitHub が答えたリポジトリから、登録の候補を作る。
 *
 * 使ってよいもの(`judgeRepositoryAccess`)だけを残し、名前の順に並べる。owner ごとには分けない。
 *
 * @param repositories GitHub が答えた、ログインしているユーザーのリポジトリ。
 * @param viewerLogin gh でログインしているユーザーの名前。
 * @returns 候補。名前の順。
 */
export function repositoryCandidates(
  repositories: readonly GithubRepository[],
  viewerLogin: string,
): RepositoryCandidate[] {
  return repositories
    .filter(
      (repository) => judgeRepositoryAccess(repository, viewerLogin) === null,
    )
    .map((repository) => ({
      githubId: repository.githubId,
      fullName: repository.fullName,
      isPrivate: repository.isPrivate,
    }))
    .sort(compareFullNames);
}

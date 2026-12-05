import type { GhFailure } from "@/server/domain/gh-failure";
import type { GithubRepository } from "@/server/domain/repository-access";

/** GitHub への問い合わせの答え。問い合わせられなければ、失敗の種類を持つ。 */
export type GithubAnswer<T> =
  | { readonly ok: true; readonly value: T }
  | { readonly ok: false; readonly failure: GhFailure };

/**
 * ログインしているユーザーの名前と、そのユーザーのリポジトリ。
 *
 * `truncated` は、ページの数の上限に達して、読み切らずに止めたこと。
 */
export type ViewerRepositories = {
  readonly viewerLogin: string;
  readonly repositories: readonly GithubRepository[];
  readonly truncated: boolean;
};

/** ログインしているユーザーの名前と、引いたリポジトリ。見つからなければ `repository` は null。 */
export type FoundRepository = {
  readonly viewerLogin: string;
  readonly repository: GithubRepository | null;
};

/**
 * GitHub のリポジトリを問い合わせる。
 *
 * 認証は外の道具(`gh`)に任せ、ファクトリーは秘密の情報を持たない。
 * どの問い合わせも例外は投げず、問い合わせられなければ失敗の種類を返す。ネットワークを使うので、数秒かかることがある。
 */
export interface GithubRepositories {
  /** ログインしているユーザーが owner か、メンバーの組織が owner のリポジトリを、ページの数の上限まで返す。 */
  listViewerRepositories(): Promise<GithubAnswer<ViewerRepositories>>;

  /** GraphQL のノードの ID でリポジトリを引く。改名や移動をしても、同じリポジトリが返る。 */
  findById(githubId: string): Promise<GithubAnswer<FoundRepository>>;

  /** `owner/name` でリポジトリを引く。GitHub は、改名や移動の前の名前でも、移った先を返す。 */
  findByName(fullName: string): Promise<GithubAnswer<FoundRepository>>;
}

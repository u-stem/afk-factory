import type { GhFailure } from "@/server/domain/gh-failure";
import type { RepositoryDenial } from "@/server/domain/repository-access";

/**
 * リポジトリの登録と元に戻すが、受け付けられない理由。API の本文に、そのまま載る。
 *
 * 使ってはいけない理由(`RepositoryDenial`)、gh で問い合わせられなかった理由(`GhFailure`)、
 * 同じプロダクトに登録済みであること(`already_registered`)、
 * どれかのプロダクトの拡張リポジトリであること(`registered_as_extension`)のどれか。
 * 作業項目の `FieldError` とは分ける(`ProductFieldError` と同じ理由)。
 */
export type RepositoryFieldError = {
  readonly field: "repository";
  readonly code:
    | RepositoryDenial
    | GhFailure
    | "already_registered"
    | "registered_as_extension";
};

/**
 * 拡張リポジトリを結べない理由。API の本文に、そのまま載る。
 *
 * 使ってはいけない理由(`RepositoryDenial`)、gh で問い合わせられなかった理由(`GhFailure`)、
 * どれかのプロダクトの作業するリポジトリであること(`registered_as_work_repository`)のどれか。
 * 欄の名前は `extension` にする。作業するリポジトリの欄(`repository`)と、画面の欄を取り違えないため。
 */
export type ExtensionFieldError = {
  readonly field: "extension";
  readonly code: RepositoryDenial | GhFailure | "registered_as_work_repository";
};

/**
 * 新しく登録するリポジトリ。`fullName` は、GitHub が返した正式な表記。
 *
 * `githubId` は、GitHub のリポジトリの ID。null は、ID を持たない行(この列を足す前に登録した行と同じ形)を表す。
 * 確かめた結果は書かない。登録の直後に権限を外されても、着手の前の最初の確かめで気づくため。
 */
export type NewRepository = {
  readonly id: string;
  readonly productId: string;
  readonly fullName: string;
  readonly githubId: string | null;
  readonly createdAt: Date;
};

import { join } from "node:path";

import { isFullName } from "@/server/domain/repository-name";

/**
 * `owner/name` の形でないリポジトリの名前を伝える、誤りの文を作る。
 *
 * @param fullName 受け取った名前。
 * @returns 誤りの文。
 */
export function invalidRepositoryName(fullName: string): string {
  return `invalid repository name: ${fullName}`;
}

/**
 * リポジトリの bare の複製を置く場所を返す。
 *
 * git の ports と秘密の値の走査が、同じ場所を引くために使う。
 *
 * @param reposDir 複製を置くフォルダ。
 * @param fullName GitHub の `owner/name`。
 * @returns `<reposDir>/<owner>/<name>.git`。
 * @throws `owner/name` の形でなければ。
 */
export function cloneDir(reposDir: string, fullName: string): string {
  if (!isFullName(fullName)) throw new Error(invalidRepositoryName(fullName));
  return join(reposDir, `${fullName}.git`);
}

import {
  formatReleaseTag,
  highestReleaseTag,
  parseReleaseTag,
} from "@/server/domain/release-tag";

import { type Commit, nextVersion } from "./bump";
import { isShipped } from "./shipped";

/** 版を決めるために、git から読むもの。 */
export type ReleaseGit = {
  /** コミットを指しているタグの名前。 */
  readonly tagsAt: (sha: string) => Promise<readonly string[]>;
  /** コミットから、たどれるタグの名前。 */
  readonly reachableTags: (sha: string) => Promise<readonly string[]>;
  /** タグの後から、コミットまでのコミット(`<タグ>..<コミット>`)。マージも含める。 */
  readonly commitsAfter: (
    tag: string,
    sha: string,
  ) => Promise<readonly Commit[]>;
  /** タグとコミットの間で、中身が違うファイルのパス。消したファイルと、名前を変えたファイルの前と後も含める。 */
  readonly changedFiles: (
    tag: string,
    sha: string,
  ) => Promise<readonly string[]>;
  /** その名前のタグが、どのコミットにでもあるか。 */
  readonly tagExists: (name: string) => Promise<boolean>;
};

/** リリースの計画。`tag` が null なら、リリースを作らない。 */
export type ReleasePlan =
  | {
      /** リリースのタグの名前。 */
      readonly tag: string;
      /** このコミットが、すでにそのタグを持っているか。真なら、何も作らない。 */
      readonly tagged: boolean;
    }
  | {
      readonly tag: null;
      /** 比べた、前のリリースのタグ。 */
      readonly since: string;
    };

/**
 * コミットに付けるリリースの版を決める。
 *
 * - すでに版のタグがあるコミットは、そのタグをそのまま返す(何度流しても同じになる)
 * - 前の版は、たどれるタグのうち、版がいちばん大きいもの
 * - たどれるタグがなければ、`package.json` の版を前の版にし、履歴は読まない
 *   - 最初のリリースは、その版の patch を上げたものにする
 *   - 履歴ぜんぶを読んで、桁を決め直さないため
 * - 前の版があれば、そのタグの後のコミットから、上げる桁を決める(`nextVersion`)
 *   - 前のコミットではなく、前のタグから数える。あるコミットのリリースが作られなくても(新しい push が前の実行を取り消すため)、その変更は次のリリースに入るため
 * - 前のタグから、動いているサーバーと CLI が使うファイルが変わっていなければ、リリースを作らない(`isShipped`)
 *   - 作らなかった変更は、次のリリースの版と本文に入る。前のタグと比べるためである
 * - 決めた名前のタグが、別のコミットにすでにあれば、投げる
 *
 * @param git git から読むもの。
 * @param sha 版を決めるコミット。
 * @param packageVersion `package.json` の版。たどれるタグがないときだけ使う。
 * @returns タグの名前と、すでにタグがあるか。作らないときは、比べた前のタグ。
 */
export async function planRelease(
  git: ReleaseGit,
  sha: string,
  packageVersion: string,
): Promise<ReleasePlan> {
  const own = highestReleaseTag(await git.tagsAt(sha));
  if (own !== null) return { tag: own, tagged: true };
  const previousTag = highestReleaseTag(await git.reachableTags(sha));
  const previous = parseReleaseTag(previousTag ?? `v${packageVersion}`);
  if (previous === null) {
    throw new Error(
      `The version of package.json is not X.Y.Z: ${JSON.stringify(packageVersion)}`,
    );
  }
  if (
    previousTag !== null &&
    !(await git.changedFiles(previousTag, sha)).some(isShipped)
  ) {
    return { tag: null, since: previousTag };
  }
  const next =
    previousTag === null
      ? { ...previous, patch: previous.patch + 1 }
      : nextVersion(previous, await git.commitsAfter(previousTag, sha));
  const tag = formatReleaseTag(next);
  if (await git.tagExists(tag)) {
    throw new Error(
      `The tag ${tag} already exists on a commit other than ${sha}.`,
    );
  }
  return { tag, tagged: false };
}

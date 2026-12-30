import type { GitWorkspace } from "@/server/application/ports/git-workspace";
import { CONFIG_PATH, FORMER_CONFIG_PATH } from "@/server/domain/config-rules";

/**
 * コミットから、リポジトリの設定のファイルの文面を読む。
 *
 * 新しい名前のフォルダになければ、前の名前のフォルダから読む。
 * 初期設定のタスクが書いたものの確かめには使わない。新しい名前で書かせるためである。
 *
 * @param git 複製を読む `GitWorkspace`。先に `sync` してあること。
 * @param repository GitHub の `owner/name`。
 * @param sha 読む時点のコミット。
 * @returns 文面。どちらにもなければ undefined。
 */
export async function readConfigText(
  git: Pick<GitWorkspace, "readFile">,
  repository: string,
  sha: string,
): Promise<string | undefined> {
  return (
    (await git.readFile(repository, sha, CONFIG_PATH)) ??
    (await git.readFile(repository, sha, FORMER_CONFIG_PATH))
  );
}

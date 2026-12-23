/**
 * マージした後に残った元の Issue の見本を、偽の gh の置き場に書く。
 *
 * サーバーは、起動のときに、元の Issue の様子を GitHub で読み直す。置き場に Issue がないと、見本の状態が「確かめられない」に変わってしまう。
 * 閉じている途中の Issue は書かない。書くと、サーバーがすぐに閉じ終えて、途中の状態が見えないため。
 */

import { issuesPath } from "@tools/fakes/fake-gh";
import { LEFTOVER_ISSUE_ITEMS } from "@tools/showcase/seed";

const { closing: _closing, ...READABLE } = LEFTOVER_ISSUE_ITEMS;

/**
 * 開いたままの Issue を、リポジトリごとのファイルに書く。前に書いた Issue は、書いた時点の形に戻る。
 *
 * @param ghState 偽の gh の置き場。
 * @param omittedIds 置き場から外す Issue の ID。サーバーが Issue を読めない形を作るときに使う。
 */
export async function writeLeftoverIssues(
  ghState: string,
  omittedIds: readonly string[] = [],
): Promise<void> {
  const byRepository = Map.groupBy(
    Object.values(READABLE),
    (item) => item.repository,
  );
  for (const [repository, items] of byRepository) {
    const issues = items
      .map((item) => item.issue)
      .filter((issue) => !omittedIds.includes(issue.id));
    await Bun.write(
      issuesPath(ghState, repository),
      `${JSON.stringify({ issues })}\n`,
    );
  }
}

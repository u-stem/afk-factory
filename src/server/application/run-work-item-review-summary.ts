import { readCiLinks } from "@/server/application/held-ci-files";
import type { PreviousReview } from "@/server/application/ports/pull-request-review-store";
import type { RunFlow } from "@/server/application/run-work-item-flow";
import { ciFilePaths } from "@/server/application/run-work-item-publish";
import { scanContents } from "@/server/application/scan-contents";
import { scanTestFiles } from "@/server/application/scan-test-files";
import {
  type ChangeSummary,
  toChangeSummary,
} from "@/server/domain/change-summary";
import type { ReviewChanges } from "@/server/domain/pull-request-review";
import { reviewFlags } from "@/server/domain/review-flags";

/** レビューする変更の範囲を決める材料。 */
type ReviewRangeTarget = {
  /** PR の取り込み先のブランチの名前。GitHub が返さなかったときは null。 */
  readonly baseRefName: string | null;
  /** 複製を最新にしたときの、既定のブランチの名前。 */
  readonly defaultBranch: string;
  /** 複製を最新にしたときの、既定のブランチの先頭。 */
  readonly defaultSha: string;
  /** レビューする先頭のコミット。取り込み済みで、準備の間は動かない。 */
  readonly headSha: string;
  /** 既定のブランチの設定の `protectedPaths`。設定を読めなければ空。 */
  readonly protectedPaths: readonly string[];
};

/**
 * レビューする PR の差分の、変更の要約を作る。
 *
 * 記録するだけで、レビューの流れは変えない。範囲を決められないときと、読めなかったときは、要約を作らず、レビューはそのまま進める。
 * 読めなかったことは、ログに残す。レビューを失敗にも、一時停止にも、しない。
 * 止める合図が出ているときは、読めなかったことをログに残さない。止めた後の失敗は、利用者の操作の結果で、誤りではない。止めることは、呼ぶ側の `check` が受ける。
 *
 * 取り込み先が既定のブランチの PR だけを記録する。ほかのブランチの PR は、記録しない(undefined)。
 * 理由は、既定のブランチの先頭は、準備で複製を最新にしたときに読んであり、新しく待つことも、複製の参照を書き換えることもないため。
 * ほかのブランチの先頭を読むには、複製をもう一度最新にして、ほかの実行と同じ複製の参照を書き換える必要がある。
 * 複製の参照(`refs/remotes/origin/*`)は、残ったプロセスが書き換えられるので、読まない。
 * 既定のブランチの先頭は、複製を最新にした時のものなので、その後の数秒に進んだ分は含まない。
 *
 * 範囲は、既定のブランチの先頭と、レビューする先頭の、共通の祖先(merge base)から、レビューする先頭までである。
 * GitHub が PR の差分として見せる範囲と同じで、同じリポジトリのブランチの PR も、フォークの PR も、同じ手順で決める。
 * フォークの PR の先頭も、リポジトリの側の参照(`refs/pull/<番号>/head`)から複製に取り込んである(`fetchPullRequestHead`)ためである。
 *
 * 注意が必要な変更の印は、ほかの人の PR について分かることだけで決める。
 * - 当たりうる印は、ファイルの決め、CI のファイル、既定のブランチの設定の `protectedPaths` である
 * - テストを飛ばす書き方の印(`test_skipped`)は、差分のテストのファイルの blob を読んで決める(`scanTestFiles`)
 * - 差分を読む人に見えない変更の印(`hidden_characters`、`contents_unread`)は、差分の文と行の数から決める(`scanContents`)
 * - `closing_reference` と `unread_commits` は、決めない。コミットのメッセージを読まないため
 * 設定は、既定のブランチの先頭から読んだもの(PR の設定ではない)を使う。PR を書いた人が、印を減らせないため。
 *
 * 待つのは、複製のオブジェクトだけを読む git(`merge-base`、`diff`、シンボリックリンクの一覧)である。ネットワークには出ない。
 *
 * 範囲と、その差分のファイルを決めたら、要約を作る前に `onChanges` に渡す。要約の残りが読めなくても、範囲は渡る。
 * 準備が、PR の差分を、GitHub に問い合わせずにエージェントへ返すため、記録に書く(`ReviewChanges`)。
 *
 * @param flow 実行の流れ。
 * @param target 範囲を決める材料。
 * @param onChanges 範囲を決めたときに、範囲を受け取る。省くと、渡さない。
 * @returns 変更の要約。範囲を決められないか、読めなければ undefined。
 */
export async function readReviewChangeSummary(
  flow: Pick<RunFlow, "deps" | "run" | "stop">,
  target: ReviewRangeTarget,
  onChanges: (changes: ReviewChanges) => void = () => {},
): Promise<ChangeSummary | undefined> {
  const { deps, run, stop } = flow;
  const { baseRefName, headSha } = target;
  if (baseRefName !== target.defaultBranch) return undefined;
  try {
    const mergeBase = await deps.git.mergeBase(
      run.repository,
      target.defaultSha,
      headSha,
    );
    if (mergeBase === undefined) return undefined;
    // 差分の項目は、変わったファイルの mode も持つので、印を決める変更の一覧にも使う。大きさと印が、同じ差分から決まる。
    const diff = await deps.git.treeDiff(run.repository, mergeBase, headSha);
    onChanges({ base: mergeBase, files: diff.map((entry) => entry.path) });
    const links = await readCiLinks(
      deps.git,
      run.repository,
      mergeBase,
      mergeBase,
    );
    const flags = reviewFlags(
      diff,
      target.protectedPaths,
      ciFilePaths(diff, links),
      { references: [], unread: [] },
      await scanTestFiles(deps, run.repository, diff),
      await scanContents(
        deps,
        run.repository,
        { from: mergeBase, to: headSha },
        { changes: diff, counted: diff },
      ),
    );
    return toChangeSummary(diff, flags);
  } catch (error) {
    if (!stop.signal.aborted) {
      deps.logError(
        `Failed to read the change summary of review run ${run.id}:`,
        error,
      );
    }
    return undefined;
  }
}

/**
 * 修正の後の再レビューに渡す、変わったファイルのパスを読む。
 *
 * 前のレビューがレビューした先頭から、今の先頭までの、木の差分のうち、今の PR の変更の範囲か、前のレビューの変更の範囲にあるものである。複製のオブジェクトだけを読み、ネットワークには出ない。
 * 範囲で絞るのは、間に衝突の解消のマージが挟まると、PR と関係のない既定のブランチの変更が、差分に混ざるため。
 * 前のレビューの範囲も見るのは、修正が既定のブランチと同じ中身に戻したファイルと、PR が足したのに修正が消したファイルが、今の範囲から外れるため。
 * どちらかの範囲がなければ、絞らない。変わったファイルの漏れを、余分なファイルの混入よりも避けるため。
 * 前のコミットが複製になくなっているとき(履歴の書き換え)と、読めなかったときは、null を返す。再レビューは、一覧なしで頼む。
 * 読めなかったことは、ログに残す。レビューを失敗にも、一時停止にも、しない。止める合図が出ているときは、ログに残さない。
 *
 * @param flow 実行の流れ。
 * @param previous 前のレビュー。先頭のコミットと変更の範囲は、ファクトリーの記録から取る。
 * @param to 今レビューする先頭のコミット。
 * @param changes 準備で決めた、今の PR の変更の範囲。決められなかったときは null。
 * @returns 変わったファイルのパス。差分の順(パスの名前の順)。読めなければ null。
 */
export async function readChangedFiles(
  flow: Pick<RunFlow, "deps" | "run" | "stop">,
  previous: Pick<PreviousReview, "headSha" | "changes">,
  to: string,
  changes: ReviewChanges | null,
): Promise<readonly string[] | null> {
  const { deps, run, stop } = flow;
  try {
    const diff = await deps.git.treeDiff(run.repository, previous.headSha, to);
    const paths = diff.map((entry) => entry.path);
    if (changes === null || previous.changes === null) return paths;
    const inRange = new Set([...changes.files, ...previous.changes.files]);
    return paths.filter((path) => inRange.has(path));
  } catch (error) {
    if (!stop.signal.aborted) {
      deps.logError(
        `Failed to read the files changed since the previous review of review run ${run.id}:`,
        error,
      );
    }
    return null;
  }
}

/**
 * 変更の要約を、実行に書く。
 *
 * 記録するだけなので、書けなかったときは、ログに残し、レビューはそのまま進める。
 *
 * @param flow 実行の流れ。
 * @param summary 書く要約。
 */
export function writeReviewChangeSummary(
  flow: Pick<RunFlow, "deps" | "run">,
  summary: ChangeSummary,
): void {
  const { deps, run } = flow;
  try {
    deps.runs.update(run.id, { changeSummary: summary });
  } catch (error) {
    deps.logError(
      `Failed to write the change summary of review run ${run.id}:`,
      error,
    );
  }
}

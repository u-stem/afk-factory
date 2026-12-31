import type { Factory } from "@/client/features/factory/api/factory-api";

/** 作業が進んでいる間に、ファクトリーの状態を読み直す間隔(ミリ秒)。 */
export const LIVE_POLLING_INTERVAL_MS = 5 * 1000;

/**
 * 前の内容を出している状態(読み直しの失敗)が、この時間より長く続いたときだけ、ファクトリーの知らせに出す。
 *
 * 5秒ごとの読み直しが1回だけ失敗し、次で成功したときに、知らせが出入りして、画面全体が知らせの高さだけ下がって戻るのを防ぐ。
 * 短い間隔(`LIVE_POLLING_INTERVAL_MS`)に、要求の遅れの余裕(3秒)を足した値にする。間隔より短いと、次の読み直しの前に出てしまう。
 * 失敗の回数ではなく時間で決める。読み直しの間隔が変わっても、「出すまでに待つ長さ」が変わらないため。
 * 長い間隔(`REVIEW_POLLING_INTERVAL_MS`)のときも、同じ値を使う。失敗した後は、次の読み直しまで前の内容が残るので、この時間を過ぎたら知らせる。
 */
export const STALE_NOTICE_DELAY_MS = LIVE_POLLING_INTERVAL_MS + 3 * 1000;

/**
 * PR の確認を待つタスクか、時刻を待つ点検だけが理由のときに、ファクトリーの状態を読み直す間隔(ミリ秒)。
 *
 * 確認待ちの状態が変わるのは、サーバーが PR を取り込むときだけで、その間隔は1分である(`PULL_REQUEST_INTERVAL_MS`)。
 * 取り込みの間隔より短い15秒ごとに読み直すので、取り込みの結果は、取り込みの後の15秒以内に出る。
 * 1回の読み直しは、手元のサーバーへの要求が1つで、GitHub には問い合わせない。
 */
export const REVIEW_POLLING_INTERVAL_MS = 15 * 1000;

// ファクトリーの状態の中に、短い間隔で読み直す理由があるか。
function changesSoon(factory: Factory): boolean {
  return (
    factory.settings.autoRun ||
    factory.running ||
    factory.pausedCount > 0 ||
    factory.inputQueuedCount > 0 ||
    factory.configsUnread ||
    factory.hold !== null ||
    factory.away !== null ||
    factory.scheduledChecks === "running" ||
    factory.githubIntake.issues.reading ||
    factory.githubIntake.pullRequests.reading ||
    factory.update.kind === "checking" ||
    factory.update.kind === "waiting" ||
    factory.update.kind === "updating"
  );
}

/**
 * ファクトリーの状態を読み直す間隔を決める。ファクトリーが読めていなければ読み直さない。
 *
 * 自動進行が入っているか、実行が進んでいるか、一時停止のタスクがあるか、
 * 人が答えて、続きの実行の枠を待っている入力待ちの止まりがあるか(`inputQueuedCount`)、
 * 設定のファイルをまだ読んでいないリポジトリがある(`configsUnread`。サーバーが一定の間で偽にする)ときは、
 * 画面の外で状態がすぐ変わりうるので、短い間隔で読み直す。
 * 新しい作業の開始を止めている間(`hold`)も、短い間隔で読み直す。期限が来て解けたことを、すぐ知らせから消すため。
 * 新しいリリースを確かめている間(`update` が `checking`)も、短い間隔で読み直す。設定の「バージョン」の行を、結果が出たときに出すため。
 * ラベルを付けた Issue と PR を読んでいる間(`githubIntake` の `reading`)も、短い間隔で読み直す。読み終えた時刻と、足されたタスクを、すぐ出すため。
 * 離席中(`away`)も、短い間隔で読み直す。幕の件数を、離れている間の動きに合わせるためと、ほかのタブが始めた離席と終えた離席を、すぐ映すためである。
 * 点検を流している間(`scheduledChecks` が `running`)も、短い間隔で読み直す。結果を、終わってすぐ出すため。
 * 見張りが諦めれば、読み直しは終わる(docs/development/release.md の「新しい版の見張り」)。
 * 更新を予約している間(`waiting`)と、更新している間(`updating`)も、短い間隔で読み直す。
 * 進み具合を出すためと、更新でサーバーが止まった間に、戻ったことをすぐ知るためである。
 * サーバーが答えない間も、最後に読めた状態がこれなら、読み直しを続ける。
 * すぐ変わるタスクの詳細を開いている間(`itemSettling`)も、短い間隔で読み直す。元の Issue を閉じ終えたことを、すぐ知らせから消すためと、入力待ちの要点を、できたらすぐ出すためである。
 * 前に読めた内容を出している間(`stale`)も、短い間隔で読み直す。サーバーが戻ったら、すぐ今の内容に替えるため。
 * 確認待ちのタスクだけがあるときは、PR の取り込みを待つだけなので、長い間隔で読み直す。
 * 入にした点検があるときも、長い間隔で読み直す。ほかに何も動いていなくても、点検が止まったことの知らせを出すため。
 *
 * @param factory ルートの loader が読んだファクトリーの状態。一度も読めていなければ null。
 * @param screen 出している画面の側の、読み直す理由。
 *   `itemSettling` は、開いている詳細のタスクが、すぐ変わるか(`settlesSoon`)。`stale` は、前に読めた内容のままか(`useStaleData`)。
 * @returns 読み直す間隔(ミリ秒)。読み直さないなら null。
 */
export function livePollingInterval(
  factory: Factory | null,
  screen: { readonly itemSettling: boolean; readonly stale: boolean },
): number | null {
  if (factory === null) return null;
  if (screen.itemSettling || screen.stale || changesSoon(factory)) {
    return LIVE_POLLING_INTERVAL_MS;
  }
  if (factory.inReviewCount > 0 || factory.scheduledChecks === "waiting") {
    return REVIEW_POLLING_INTERVAL_MS;
  }
  return null;
}

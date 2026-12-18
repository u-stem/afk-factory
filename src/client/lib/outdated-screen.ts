/**
 * 開いている画面が、動いているサーバーより古いかを決める規則。DOM には触らない。
 *
 * サーバーの版が変わると、開いたままの画面は、前の版の画面のコードで、新しいサーバーと話し続ける。
 * 画面は、最初に読めたサーバーの版を覚え、あとで違う版を読んだら、古いとみなす(`trackScreenVersion`)。
 * 古い画面は、人の手を止めない間だけ、自分で読み込み直す(`reloadPlan`)。
 */

/**
 * タブが見えているとき、古い画面が自分で読み込み直すまでに、人が何も触らずにいる長さ(ミリ秒)。
 * 手を止めている間に替わって、読んでいる途中の画面が消えないよう、長めにとる。
 */
export const OUTDATED_IDLE_MS = 60 * 1000;

/**
 * 自分で読み込み直す間隔の下限(ミリ秒)。サーバーの版が行き来しても、画面が読み込み直しを繰り返さないための歯止め。
 * 歯止めに止められたときも、画面は古いままなので、知らせは残り、手で読み込み直せる。
 */
export const AUTO_RELOAD_GAP_MS = 30 * 1000;

/** 画面が覚えている版と、今のサーバーの版を比べた結果。 */
export type ScreenVersion = {
  /** 画面が覚えている版(サーバーのコミット)。まだ覚えていなければ null。 */
  readonly baseline: string | null;
  /** 画面が、サーバーより古いか。 */
  readonly outdated: boolean;
};

/**
 * 画面が覚えている版と、今読めたサーバーの版を比べる。
 *
 * 版の印は、サーバーのコミットにする。タグだけでは、タグのない間の更新を見分けられないため。
 * 読めていない間(サーバーを起こし直している最中など)は、現在が null になるだけで、古いとはみなさない。
 * 覚えている版がまだなければ、最初に読めたコミットを覚える。
 * 最初に読めたときにコミットが分からなかった画面も、あとで読めたコミットを覚える。比べる相手がなく、古いと決められないため。
 *
 * @param baseline 画面が覚えている版。まだ覚えていなければ null。
 * @param current 今読めているサーバーのコミット。読めていないか、サーバーが知らなければ null。
 * @returns 次に覚える版と、古いか。
 */
export function trackScreenVersion(
  baseline: string | null,
  current: string | null,
): ScreenVersion {
  if (baseline === null) return { baseline: current, outdated: false };
  return {
    baseline,
    outdated: current !== null && current !== baseline,
  };
}

/** 自分で読み込み直してよいかを決めるための、画面と人の様子。 */
export type ReloadState = {
  /** 画面が、サーバーより古いか。 */
  readonly outdated: boolean;
  /** タブが隠れているか。 */
  readonly hidden: boolean;
  /** ダイアログ、シート、ポップオーバー、選択欄、メニュー、コマンドパレットのどれかが開いているか。 */
  readonly overlayOpen: boolean;
  /** 文字を入れる欄が、フォーカスを持っているか。 */
  readonly editing: boolean;
  /** 人が入れた文字を、まだ保存していない欄があるか。 */
  readonly dirty: boolean;
  /** 人が最後に触ってから(ポインターかキー)、経った時間(ミリ秒)。 */
  readonly idleMs: number;
};

/**
 * 古い画面が、今、自分で読み込み直すかを決める。
 *
 * 人の入力を失わせる状態と、人を遮る状態では、読み込み直さない。
 * 開いているもの、入力中の欄、保存していない文字がそれである。
 * それらがなければ、隠れたタブはすぐに読み込み直す。見えているタブは、人が `OUTDATED_IDLE_MS` 触らずにいたら読み込み直す。
 *
 * @param state 画面と人の様子。
 * @returns 読み込み直すなら "reload"。待つなら "wait"。
 */
export function reloadPlan(state: ReloadState): "reload" | "wait" {
  if (!state.outdated) return "wait";
  if (state.overlayOpen || state.editing || state.dirty) return "wait";
  if (state.hidden) return "reload";
  return state.idleMs >= OUTDATED_IDLE_MS ? "reload" : "wait";
}

/**
 * 自分で読み込み直してよいかを、前に読み込み直した時刻から決める。手で押した読み込み直しには使わない。
 *
 * 時計が戻ったときは、間隔を測れないので、読み込み直さない。
 *
 * @param lastAt 前に自分で読み込み直した時刻(エポックからのミリ秒)。なければ null。
 * @param now 今の時刻(エポックからのミリ秒)。
 */
export function mayReloadAutomatically(
  lastAt: number | null,
  now: number,
): boolean {
  return lastAt === null || now - lastAt >= AUTO_RELOAD_GAP_MS;
}

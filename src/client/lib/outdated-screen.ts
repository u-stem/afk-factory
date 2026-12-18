import { ACTIVITY_WINDOW_MS } from "@/client/lib/notification-activity";

/**
 * 開いている画面が、動いているサーバーより古いかを決める規則。DOM には触らない。
 *
 * サーバーの版が変わると、開いたままの画面は、前の版の画面のコードで、新しいサーバーと話し続ける。
 * 画面は、最初に読めたサーバーの版を覚え、あとで違う版を読んだら、古いとみなす(`trackScreenVersion`)。
 * 古い画面は、人の手を止めない間だけ、自分で読み込み直す(`reloadPlan`)。
 * 読み込み直しの回数は、数えて制限する(`planAutoReload`)。
 *
 * 時間と回数の値は、このファイルと `ACTIVITY_WINDOW_MS` だけが持つ。
 * 見えているタブが、人が触らずにいるのを待つ長さは、通知が「人が画面を見ている」とみなす長さと同じ(`ACTIVITY_WINDOW_MS`)。
 * どちらも、最後の入力から何も触らなければ、人が離れたとみなす長さだからである。
 */

/**
 * 隠れたタブでも、最後に触ってから、これだけ待つ(ミリ秒)。
 * 保存や送信のボタンを押した直後に別のタブへ移っても、要求が出る前に、画面を捨てないため。
 */
export const HIDDEN_GRACE_MS = 10 * 1000;

/**
 * 隠れていたタブが見える状態に戻ってから、「戻った直後」として扱う長さ(ミリ秒)。
 * 戻った直後に、画面が古いと分かれば、待たずに読み込み直す。戻った人の手は、まだ何も始めていないため。
 * 戻ったときの版の確かめが終わるまでの間を、覆う長さにする。
 */
export const ARRIVAL_WINDOW_MS = 3 * 1000;

/**
 * 自分で読み込み直す間隔の下限(ミリ秒)。サーバーの版が行き来しても、画面が読み込み直しを繰り返さないための歯止め。
 * 歯止めに止められたときも、画面は古いままなので、知らせは残り、手で読み込み直せる。
 */
export const AUTO_RELOAD_GAP_MS = 30 * 1000;

/** 自分で読み込み直せる回数の上限。`AUTO_RELOAD_CAP_WINDOW_MS` の間にこの回数を超えて、また古いと分かったら、このタブでは自分で読み込み直すのをやめる。 */
export const AUTO_RELOAD_CAP = 3;

/** `AUTO_RELOAD_CAP` を数える期間(ミリ秒)。 */
export const AUTO_RELOAD_CAP_WINDOW_MS = 10 * 60 * 1000;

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
  /** 隠れていたタブが、見える状態に戻った直後か(`ARRIVAL_WINDOW_MS`)。 */
  readonly justArrived: boolean;
  /** ダイアログ、シート、ポップオーバー、選択欄、メニュー、コマンドパレットのどれかが開いているか。 */
  readonly overlayOpen: boolean;
  /** 文字を入れる欄が、フォーカスを持っているか。 */
  readonly editing: boolean;
  /** 文字を選んでいる最中か。読んでいる文や、写そうとしている文を、失わないため。 */
  readonly selecting: boolean;
  /** 人が入れた文字か、変えた選択が、まだ残っているか。 */
  readonly dirty: boolean;
  /** 人が最後に触ってから経った時間(ミリ秒)。 */
  readonly idleMs: number;
};

/**
 * 古い画面が、今、自分で読み込み直すかを決める。
 *
 * 人の入力を失わせる状態と、人を遮る状態では、読み込み直さない。
 * 開いているもの、入力中の欄、選んでいる文字、保存していない入力がそれである。
 * それらがなければ、次の順で決める。
 * 隠れたタブは、最後に触ってから `HIDDEN_GRACE_MS` が経っていれば読み込み直す。
 * 隠れていたタブが戻った直後は、すぐ読み込み直す。
 * 見えているタブは、人が `ACTIVITY_WINDOW_MS` 触らずにいたら読み込み直す。
 *
 * @param state 画面と人の様子。
 * @returns 読み込み直すなら "reload"。待つなら "wait"。
 */
export function reloadPlan(state: ReloadState): "reload" | "wait" {
  if (!state.outdated) return "wait";
  if (state.overlayOpen || state.editing || state.selecting || state.dirty) {
    return "wait";
  }
  if (state.hidden) return state.idleMs >= HIDDEN_GRACE_MS ? "reload" : "wait";
  if (state.justArrived) return "reload";
  return state.idleMs >= ACTIVITY_WINDOW_MS ? "reload" : "wait";
}

/** 自分で読み込み直した記録。タブごとに残す。 */
export type AutoReloadRecord = {
  /** 自分で読み込み直した時刻(エポックからのミリ秒)。古いものは捨てる。 */
  readonly times: readonly number[];
  /** 回数の上限に達して、このタブでは自分で読み込み直すのをやめたか。 */
  readonly stopped: boolean;
};

/** まだ一度も、自分で読み込み直していない記録。 */
export const NO_AUTO_RELOADS: AutoReloadRecord = { times: [], stopped: false };

/**
 * 自分で読み込み直してよいかを、記録から決める。手で押した読み込み直しには使わない。
 *
 * 次のどれかのときは、読み込み直さない。
 * 上限に達してやめている。期間内の回数が上限に達している(この呼び出しで、やめる記録にする)。
 * 前の読み込み直しから `AUTO_RELOAD_GAP_MS` が経っていない。
 * 時計が戻ったときは、間隔を測れないので、読み込み直さない。
 *
 * @param record 前までの記録。
 * @param now 今の時刻(エポックからのミリ秒)。
 * @returns 読み込み直してよいかと、残す記録。読み込み直すなら、今の時刻を足した記録になる。
 */
export function planAutoReload(
  record: AutoReloadRecord,
  now: number,
): { readonly allowed: boolean; readonly next: AutoReloadRecord } {
  if (record.stopped) return { allowed: false, next: record };
  const recent = record.times.filter(
    (time) => now - time < AUTO_RELOAD_CAP_WINDOW_MS,
  );
  if (recent.length >= AUTO_RELOAD_CAP) {
    return { allowed: false, next: { times: recent, stopped: true } };
  }
  if (recent.some((time) => now - time < AUTO_RELOAD_GAP_MS)) {
    return { allowed: false, next: { times: recent, stopped: false } };
  }
  return {
    allowed: true,
    next: { times: [...recent, now], stopped: false },
  };
}

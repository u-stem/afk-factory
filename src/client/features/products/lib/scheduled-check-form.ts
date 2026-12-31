import type {
  RunScheduledCheckFailure,
  SaveScheduledCheckFailure,
  ScheduledCheckRow,
  ScheduledCheckSchedule,
} from "@/client/features/products/api/products-api";
import { PRODUCT_NOT_FOUND_MESSAGE } from "@/client/features/products/lib/product-errors";
import { recheckFailureMessage } from "@/client/features/products/lib/repository-blocker-text";
import { connectionFailureMessage } from "@/client/lib/form-errors";

/** 間隔の選択肢。 */
export const CADENCE_OPTIONS = [
  { value: "daily", label: "毎日" },
  { value: "weekly", label: "毎週" },
  { value: "monthly", label: "毎月" },
] as const satisfies readonly {
  readonly value: ScheduledCheckSchedule["cadence"];
  readonly label: string;
}[];

/**
 * 点検の設定の窓の、入力の値。
 *
 * 曜日と日は、間隔を替えても残す。間隔を戻したときに、選び直さなくてよいようにするため。
 */
export type ScheduledCheckDraft = {
  readonly cadence: ScheduledCheckSchedule["cadence"];
  readonly weekday: number;
  readonly monthDay: number;
  /** `HH:MM`。時刻の欄が空なら、空の文字。 */
  readonly time: string;
  readonly passGhLogin: boolean;
};

// 時刻の欄の値(`HH:MM`)にする。
function timeOf(minuteOfDay: number): string {
  const two = (value: number) => String(value).padStart(2, "0");
  return `${two(Math.floor(minuteOfDay / 60))}:${two(minuteOfDay % 60)}`;
}

/**
 * 設定の窓を開いたときの、入力の値を作る。
 *
 * @param setting 今の設定。まだ設定していなければ null。
 * @returns 今の設定の値。設定していなければ、GitHub の認証情報を渡さない、毎週月曜 9:00。
 */
export function scheduledCheckDraftOf(
  setting: ScheduledCheckRow["setting"],
): ScheduledCheckDraft {
  const initial = { weekday: 1, monthDay: 1 };
  if (setting === null) {
    return {
      ...initial,
      cadence: "weekly",
      time: "09:00",
      passGhLogin: false,
    };
  }
  const { minuteOfDay, ...schedule } = setting.schedule;
  return {
    ...initial,
    ...schedule,
    time: timeOf(minuteOfDay),
    passGhLogin: setting.passGhLogin,
  };
}

/**
 * 開いてから、入力を変えたか。閉じると消える書きかけがあるかに使う。
 *
 * @param draft 入力の値。
 * @param setting 今の設定。まだ設定していなければ null。
 */
export function isScheduledCheckDraftChanged(
  draft: ScheduledCheckDraft,
  setting: ScheduledCheckRow["setting"],
): boolean {
  const initial = scheduledCheckDraftOf(setting);
  return (
    draft.cadence !== initial.cadence ||
    draft.weekday !== initial.weekday ||
    draft.monthDay !== initial.monthDay ||
    draft.time !== initial.time ||
    draft.passGhLogin !== initial.passGhLogin
  );
}

/**
 * 入力の値から、保存する間隔と時刻を作る。
 *
 * @param draft 入力の値。
 * @returns 間隔と時刻。時刻が空か、読めなければ undefined。
 */
export function scheduleOfDraft(
  draft: ScheduledCheckDraft,
): ScheduledCheckSchedule | undefined {
  const [, hours, minutes] = /^(\d{2}):(\d{2})$/.exec(draft.time) ?? [];
  if (hours === undefined || minutes === undefined) return undefined;
  const minuteOfDay = Number(hours) * 60 + Number(minutes);
  switch (draft.cadence) {
    case "daily":
      return { cadence: "daily", minuteOfDay };
    case "weekly":
      return { cadence: "weekly", weekday: draft.weekday, minuteOfDay };
    case "monthly":
      return { cadence: "monthly", monthDay: draft.monthDay, minuteOfDay };
  }
}

/** 時刻が空のときに、欄の下に出す文。 */
export const TIME_REQUIRED_MESSAGE = "時刻を入力してください";

// 保存を断られた理由の文。
const REFUSED_MESSAGES = {
  invalid: "入力の形式が正しくありません",
  not_found: PRODUCT_NOT_FOUND_MESSAGE,
  command_changed:
    "設定ファイルのコマンドが変わりました。今のコマンドを確認してから、もう一度保存してください。",
  not_in_config: "この点検は設定ファイルにありません",
  config_unreadable:
    "設定ファイルを読み取れないので、保存できません。リポジトリの状態を確認してください。",
  scheduled_elsewhere:
    "同じリポジトリの同じ点検が、ほかのプロダクトで有効になっています。先にそちらを無効にしてください。",
} as const;

/**
 * 設定を保存できなかった理由の文。
 *
 * @param failure 保存の API の失敗。
 * @returns 保存の操作の近くに出す日本語の文。
 */
export function saveScheduledCheckFailureMessage(
  failure: SaveScheduledCheckFailure,
): string {
  switch (failure.reason) {
    case "gh":
    case "network":
    case "server":
      return recheckFailureMessage(failure);
    default:
      return REFUSED_MESSAGES[failure.reason];
  }
}

// 「今すぐ点検」を断られた理由の文。
const RUN_REFUSED_MESSAGES = {
  not_found: "この点検の設定は削除されています",
  not_scheduled: "この点検は無効になっています。有効にすると点検できます。",
  command_changed:
    "設定ファイルのコマンドが変わりました。承認すると点検できます。",
  not_in_config: REFUSED_MESSAGES.not_in_config,
  config_unreadable:
    "設定ファイルを読み取れないので、点検できません。リポジトリの状態を確認してください。",
  previous_item_open:
    "前回追加したタスクが終了していないので、点検できません。完了か中止にすると点検できます。",
} as const;

/**
 * 「今すぐ点検」を始められなかった理由の文。
 *
 * @param reason 断られた理由。
 * @returns トーストに出す日本語の文。
 */
export function runScheduledCheckFailureMessage(
  reason: RunScheduledCheckFailure["reason"],
): string {
  return reason === "network" || reason === "server"
    ? connectionFailureMessage(reason)
    : RUN_REFUSED_MESSAGES[reason];
}

/**
 * 設定の保存の失敗を、同じ値のままやり直せるか。
 *
 * gh で問い合わせられなかったときは、やり直せば通ることがある。
 * 断られたときは、ファイルかほかの設定が変わっているので、やり直しても通らない。今の行を読み直して見せる。
 *
 * @param reason 失敗の理由。
 */
export function canRetryScheduledCheckSave(
  reason: SaveScheduledCheckFailure["reason"],
): boolean {
  return reason === "gh" || reason === "network" || reason === "server";
}

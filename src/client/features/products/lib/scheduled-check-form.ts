import type {
  SaveScheduledCheckFailure,
  ScheduledCheckRow,
  ScheduledCheckSchedule,
} from "@/client/features/products/api/products-api";
import { PRODUCT_NOT_FOUND_MESSAGE } from "@/client/features/products/lib/product-errors";
import { recheckFailureMessage } from "@/client/features/products/lib/repository-blocker-text";
import { scheduleText } from "@/shared/scheduled-check-text";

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
 * 定期の確認のダイアログの、入力の値。
 *
 * 曜日と日は、間隔を替えても残す。間隔を戻したときに、選び直さなくてよいようにするため。
 */
export type ScheduledCheckDraft = {
  readonly enabled: boolean;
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
 * ダイアログを開いたときの、入力の値を作る。
 *
 * @param setting 今の流し方。まだ決めていなければ null。
 * @returns 今の流し方の値。決めていなければ、流さず、gh のログインを渡さない、毎週月曜 9:00。
 */
export function scheduledCheckDraftOf(
  setting: ScheduledCheckRow["setting"],
): ScheduledCheckDraft {
  const initial = { weekday: 1, monthDay: 1 };
  if (setting === null) {
    return {
      ...initial,
      enabled: false,
      cadence: "weekly",
      time: "09:00",
      passGhLogin: false,
    };
  }
  const { minuteOfDay, ...schedule } = setting.schedule;
  return {
    ...initial,
    ...schedule,
    enabled: setting.enabled,
    time: timeOf(minuteOfDay),
    passGhLogin: setting.passGhLogin,
  };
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
export const TIME_REQUIRED_MESSAGE = "時刻を入力してください。";

// 保存を断られた理由の文。
const REFUSED_MESSAGES = {
  invalid: "入力の形式が正しくありません。",
  not_found: PRODUCT_NOT_FOUND_MESSAGE,
  command_changed:
    "設定のファイルのコマンドが変わっています。今のコマンドを確かめてから、もう一度保存してください。",
  not_in_config: "この確認は、設定のファイルにありません。",
  config_unreadable:
    "設定のファイルを読めないので、保存できません。リポジトリの状態を確かめてください。",
  scheduled_elsewhere:
    "同じリポジトリの同じ確認を、ほかのプロダクトで流す設定にしています。先にそちらを切にしてください。",
} as const;

/**
 * 流し方を保存できなかった理由の文。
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

/**
 * 流し方の保存の失敗を、同じ値のままやり直せるか。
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

// 流し方を使えない状態の文。設定が使えるときと、認め直しを待つときは、別の表示にする。
const STATE_TEXTS = {
  unset: "まだ設定していません",
  not_in_config: "設定のファイルにありません",
  config_unread: "設定のファイルをまだ読んでいません",
  config_unreadable: "設定のファイルがないか、読めません",
  config_invalid: "設定のファイルの形が正しくないので流れません",
} as const satisfies Partial<Record<ScheduledCheckRow["state"], string>>;

/**
 * 定期の確認の行の、今の状態を言う1つの文。行の下の小さな文と、行の読み上げの説明に使う。
 *
 * @param row 行の状態と、流し方。
 */
export function scheduledCheckStateText(
  row: Pick<ScheduledCheckRow, "state" | "setting">,
): string {
  if (row.state === "command_changed") return COMMAND_CHANGED_TITLE;
  if (row.state !== "ready") return STATE_TEXTS[row.state];
  if (row.setting === null) return STATE_TEXTS.unset;
  return scheduledCheckSettingText(row.setting);
}

/**
 * 人が決めた流し方の文。
 *
 * @param setting 流し方。
 * @returns 「入（毎月31日 7:30）、gh のログインを渡します」など。gh のログインを渡さないときは、言わない。
 */
export function scheduledCheckSettingText(
  setting: NonNullable<ScheduledCheckRow["setting"]>,
): string {
  const { enabled, schedule, passGhLogin } = setting;
  const parts = [
    `${enabled ? "入" : "切"}（${scheduleText(schedule)}）`,
    ...(passGhLogin ? ["gh のログインを渡します"] : []),
  ];
  return parts.join("、");
}

/** 認めたコマンドと、今のコマンドが違うときの、帯の見出し。 */
export const COMMAND_CHANGED_TITLE =
  "コマンドが変わったので、認めるまで流れません";

/**
 * 行を見分ける鍵。行の `key` と、フォーカスを移す目印に使う。
 *
 * @param row 行のリポジトリと、確認の名前。
 */
export function scheduledCheckKey(
  row: Pick<ScheduledCheckRow, "repository" | "name">,
): string {
  return `${row.repository.id} ${row.name ?? ""}`;
}

/**
 * 定期の確認の行の、対象の名前。読み上げで、行とボタンを見分けるのに使う。
 *
 * @param row 行のリポジトリと、確認の名前。
 * @returns 「名前（owner/name）」。名前がない行(ファイルを読めないリポジトリ)は、リポジトリの名前だけ。
 */
export function scheduledCheckSubject(
  row: Pick<ScheduledCheckRow, "repository" | "name">,
): string {
  const { fullName } = row.repository;
  return row.name === null ? fullName : `${row.name}（${fullName}）`;
}

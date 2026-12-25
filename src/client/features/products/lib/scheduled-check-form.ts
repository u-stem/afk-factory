import type {
  ProductScheduledCheckRow,
  RunScheduledCheckFailure,
  SaveScheduledCheckFailure,
  ScheduledCheckRow,
  ScheduledCheckSchedule,
} from "@/client/features/products/api/products-api";
import { PRODUCT_NOT_FOUND_MESSAGE } from "@/client/features/products/lib/product-errors";
import { recheckFailureMessage } from "@/client/features/products/lib/repository-blocker-text";
import { connectionFailureMessage } from "@/client/lib/form-errors";
import { formatDateTime, formatReleaseTime } from "@/shared/date-format";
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

// すぐに流す頼みを断られた理由の文。
const RUN_REFUSED_MESSAGES = {
  not_found: "この定期の確認の設定は、もうありません。",
  not_scheduled: "この確認は切になっています。入にすると流せます。",
  command_changed:
    "設定のファイルのコマンドが変わっています。新しいコマンドを認めると流せます。",
  not_in_config: REFUSED_MESSAGES.not_in_config,
  config_unreadable:
    "設定のファイルを読めないので、流せません。リポジトリの状態を確かめてください。",
  previous_item_open:
    "前に足した作業項目が終わっていないので、流せません。完了か中止にすると流せます。",
} as const;

/**
 * 定期の確認を、すぐに流せなかった理由の文。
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
 * 定期の確認の行の、今の状態を言う1つの文。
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

/** 認めたコマンドと、今のコマンドが違うときの、帯の見出し。 */
export const COMMAND_CHANGED_TITLE =
  "コマンドが変わったので、認めるまで流れません";

type Block = NonNullable<NonNullable<ScheduledCheckRow["progress"]>["block"]>;

// 人に知らせている理由の文。ファイルの状態と同じ理由は、同じ文にする。
const BLOCK_TEXTS = {
  command_changed: COMMAND_CHANGED_TITLE,
  config_invalid: STATE_TEXTS.config_invalid,
  cannot_run: "確認を動かせませんでした",
  unverified: "つながらないなどで、確かめられていません",
} as const satisfies Record<Block, string>;

// ファイルは直ったが、見張りがまだ知らせを消していない間の文。
const CONFIG_FIXED_TEXT =
  "設定のファイルは直っています。まもなく知らせが消えます";

/**
 * 人が動かないと、流れないか、結果を出せない確認の、その理由の文。
 *
 * ファイルの状態を先に見る。人に知らせている理由は、次に流す時刻まで残ることがあり、今の状態より古いことがあるため。
 * 切の確認は、流れなくてよいので、理由があっても言わない。ファイルから消えた確認も、行の状態の文だけで伝える。
 *
 * @param row 行の状態、流し方、流した様子。
 * @returns 理由の文。人の手が要らなければ null。
 */
export function scheduledCheckAttentionText({
  state,
  setting,
  progress,
}: Pick<ScheduledCheckRow, "state" | "setting" | "progress">): string | null {
  if (setting?.enabled !== true || state === "not_in_config") return null;
  if (state === "command_changed" || state === "config_invalid") {
    return BLOCK_TEXTS[state];
  }
  if (state === "config_unreadable") return STATE_TEXTS.config_unreadable;
  const block = progress?.block ?? null;
  if (block === null) return null;
  const fixed =
    state === "ready" &&
    (block === "command_changed" || block === "config_invalid");
  return fixed ? CONFIG_FIXED_TEXT : BLOCK_TEXTS[block];
}

/**
 * 閉じた行の、名前と時刻の下に出す文。
 *
 * @param row 行の状態、流し方、流した様子。
 * @returns 人の手が要る理由か、流し方を使えない状態の文。どちらもなければ null。
 *   ファイルをまだ読んでいない間は、「すぐに流す」がない訳が分かるよう、理由に続けて言う。
 */
export function scheduledCheckNoteText(
  row: Pick<ScheduledCheckRow, "state" | "setting" | "progress">,
): string | null {
  const attention = scheduledCheckAttentionText(row);
  if (attention !== null) {
    return row.state === "config_unread"
      ? scheduledCheckDescription(row)
      : attention;
  }
  return row.state === "ready" || row.state === "unset"
    ? null
    : scheduledCheckStateText(row);
}

/**
 * 行のまとまりの、読み上げの説明。人の手が要る理由と、今の状態を続けて言う。
 *
 * @param row 行の状態、流し方、流した様子。
 */
export function scheduledCheckDescription(
  row: Pick<ScheduledCheckRow, "state" | "setting" | "progress">,
): string {
  const texts = [
    scheduledCheckAttentionText(row),
    scheduledCheckStateText(row),
  ].filter((text) => text !== null);
  return [...new Set(texts)].join("。");
}

/**
 * 流すかどうかの1語。
 *
 * @param setting 流し方。まだ決めていなければ null。
 */
export function scheduledCheckSwitchText(
  setting: ScheduledCheckRow["setting"],
): string {
  if (setting === null) return "未設定";
  return setting.enabled ? "入" : "切";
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

type Result = Pick<ScheduledCheckRow["results"][number], "outcome" | "reason">;

// 1回の結果の語。`problem` と `failed` は、作業項目を足さなかった前の版が残した結果である。
const OUTCOME_TEXTS = {
  passed: "問題なし",
  item_added: "作業項目を足した",
  previous_open: "前の項目が終わっていない",
  same_as_declined: "前に見送った問題と同じ",
  problem: "問題あり",
  unverified: "確かめられなかった",
  cannot_run: "動かせない",
  interrupted: "途切れた",
  failed: "失敗",
} as const satisfies Record<Result["outcome"], string>;

// 動かせなかった訳。結果の語の後ろに、括弧で添える。
const REASON_TEXTS = {
  repository_denied: "リポジトリを使えない",
  folder_failed: "作業のフォルダを作れなかった",
  setup_failed: "setup が失敗した",
  timed_out: "setup かコマンドが、時間の上限を超えた",
  not_started: "コマンドを起動できなかった",
  internal_error: "ファクトリーで誤りが起きた",
} as const satisfies Record<NonNullable<Result["reason"]>, string>;

function resultText({ outcome, reason }: Result): string {
  const word = OUTCOME_TEXTS[outcome];
  return reason === null ? word : `${word}（${REASON_TEXTS[reason]}）`;
}

/**
 * 定期の確認の、最近の結果の文。
 *
 * @param results 最近の結果。新しい順。
 * @param now 今の時刻。
 * @returns 渡した順の、時刻と結果の文。`workItem` は、足した作業項目へのリンクに使う ID と番号の文で、項目がなければ null。
 */
export function scheduledCheckResultTexts(
  results: ScheduledCheckRow["results"],
  now: Date,
): readonly {
  readonly id: number;
  readonly at: string;
  readonly text: string;
  readonly workItem: { readonly id: string; readonly text: string } | null;
}[] {
  return results.map(({ id, finishedAt, outcome, reason, workItem }) => ({
    id,
    at: formatDateTime(new Date(finishedAt), now),
    text: resultText({ outcome, reason }),
    workItem: workItem && { id: workItem.id, text: `#${workItem.number}` },
  }));
}

// 予定の時刻が来ても、流さないと分かっている状態。
const STOPPED_STATES: readonly ScheduledCheckRow["state"][] = [
  "command_changed",
  "not_in_config",
  "config_invalid",
];

/**
 * 定期の確認の、最後に流した結果と、次に流す時刻の文。
 *
 * @param row 行の状態、流し方、流した様子。
 * @param now 今の時刻。
 * @returns 出す文。出すことがないものは null。止まっている行と切の行は、次の時刻を出さない。
 */
export function scheduledCheckProgressTexts(
  row: Pick<ScheduledCheckRow, "state" | "setting" | "progress">,
  now: Date,
): { readonly last: string | null; readonly next: string | null } {
  const last = row.progress?.last ?? null;
  return {
    last:
      last === null
        ? null
        : `前：${formatDateTime(new Date(last.finishedAt), now)}、${resultText(last)}`,
    next: nextText(row, now),
  };
}

function nextText(
  {
    state,
    setting,
    progress,
  }: Parameters<typeof scheduledCheckProgressTexts>[0],
  now: Date,
): string | null {
  if (progress === null) return null;
  if (progress.activity === "running") return "流しています";
  if (setting?.enabled !== true || STOPPED_STATES.includes(state)) return null;
  if (progress.activity === "requested") return "まもなく流します";
  if (progress.nextDueAt === null) return null;
  const at = new Date(progress.nextDueAt);
  // 時刻が来ても、見張りの間隔とほかの確認の分だけ、始まるのを待つ。
  return at <= now ? "まもなく流します" : `次：${formatReleaseTime(at, now)}`;
}

/**
 * 「すぐに流す」を出すか。流しているか、もう頼んである間は、押しても変わらないので出さない。
 *
 * @param row 行の状態、流し方、流した様子。
 */
export function canRunScheduledCheck(
  row: Pick<ScheduledCheckRow, "state" | "setting" | "progress">,
): boolean {
  return (
    row.state === "ready" &&
    row.setting?.enabled === true &&
    row.progress?.activity == null
  );
}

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
 * 同じ名前の確認が、ほかのプロダクトやリポジトリにもあるので、どれも添える。
 *
 * @param row 行のプロダクトとリポジトリと、確認の名前。
 * @returns 「名前（プロダクト、owner/name）」。名前がない行(登録を読めていないリポジトリ)は「owner/name（プロダクト）」。
 */
export function scheduledCheckSubject(
  row: Pick<ProductScheduledCheckRow, "product" | "repository" | "name">,
): string {
  const { fullName } = row.repository;
  return row.name === null
    ? `${fullName}（${row.product.name}）`
    : `${row.name}（${row.product.name}、${fullName}）`;
}

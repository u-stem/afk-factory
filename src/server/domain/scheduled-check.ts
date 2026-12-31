import { isOneOf } from "@/server/domain/is-one-of";
import type { SettingValue } from "@/server/domain/setting-change";
import type { FieldError } from "@/server/domain/validation";

/** 点検の、名前、コマンド、頼みの長さの上限(文字列の `length`)。設定のファイルを読むときに確かめる。 */
export const SCHEDULED_CHECK_LIMITS = {
  name: 100,
  run: 2_000,
  prompt: 3_000,
} as const;

/** リポジトリの設定のファイルにある、点検の登録。流し方は持たない。 */
export type ScheduledCheckRegistration = {
  /** 登録を見分ける名前。1つのファイルの中で重ならない。 */
  readonly name: string;
  readonly run: string;
  /** 問題があったときに、エージェントに頼むこと。 */
  readonly prompt: string;
};

/** 流す間隔の一覧。 */
export const CADENCES = ["daily", "weekly", "monthly"] as const;

type Cadence = (typeof CADENCES)[number];

/**
 * 流す間隔と時刻。この Mac の時間帯で読む。
 *
 * `minuteOfDay` は、0時からの分。`weekday` は、日曜を 0 とする曜日。
 * `monthDay` は 1 から 31 で、その日がない月は月末にする。
 */
export type Schedule =
  | { readonly cadence: "daily"; readonly minuteOfDay: number }
  | {
      readonly cadence: "weekly";
      readonly weekday: number;
      readonly minuteOfDay: number;
    }
  | {
      readonly cadence: "monthly";
      readonly monthDay: number;
      readonly minuteOfDay: number;
    };

// 端の値も許す。
const RANGES = {
  weekday: { min: 0, max: 6 },
  monthDay: { min: 1, max: 31 },
  minuteOfDay: { min: 0, max: 24 * 60 - 1 },
} as const;

function rangeErrors(
  field: keyof typeof RANGES,
  value: number,
): readonly FieldError[] {
  const { min, max } = RANGES[field];
  return Number.isInteger(value) && value >= min && value <= max
    ? []
    : [{ field, code: "out_of_range", min, max, integer: true }];
}

/**
 * 間隔と時刻が、決まりに合うかを確かめる。
 *
 * @param schedule 確かめる間隔と時刻。数の範囲は、まだ確かめていないとする。
 * @returns 合わない理由のすべて。合えば空。
 */
export function scheduleErrors(schedule: Schedule): readonly FieldError[] {
  const time = rangeErrors("minuteOfDay", schedule.minuteOfDay);
  switch (schedule.cadence) {
    case "daily":
      return time;
    case "weekly":
      return [...rangeErrors("weekday", schedule.weekday), ...time];
    case "monthly":
      return [...rangeErrors("monthDay", schedule.monthDay), ...time];
  }
}

/** 間隔と時刻を、保存先の列に分けたもの。間隔が使わない列は null。 */
export type ScheduleColumns = {
  readonly cadence: string;
  readonly weekday: number | null;
  readonly monthDay: number | null;
  readonly minuteOfDay: number;
};

/**
 * 間隔と時刻を、保存先の列に分ける。
 *
 * @param schedule 決まりに合う間隔と時刻。
 */
export function toScheduleColumns(schedule: Schedule): ScheduleColumns {
  return {
    cadence: schedule.cadence,
    weekday: schedule.cadence === "weekly" ? schedule.weekday : null,
    monthDay: schedule.cadence === "monthly" ? schedule.monthDay : null,
    minuteOfDay: schedule.minuteOfDay,
  };
}

/**
 * 保存先の列から、間隔と時刻を読み戻す。
 *
 * @param columns 保存先の列。
 * @returns 間隔と時刻。知らない間隔か、決まりに合わない値なら undefined。
 */
export function restoreSchedule(
  columns: ScheduleColumns,
): Schedule | undefined {
  const { cadence, minuteOfDay } = columns;
  if (!isOneOf(CADENCES, cadence)) return undefined;
  // ない列は、どの範囲にも入らない値にして、下の確かめに断らせる。
  const { weekday, monthDay } = {
    weekday: columns.weekday ?? Number.NaN,
    monthDay: columns.monthDay ?? Number.NaN,
  };
  const schedules = {
    daily: { cadence: "daily", minuteOfDay },
    weekly: { cadence: "weekly", weekday, minuteOfDay },
    monthly: { cadence: "monthly", monthDay, minuteOfDay },
  } as const satisfies Record<Cadence, Schedule>;
  const schedule = schedules[cadence];
  return scheduleErrors(schedule).length === 0 ? schedule : undefined;
}

/** 暦の1日。`month` は 1 から 12。 */
export type CalendarDay = {
  readonly year: number;
  readonly month: number;
  readonly day: number;
};

/** 曜日の付いた、暦の1日。`weekday` は、日曜を 0 とする。 */
export type CalendarDate = CalendarDay & { readonly weekday: number };

function daysInMonth(year: number, month: number): number {
  if (month === 2) {
    const leap = (year % 4 === 0 && year % 100 !== 0) || year % 400 === 0;
    return leap ? 29 : 28;
  }
  return [4, 6, 9, 11].includes(month) ? 30 : 31;
}

function monthlyDay(year: number, month: number, day: number): CalendarDay {
  return { year, month, day: Math.min(day, daysInMonth(year, month)) };
}

/**
 * 次に流す日の候補を、早い順に返す。
 *
 * 1つ目の時刻をもう過ぎていれば、呼ぶ側が2つ目を使う。毎月では、1つ目が今日より前のこともある。
 * `day` は、月の日数を超えることがある(月末の翌日など)。暦の側が、次の月の日として読む。
 *
 * @param schedule 間隔と時刻。
 * @param today 今日。
 */
export function nextDays(
  schedule: Schedule,
  today: CalendarDate,
): readonly [CalendarDay, CalendarDay] {
  const { year, month, day } = today;
  switch (schedule.cadence) {
    case "daily":
      return [
        { year, month, day },
        { year, month, day: day + 1 },
      ];
    case "weekly": {
      const ahead = (schedule.weekday - today.weekday + 7) % 7;
      return [
        { year, month, day: day + ahead },
        { year, month, day: day + ahead + 7 },
      ];
    }
    case "monthly": {
      const { monthDay } = schedule;
      return [
        monthlyDay(year, month, monthDay),
        month === 12
          ? monthlyDay(year + 1, 1, monthDay)
          : monthlyDay(year, month + 1, monthDay),
      ];
    }
  }
}

/** 人が決めた、1つの点検の流し方。 */
export type ScheduledCheckSetting = {
  readonly id: string;
  readonly repositoryId: string;
  readonly name: string;
  /** 流すか。 */
  readonly enabled: boolean;
  /** 人が認めたコマンドの全文。設定のファイルのコマンドと同じときだけ流す。 */
  readonly approvedCommand: string;
  readonly schedule: Schedule;
  /** コマンドに gh のログインを渡すか。 */
  readonly passGhLogin: boolean;
};

/**
 * 流し方を、設定の履歴の値にする。
 *
 * @param setting 流し方。
 * @returns 文字だけの組。間隔が使わない欄は持たない。
 */
export function scheduledCheckHistoryValue(
  setting: Omit<ScheduledCheckSetting, "id" | "repositoryId">,
): SettingValue {
  const { cadence, minuteOfDay, ...day } = setting.schedule;
  return {
    name: setting.name,
    command: setting.approvedCommand,
    enabled: String(setting.enabled),
    cadence,
    ...Object.fromEntries(
      Object.entries(day).map(([key, value]) => [key, String(value)]),
    ),
    minuteOfDay: String(minuteOfDay),
    passGhLogin: String(setting.passGhLogin),
  };
}

/**
 * リポジトリの設定のファイルから、登録を読んだ結果。
 *
 * - `unread`: まだ読んでいない(サーバーを起こし直すと、読んだ結果は消える)
 * - `missing`: リポジトリは読めて、ファイルがない
 * - `unreadable`: リポジトリを読めない
 * - `invalid`: ファイルの形が正しくない
 */
export type RegistrationsRead =
  | { readonly kind: "unread" | "missing" | "unreadable" | "invalid" }
  | {
      readonly kind: "present";
      readonly registrations: readonly ScheduledCheckRegistration[];
    };

/**
 * 点検の1行の状態の一覧。
 *
 * - `unset`: 登録があり、流し方をまだ決めていない
 * - `ready`: 流し方が決まっていて、認めたコマンドが登録と同じ
 * - `command_changed`: 登録のコマンドが、認めたものから変わった
 * - `not_in_config`: ファイルを読めて、登録がもうない
 * - `config_unread`、`config_unreadable`、`config_invalid`: 登録を読めていない
 */
const SCHEDULED_CHECK_STATES = [
  "unset",
  "ready",
  "command_changed",
  "not_in_config",
  "config_unread",
  "config_unreadable",
  "config_invalid",
] as const;

type ScheduledCheckState = (typeof SCHEDULED_CHECK_STATES)[number];

/** 1つのリポジトリの、点検の1行。 */
export type ScheduledCheckRow = {
  readonly state: ScheduledCheckState;
  /** 登録の名前。登録を読めず、流し方も決めていないリポジトリの行では null。 */
  readonly name: string | null;
  /** 設定のファイルの今の登録。読めないか、なければ null。 */
  readonly registration: ScheduledCheckRegistration | null;
  readonly setting: ScheduledCheckSetting | null;
};

const UNREAD_STATES = {
  unread: "config_unread",
  missing: "config_unreadable",
  unreadable: "config_unreadable",
  invalid: "config_invalid",
} as const satisfies Record<
  Exclude<RegistrationsRead["kind"], "present">,
  ScheduledCheckState
>;

/**
 * 設定のファイルの今の登録が、人の認めたコマンドと同じかを決める。
 *
 * 画面の行、保存、すぐに流す頼み、流す直前の確かめが、同じ決めを使う。`ready` のほかは、流さない。
 *
 * @param read 設定のファイルから読んだ登録。
 * @param approved 登録の名前と、人が認めたコマンドの全文。
 */
export function matchRegistration(
  read: RegistrationsRead,
  approved: { readonly name: string; readonly command: string },
): Exclude<ScheduledCheckState, "unset"> {
  if (read.kind !== "present") return UNREAD_STATES[read.kind];
  const registration = read.registrations.find(
    ({ name }) => name === approved.name,
  );
  if (registration === undefined) return "not_in_config";
  return registration.run === approved.command ? "ready" : "command_changed";
}

/**
 * 1つのリポジトリの、登録と流し方を突き合わせて、行にする。
 *
 * 登録を、ファイルの順に並べ、ファイルから消えた登録の流し方を、後に続ける。
 * 登録を読めないときは、流し方の行だけを並べる。流し方もなければ、リポジトリの行を1つ返す。
 * まだ読んでいないだけのときも、同じ行を返す。何も返さないと、画面が、読んでいないことと登録がないことを見分けられないため。
 * ファイルがなく、流し方もないリポジトリは、点検を登録していないだけなので、何も返さない。
 *
 * @param read 設定のファイルから読んだ登録。
 * @param settings そのリポジトリの流し方。
 */
export function scheduledCheckRows(
  read: RegistrationsRead,
  settings: readonly ScheduledCheckSetting[],
): readonly ScheduledCheckRow[] {
  if (read.kind !== "present" && settings.length === 0) {
    if (read.kind === "missing") return [];
    const state = UNREAD_STATES[read.kind];
    return [{ state, name: null, registration: null, setting: null }];
  }
  const registrations = read.kind === "present" ? read.registrations : [];
  const registered = registrations.map((registration): ScheduledCheckRow => {
    const { name } = registration;
    const setting = settings.find((candidate) => candidate.name === name);
    if (setting === undefined) {
      return { state: "unset", name, registration, setting: null };
    }
    const state = matchRegistration(read, {
      name,
      command: setting.approvedCommand,
    });
    return { state, name, registration, setting };
  });
  // ファイルから消えた登録か、ファイルを読めないときの流し方。
  const unregistered = settings
    .filter(({ name }) => !registrations.some((known) => known.name === name))
    .map((setting): ScheduledCheckRow => ({
      state: matchRegistration(read, {
        name: setting.name,
        command: setting.approvedCommand,
      }),
      name: setting.name,
      registration: null,
      setting,
    }));
  return [...registered, ...unregistered];
}

/**
 * CI の落ちた手順に、点検のコマンドを流したものがあるか。
 *
 * GitHub Actions は、名前を付けていない手順を、「Run 」と、コマンドの1行目で呼ぶ。
 * 名前を付けた手順と、書き方の違うコマンドと、2行以上の点検のコマンドは、同じだと決められないので、当てない。
 *
 * @param command 点検のコマンド。
 * @param failedSteps CI の落ちた手順の名前。
 */
export function failedInCi(
  command: string,
  failedSteps: readonly string[],
): boolean {
  return failedSteps.includes(`Run ${command.trim()}`);
}

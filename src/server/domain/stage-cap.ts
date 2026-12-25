/** 工程に掛ける、金額(米ドル)と時間(ミリ秒)の上限。人が設定で変えられる(`stage-limits.ts`)。 */
export type StageLimit = { readonly capUsd: number; readonly capMs: number };

/** 工程の後の仕事のために、実行の残りに取っておく金額(米ドル)と時間(ミリ秒)。設定にはしない。 */
export type StageReserve = {
  readonly reserveUsd: number;
  readonly reserveMs: number;
};

/** 実行の金額(米ドル)と時間(ミリ秒)の残り。 */
export type RunLeft = { readonly budgetUsd: number; readonly timeMs: number };

/** 上限の種類。金額(`budget`)か、時間(`time`)か。 */
export const LIMIT_KINDS = ["budget", "time"] as const;

export type LimitKind = (typeof LIMIT_KINDS)[number];

/** 止めた上限の持ち主。工程の上限(`stage`)か、1回の実行の上限か、その残りで狭めた額(`run`)か。 */
export const LIMIT_OWNERS = ["stage", "run"] as const;

export type LimitOwner = (typeof LIMIT_OWNERS)[number];

/**
 * 失敗にしない工程が、上限で終わった理由の値。
 *
 * - `budget_cap`、`time_cap`: 工程の金額か時間の上限に届いた
 * - `run_budget`、`run_time`: 1回の実行の金額か時間の上限か、その残りで狭めた額に届いた
 * - `run_limit`: 1回の実行の上限に届いた。金額か時間かは分からない。前の版が書いた行を読むためだけに残し、新しくは書かない
 */
export const LIMIT_STOP_REASONS = [
  "budget_cap",
  "time_cap",
  "run_budget",
  "run_time",
  "run_limit",
] as const;

/** 上限で終わった理由のうち、新しく書く値。 */
export type LimitStopReason = Exclude<
  (typeof LIMIT_STOP_REASONS)[number],
  "run_limit"
>;

/**
 * 上限で終わったことを、理由の値にする。
 *
 * @param limit 届いた上限の種類。
 * @param owner 届いた上限の持ち主。
 */
export function limitStopReason(
  limit: LimitKind,
  owner: LimitOwner,
): LimitStopReason {
  if (owner === "stage") return limit === "budget" ? "budget_cap" : "time_cap";
  return limit === "budget" ? "run_budget" : "run_time";
}

/** 工程を始めなかった理由の値。実行の金額か時間の残りが、始めるのに要る額に足りない。 */
export const SHORT_REASONS = ["budget_short", "time_short"] as const;

/** 工程に渡す、使った分も含む合計の上限。 */
export type GrantedCap = {
  readonly budgetUsd: number;
  readonly timeMs: number;
  /** 工程の上限でなく、実行の残りで決まった上限の種類。なければ省く。 */
  readonly runBound?: readonly LimitKind[] | undefined;
};

/**
 * 2つの上限の、金額と時間のそれぞれの小さいほう。
 *
 * 始めるのに要る額は、今の上限と既定の上限の小さいほうにする。上限を上げても、見送りを増やさないため。
 */
export function lesserLimit(a: StageLimit, b: StageLimit): StageLimit {
  return {
    capUsd: Math.min(a.capUsd, b.capUsd),
    capMs: Math.min(a.capMs, b.capMs),
  };
}

/**
 * 実行の残りが、工程を始めるのに要る額に足りるかを確かめる。
 *
 * 理由が両方に当たるときは、金額を先に返す。
 *
 * @param left 実行の残り。
 * @param needs 始めるのに要る上限の並び。すべてを足す。
 * @param reserve 後の仕事のために残す分。
 * @returns 足りない理由。足りれば undefined。
 */
export function shortageOf(
  left: RunLeft,
  needs: readonly StageLimit[],
  reserve: StageReserve,
): (typeof SHORT_REASONS)[number] | undefined {
  const usd = needs.reduce((sum, need) => sum + need.capUsd, 0);
  const ms = needs.reduce((sum, need) => sum + need.capMs, 0);
  if (left.budgetUsd < usd + reserve.reserveUsd) return "budget_short";
  if (left.timeMs < ms + reserve.reserveMs) return "time_short";
  return undefined;
}

// 金額か時間の片方の、渡す合計。工程の上限がそのまま効くときは、足し引きの丸めが入らないよう、上限の値を返す。
function grantOne(input: {
  readonly cap: number;
  readonly assured: number;
  readonly spent: number;
  readonly room: number;
}): { readonly total: number; readonly owner: LimitOwner } {
  const { cap, assured, spent, room } = input;
  const total = Math.max(Math.min(cap, assured), Math.min(cap, spent + room));
  return { total, owner: total === cap ? "stage" : "run" };
}

/**
 * 工程に渡す、使った分も含む合計の上限を決める。
 *
 * 工程の上限のうち、使った分を除いた残りと、実行の残りから予備を引いた分の、小さいほうを渡す。
 * 工程の上限を上げても、後の仕事のために残す分は減らない。
 * 使える分がなければ、使った分以下の合計を返す。受けた側は、起動を渡す前に、上限に届いたものとして止まる。
 *
 * @param limit 工程の上限。
 * @param input `spent` は、工程を始めた時点からの使った分。中断の前の分も含む。`left` は実行の残り。`reserve` は残す分。
 *   `assured` は、実行の残りが少なくても渡す合計。工程の上限のほうが小さければ、その上限までである。省くと、ない。
 * @returns 合計の上限と、実行の残りで決まった種類。
 */
export function grantedCap(
  limit: StageLimit,
  input: {
    readonly spent: { readonly costUsd: number; readonly activeMs: number };
    readonly left: RunLeft;
    readonly reserve: StageReserve;
    readonly assured?: StageLimit;
  },
): GrantedCap {
  const { spent, left, reserve, assured } = input;
  const budget = grantOne({
    cap: limit.capUsd,
    assured: assured?.capUsd ?? -Infinity,
    spent: spent.costUsd,
    room: left.budgetUsd - reserve.reserveUsd,
  });
  const time = grantOne({
    cap: limit.capMs,
    assured: assured?.capMs ?? -Infinity,
    spent: spent.activeMs,
    room: left.timeMs - reserve.reserveMs,
  });
  const owners = { budget: budget.owner, time: time.owner };
  return grantOf(budget.total, time.total, owners);
}

/**
 * 上限の値と持ち主から、渡す上限を作る。
 *
 * @param budgetUsd 金額の上限。
 * @param timeMs 時間の上限。
 * @param owners 種類ごとの、上限の持ち主。
 */
export function grantOf(
  budgetUsd: number,
  timeMs: number,
  owners: Readonly<Record<LimitKind, LimitOwner>>,
): GrantedCap {
  const runBound = LIMIT_KINDS.filter((kind) => owners[kind] === "run");
  return {
    budgetUsd,
    timeMs,
    ...(runBound.length === 0 ? {} : { runBound }),
  };
}

/**
 * 渡した上限の持ち主を答える。
 *
 * @param cap 渡した上限。
 * @param limit 上限の種類。
 */
export function ownerOf(
  cap: Pick<GrantedCap, "runBound">,
  limit: LimitKind,
): LimitOwner {
  return cap.runBound?.includes(limit) === true ? "run" : "stage";
}

/**
 * 上限の始点を、後ろへずらす。役割の合計に掛かる上限に、工程より前の分を足すときに使う。
 *
 * @param cap 工程を始めた時点からの上限。
 * @param base 工程を始めた時点の、役割の合計。
 */
export function capFrom(
  cap: GrantedCap,
  base: { readonly costUsd: number; readonly activeMs: number },
): GrantedCap {
  return {
    ...cap,
    budgetUsd: base.costUsd + cap.budgetUsd,
    timeMs: base.activeMs + cap.timeMs,
  };
}

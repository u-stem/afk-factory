import type { FactorySettings } from "@/server/domain/factory-settings";

/** 利用の枠1つの、使った割合と解ける時刻。 */
export type UsageWindow = {
  /** 枠の名前。claude の枠は、claude が付けた名前のままで、`five_hour` と `seven_day` で始まる名前のほかは決め打ちしない。codex の枠は、`codex_` で始まる。 */
  readonly key: string;
  /** 使用率。0 から 1 の割合。 */
  readonly utilization: number;
  /** 枠が解ける時刻。 */
  readonly resetsAt: Date;
};

/** codex の5時間の枠の名前。codex は枠に名前を付けず、長さだけを知らせるので、ファクトリーが決める。 */
export const CODEX_FIVE_HOUR_KEY = "codex_five_hour";

/** codex の週の枠の名前。 */
export const CODEX_WEEKLY_KEY = "codex_seven_day";

/** 枠の種類。種類ごとに、新しく着手しない使用率を持つ。 */
export type UsageWindowKind = "five_hour" | "weekly";

/**
 * 枠の種類を決める。
 *
 * 5時間の枠は、claude の `five_hour` と codex の `codex_five_hour` だけで、ほかの名前は週の枠とみなす。
 * 週の枠の名前は、モデルごとの枠などで増えるうえ、名前を確かめられていないため、決め打ちしない。
 *
 * @param key 枠の名前。
 */
export function usageWindowKind(key: string): UsageWindowKind {
  return key === "five_hour" || key === CODEX_FIVE_HOUR_KEY
    ? "five_hour"
    : "weekly";
}

/**
 * 着手を止めている枠を返す。
 *
 * 解ける時刻がまだ先の枠だけを見て、使用率が自分の種類の値以上の枠を止めている枠とする。
 * 解ける時刻を過ぎた枠は、使用率を 0 とみなす。
 * 止めている枠が複数あるときは、解ける時刻が一番遅い枠を返す。着手できるようになるのは、その時刻のため。
 *
 * @param windows 最後に知らされた枠。
 * @param thresholds 種類ごとの、新しく着手しない使用率(%)。
 * @param now 今の時刻。
 * @returns 止めている枠。止めている枠がなければ undefined。
 */
export function blockingUsageWindow(
  windows: readonly UsageWindow[],
  thresholds: Pick<
    FactorySettings,
    "usageThresholdPercent" | "weeklyUsageThresholdPercent"
  >,
  now: Date,
): UsageWindow | undefined {
  let blocking: UsageWindow | undefined;
  for (const window of windows) {
    if (window.resetsAt.getTime() <= now.getTime()) continue;
    // 割合どうしで比べる。百分率に直すと、0.57 * 100 が 57 を下回るなど、丸めで食い違うため。
    if (window.utilization < thresholdPercent(window.key, thresholds) / 100) {
      continue;
    }
    if (
      blocking === undefined ||
      window.resetsAt.getTime() > blocking.resetsAt.getTime()
    ) {
      blocking = window;
    }
  }
  return blocking;
}

/**
 * 使い切った codex の枠が、解ける時刻を返す。
 *
 * codex は、上限に達したことを、使い切った枠でしか知らせない。codex だけで動く起動を、起こす前に断るために使う。
 *
 * @param windows 最後に知らされた枠。claude の枠は、見ない。
 * @returns 解ける時刻(UTC のミリ秒)の並び。過ぎた時刻も含む。
 */
export function usedUpCodexEndsMs(windows: readonly UsageWindow[]): number[] {
  return windows
    .filter(
      // 知らない長さの枠も、codex の枠なら、名前が `codex_` で始まる。
      ({ key, utilization }) => key.startsWith("codex_") && utilization >= 1,
    )
    .map(({ resetsAt }) => resetsAt.getTime());
}

function thresholdPercent(
  key: string,
  thresholds: Pick<
    FactorySettings,
    "usageThresholdPercent" | "weeklyUsageThresholdPercent"
  >,
): number {
  return usageWindowKind(key) === "five_hour"
    ? thresholds.usageThresholdPercent
    : thresholds.weeklyUsageThresholdPercent;
}

/**
 * 新しく届いた枠を、それまで知っていた枠に重ねる。
 *
 * 1つのイベントが、持つ枠をすべて載せるとは限らない(週の枠だけのイベントなど)ため、届かなかった枠も、解除の前なら覚えておく。
 * 同じ名前の枠は、届いたもので置き換える。
 * 届かなかった枠は、解除の時刻が今より後のときだけ残す。解けた枠は、使用率を 0 とみなすため。
 * 並びは、それまでの並びを保ち、新しい名前の枠を後ろに足す。
 *
 * @param previous それまで知っていた枠。
 * @param arrived 新しく届いた枠。
 * @param now 今の時刻。
 * @returns 重ねた後の枠。
 */
export function mergeUsageWindows(
  previous: readonly UsageWindow[],
  arrived: readonly UsageWindow[],
  now: Date,
): readonly UsageWindow[] {
  const arrivedByKey = new Map(arrived.map((window) => [window.key, window]));
  const merged: UsageWindow[] = [];
  for (const window of previous) {
    const replacement = arrivedByKey.get(window.key);
    if (replacement !== undefined) merged.push(replacement);
    else if (window.resetsAt.getTime() > now.getTime()) merged.push(window);
  }
  const known = new Set(previous.map((window) => window.key));
  for (const window of arrived) {
    if (!known.has(window.key)) merged.push(window);
  }
  return merged;
}

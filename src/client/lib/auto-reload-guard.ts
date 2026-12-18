import { z } from "zod";

import { mayReloadAutomatically } from "@/client/lib/outdated-screen";

/** 自分で読み込み直した時刻を、タブごとに残す sessionStorage のキー。読み込み直しても、同じタブなら残る。 */
export const AUTO_RELOAD_STORAGE_KEY = "outdated-screen-reloaded-at";

const timeSchema = z.coerce.number().int().nonnegative();

/** 時刻を残す入れ物のうち、このファイルが使う口。`sessionStorage` が満たす。 */
type TimeStorage = Pick<Storage, "getItem" | "setItem">;

/**
 * 前に自分で読み込み直した時刻を読む。
 *
 * @param storage 時刻を残す入れ物。`sessionStorage` を渡す。
 * @returns 時刻(エポックからのミリ秒)。残っていないか、読めなければ null。
 */
export function readAutoReloadAt(storage: TimeStorage): number | null {
  try {
    const saved = storage.getItem(AUTO_RELOAD_STORAGE_KEY);
    if (saved === null) return null;
    const parsed = timeSchema.safeParse(saved);
    return parsed.success ? parsed.data : null;
  } catch {
    return null;
  }
}

/**
 * 自分で読み込み直す時刻を残す。読み込み直す前に呼ぶ。
 *
 * @param storage 時刻を残す入れ物。`sessionStorage` を渡す。
 * @param now 今の時刻(エポックからのミリ秒)。
 * @returns 残せたか。プライベートモードなどで、残せないことがある。残せないときは、歯止めが効かないので、自分では読み込み直さない。
 */
export function recordAutoReload(storage: TimeStorage, now: number): boolean {
  try {
    storage.setItem(AUTO_RELOAD_STORAGE_KEY, String(now));
    return true;
  } catch {
    return false;
  }
}

/**
 * 歯止め(`AUTO_RELOAD_GAP_MS`)を通れば、時刻を残してから、読み込み直す。通れなければ、何もしない。
 *
 * 時刻を残せないときも、読み込み直さない。歯止めが効かないまま読み込み直すと、繰り返しを止められないため。
 *
 * @param storage 時刻を残す入れ物。使えなければ null。
 * @param now 今の時刻(エポックからのミリ秒)。
 * @param reload 読み込み直す関数。
 * @returns 読み込み直したか。
 */
export function reloadWithinGuard(
  storage: TimeStorage | null,
  now: number,
  reload: () => void,
): boolean {
  if (storage === null) return false;
  if (!mayReloadAutomatically(readAutoReloadAt(storage), now)) return false;
  if (!recordAutoReload(storage, now)) return false;
  reload();
  return true;
}

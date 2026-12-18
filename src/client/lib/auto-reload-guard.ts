import { z } from "zod";

import {
  type AutoReloadRecord,
  NO_AUTO_RELOADS,
  planAutoReload,
} from "@/client/lib/outdated-screen";

/** 自分で読み込み直した記録を、タブごとに残す sessionStorage のキー。読み込み直しても、同じタブなら残る。 */
export const AUTO_RELOAD_STORAGE_KEY = "outdated-screen-auto-reloads";

const recordSchema = z.object({
  times: z.array(z.number().int().nonnegative()),
  stopped: z.boolean(),
});

/** 記録を残す入れ物のうち、このファイルが使う口。`sessionStorage` が満たす。 */
type RecordStorage = Pick<Storage, "getItem" | "setItem">;

/**
 * 自分で読み込み直した記録を読む。
 *
 * @param storage 記録を残す入れ物。`sessionStorage` を渡す。
 * @returns 記録。残っていないか、読めなければ、まだ一度も読み込み直していない記録。
 */
export function readAutoReloads(storage: RecordStorage): AutoReloadRecord {
  try {
    const saved = storage.getItem(AUTO_RELOAD_STORAGE_KEY);
    if (saved === null) return NO_AUTO_RELOADS;
    const parsed = recordSchema.safeParse(JSON.parse(saved));
    return parsed.success ? parsed.data : NO_AUTO_RELOADS;
  } catch {
    return NO_AUTO_RELOADS;
  }
}

/**
 * 回数と間隔の制限(`planAutoReload`)を通れば、記録を残してから、読み込み直す。通れなければ、何もしない。
 *
 * 記録を残せないときも、読み込み直さない。制限が効かないまま読み込み直すと、繰り返しを止められないため。
 * 制限に止められた結果(上限に達してやめる)も、残す。
 *
 * @param storage 記録を残す入れ物。使えなければ null。
 * @param now 今の時刻(エポックからのミリ秒)。
 * @param reload 読み込み直す関数。
 * @returns 読み込み直したか。
 */
export function reloadWithinGuard(
  storage: RecordStorage | null,
  now: number,
  reload: () => void,
): boolean {
  if (storage === null) return false;
  const { allowed, next } = planAutoReload(readAutoReloads(storage), now);
  try {
    storage.setItem(AUTO_RELOAD_STORAGE_KEY, JSON.stringify(next));
  } catch {
    // 記録を残せないときは、制限が効かない。止まる側に倒す。
    return false;
  }
  if (!allowed) return false;
  reload();
  return true;
}

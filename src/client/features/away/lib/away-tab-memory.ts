import { z } from "zod";

import type { RememberedAway } from "@/client/features/away/lib/away-return";
import { APP_NAME } from "@/shared/app-name";

/** 離席の幕が出たときのパスを、タブごとに残す sessionStorage のキー。読み込み直しても、同じタブなら残る。 */
export const AWAY_MEMORY_KEY = `${APP_NAME}:away-start`;

const rememberedSchema = z.object({ id: z.string(), path: z.string() });

/** 覚えを残す入れ物のうち、このファイルが使う口。`sessionStorage` が満たす。 */
type MemoryStorage = Pick<Storage, "getItem" | "setItem" | "removeItem">;

/**
 * このタブが覚えている、離席の幕が出たときのパスを読む。
 *
 * @param storage 覚えを残す入れ物。`sessionStorage` を渡す。使えなければ null。
 * @returns 覚え。残っていないか、読めなければ null。
 */
export function readRememberedAway(
  storage: MemoryStorage | null,
): RememberedAway | null {
  if (storage === null) return null;
  try {
    const saved = storage.getItem(AWAY_MEMORY_KEY);
    if (saved === null) return null;
    const parsed = rememberedSchema.safeParse(JSON.parse(saved));
    return parsed.success ? parsed.data : null;
  } catch {
    return null;
  }
}

/**
 * 離席の幕が出たときのパスを、このタブに覚える。最後の1回だけを残す。
 *
 * 残せなくても、投げない。覚えがなければ、戻るときは、今のパスだけで決める(`returnOutcomeOf`)。
 *
 * @param storage 覚えを残す入れ物。使えなければ null。
 * @param remembered 離席の ID と、幕が出たときのパス。
 */
export function rememberAway(
  storage: MemoryStorage | null,
  remembered: RememberedAway,
): void {
  try {
    storage?.setItem(AWAY_MEMORY_KEY, JSON.stringify(remembered));
  } catch {
    // 残せなくても、離席は続く。
  }
}

/**
 * このタブの覚えを捨てる。離席を終えた後に呼ぶ。
 *
 * @param storage 覚えを残す入れ物。使えなければ null。
 */
export function forgetAway(storage: MemoryStorage | null): void {
  try {
    storage?.removeItem(AWAY_MEMORY_KEY);
  } catch {
    // 捨てられなくても、次の離席の ID と合わなければ、使われない。
  }
}

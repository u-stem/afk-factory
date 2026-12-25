import { readFileSync, statSync } from "node:fs";

import { z } from "zod";

import type { LastUpdate } from "@/server/application/ports/last-update";
import {
  MAX_RECORD_BYTES,
  timeOf,
} from "@/server/infrastructure/afkctl/update-record-file";

// `afkctl update` が書く時刻。CLI のコード(`src/cli/service/last-update.ts`)は import せず、形をここに写す。
// 食い違いは、`last-update-parity.small.test.ts` が、CLI が書いたものをこの読み方に通して見つける。
// 知らない欄は、読み捨てる。形を変えるときは、版(`format`)を上げる。
const LastUpdateSchema = z.object({ format: z.literal(1), at: z.string() });

/**
 * 前の更新が終わった時刻の文字列を読む。
 *
 * @param text ファイルの中身。
 * @returns 時刻(UTC のミリ秒)。JSON でないとき、知らない形や版のとき、時刻を読めないときは null。
 */
export function parseLastUpdate(text: string): number | null {
  let json: unknown;
  try {
    json = JSON.parse(text);
  } catch {
    return null;
  }
  const parsed = LastUpdateSchema.safeParse(json);
  return parsed.success ? timeOf(parsed.data.at) : null;
}

/**
 * 前の更新が終わった時刻のファイルを読む口を作る。呼ぶたびに読み直す。
 *
 * @param path ファイルの絶対パス。CLI の置き場(データのフォルダの `last-update.json`)と同じ場所を渡す。
 */
export function createLastUpdateFile(path: string): LastUpdate {
  return {
    endedAtMs: () => {
      try {
        if (statSync(path).size > MAX_RECORD_BYTES) return null;
        return parseLastUpdate(readFileSync(path, "utf8"));
      } catch {
        return null;
      }
    },
  };
}

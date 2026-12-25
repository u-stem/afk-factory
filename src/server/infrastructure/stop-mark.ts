import { readFileSync, rmSync } from "node:fs";

import { z } from "zod";

import type { StopMarks } from "@/server/application/ports/stop-marks";
import { STOP_MARKERS, type StopMark } from "@/server/domain/server-start";

// `afkctl` が、サーバーを止める前に書く印。CLI のコード(`src/cli/service/stop-mark.ts`)は import せず、形と場所をここに写す。
// 食い違いは、`src/cli/service/stop-mark-parity.medium.test.ts` が見つける。
const fileSchema = z.object({ marks: z.array(z.unknown()) });
const markSchema = z.object({
  pid: z.number().int().positive(),
  by: z.enum(STOP_MARKERS),
  at: z.iso.datetime().transform((text) => new Date(text)),
  confirmed: z.boolean(),
});

/**
 * 止める印のファイルの場所。
 *
 * @param databasePath 実体をたどった DB の場所(`DatabaseLock` の `databasePath`)。
 */
export function stopMarkPathOf(databasePath: string): string {
  return `${databasePath}.stop.json`;
}

/**
 * 止める印のファイルの中身を読む。
 *
 * @param text ファイルの中身。
 * @returns 読めた印。読めない印は除く。JSON でないか、形が違えば空。
 */
export function parseStopMarks(text: string): readonly StopMark[] {
  let value: unknown;
  try {
    value = JSON.parse(text);
  } catch {
    return [];
  }
  const file = fileSchema.safeParse(value);
  if (!file.success) return [];
  return file.data.marks.flatMap((entry) => {
    const mark = markSchema.safeParse(entry);
    return mark.success ? [mark.data] : [];
  });
}

/**
 * 止める印を、DB の隣のファイルから読む口を作る。
 *
 * @param databasePath 実体をたどった DB の場所。`:memory:` の DB なら undefined で、印を使わない。
 * @param onError 片づけられなかった失敗を渡す先。
 */
export function createStopMarks(
  databasePath: string | undefined,
  onError: (error: unknown) => void,
): StopMarks {
  if (databasePath === undefined) return { read: () => [], clear: () => {} };
  const path = stopMarkPathOf(databasePath);
  return {
    read: () => {
      try {
        return parseStopMarks(readFileSync(path, "utf8"));
      } catch {
        // ふだんは、ファイルがない。
        return [];
      }
    },
    clear: () => {
      try {
        rmSync(path, { force: true });
      } catch (error) {
        onError(error);
      }
    },
  };
}

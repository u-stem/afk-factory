import { z } from "zod";

import type { UpdateRecords } from "@/server/application/ports/update-records";
import {
  UPDATE_RECORD_FORMAT,
  UPDATE_RECORD_OUTCOMES,
  UPDATE_RECORD_PHASES,
  type UpdateRecord,
} from "@/server/domain/update-run";

// 記録の大きさの上限(バイト)。小さな JSON なので、これを超えるファイルは読まない。
const MAX_RECORD_BYTES = 16 * 1024;

// 記録に書かれる文の長さの上限(文字)。書き手も切るが、読み手も守る。
const MESSAGE_LIMIT = 300;

const Version = z.object({ tag: z.string().nullable(), commit: z.string() });

// `afkctl update --report` が書く記録。CLI のコードは import せず、形をここに写す。
// 食い違いは、`update-record-parity.small.test.ts` が、CLI が書いた記録をこの読み方に通して見つける。
// 知らない欄は、読み捨てる。形を変えるときは、版(`format`)を上げる。
const RecordSchema = z.object({
  format: z.literal(UPDATE_RECORD_FORMAT),
  from: Version.nullable(),
  to: Version.nullable(),
  phase: z.enum(UPDATE_RECORD_PHASES),
  outcome: z.enum(UPDATE_RECORD_OUTCOMES).nullable(),
  message: z.string().nullable(),
  startedAt: z.string(),
  updatedAt: z.string(),
});

// ISO 8601 の時刻を、ミリ秒にする。読めなければ null。
function timeOf(iso: string): number | null {
  const ms = Date.parse(iso);
  return Number.isNaN(ms) ? null : ms;
}

/**
 * 更新の記録の文字列を読む。
 *
 * @param text 記録のファイルの中身。
 * @returns 記録。JSON でないとき、知らない形や版のときは undefined。
 */
export function parseUpdateRecord(text: string): UpdateRecord | undefined {
  let json: unknown;
  try {
    json = JSON.parse(text);
  } catch {
    return undefined;
  }
  const parsed = RecordSchema.safeParse(json);
  if (!parsed.success) return undefined;
  const { from, to, phase, outcome, message, startedAt, updatedAt } =
    parsed.data;
  return {
    from,
    to,
    phase,
    outcome,
    message: message === null ? null : message.slice(0, MESSAGE_LIMIT),
    startedAtMs: timeOf(startedAt),
    updatedAtMs: timeOf(updatedAt),
  };
}

/**
 * 更新の記録のファイルを読む口を作る。
 *
 * @param path 記録のファイルの絶対パス。CLI の既定の置き場(データのフォルダの `update.json`)と同じ場所を渡す。
 */
export function createUpdateRecordFile(path: string): UpdateRecords {
  return {
    read: async () => {
      try {
        const file = Bun.file(path);
        if (file.size === 0 || file.size > MAX_RECORD_BYTES) return undefined;
        return parseUpdateRecord(await file.text());
      } catch {
        return undefined;
      }
    },
  };
}

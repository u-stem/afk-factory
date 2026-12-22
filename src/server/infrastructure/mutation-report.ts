import { constants } from "node:fs";
import { open, rm } from "node:fs/promises";

import { z } from "zod";

import type {
  MutationReportFile,
  MutationReportRead,
} from "@/server/application/ports/mutation-report";

// 読む報告の大きさの上限(バイト)。報告は、元のコードの全文も持つので、大きくなる。
const MAX_BYTES = 64 * 1024 * 1024;

const position = z.object({
  line: z.int().min(1),
  column: z.int().min(1),
});

// mutation-testing-report-schema のうち、使う欄だけ。ほかの欄は、読まずに捨てる。
const reportSchema = z.object({
  files: z.record(
    z.string(),
    z.object({
      mutants: z.array(
        z.object({
          status: z.string(),
          mutatorName: z.string(),
          location: z.object({ start: position, end: position }),
          replacement: z.string().optional(),
        }),
      ),
    }),
  ),
});

function hasCode(error: unknown, code: string): boolean {
  return error instanceof Error && "code" in error && error.code === code;
}

// ファイルを開き、上限までの文を読む。普通のファイルでないか、上限を超えれば undefined。開けないか、読めなければ投げる。
// 大きさは、読んだ量で確かめる。先に確かめても、読むまでの間に伸びることがあるため。読むのは、上限の1バイト先までである。
async function readText(
  path: string,
  maxBytes: number,
): Promise<string | undefined> {
  const file = await open(
    path,
    constants.O_RDONLY | constants.O_NOFOLLOW | constants.O_NONBLOCK,
  );
  try {
    if (!(await file.stat()).isFile()) return undefined;
    const chunks: Buffer[] = [];
    let total = 0;
    const stream = file.createReadStream({ end: maxBytes, autoClose: false });
    for await (const chunk of stream) {
      const bytes = Buffer.from(chunk);
      total += bytes.byteLength;
      chunks.push(bytes);
    }
    return total > maxBytes
      ? undefined
      : Buffer.concat(chunks).toString("utf8");
  } finally {
    await file.close();
  }
}

function parse(text: string): MutationReportRead {
  let value: unknown;
  try {
    value = JSON.parse(text);
  } catch {
    return { kind: "invalid" };
  }
  const parsed = reportSchema.safeParse(value);
  if (!parsed.success) return { kind: "invalid" };
  return {
    kind: "report",
    mutants: Object.entries(parsed.data.files).flatMap(([path, { mutants }]) =>
      mutants.map((mutant) => ({ path, ...mutant })),
    ),
  };
}

/**
 * ミューテーションテストの報告のファイルを、消して読む `MutationReportFile` を作る。
 *
 * 報告は、リポジトリのコマンドが書く。シンボリックリンクはたどらず、名前付きパイプでは待たない。
 *
 * @param maxBytes 読む大きさの上限(バイト)。省くと 64 MiB。
 * @returns 報告の ports。
 */
export function createMutationReportFile(
  maxBytes = MAX_BYTES,
): MutationReportFile {
  return {
    async clear(path) {
      // コマンドが同じ名前のフォルダを作っていても消す。
      await rm(path, { recursive: true, force: true });
    },
    async read(path) {
      try {
        const text = await readText(path, maxBytes);
        return text === undefined ? { kind: "unreadable" } : parse(text);
      } catch (error) {
        return { kind: hasCode(error, "ENOENT") ? "missing" : "unreadable" };
      }
    },
  };
}

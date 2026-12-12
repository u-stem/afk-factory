import type { WorkLogReader } from "@/server/application/ports/work-log-reader";
import { agentLogPath } from "@/server/application/run-paths";
import { parseWorkLogLine } from "@/server/infrastructure/agent/work-log-lines";

/** 読む大きさの上限(バイト)。ファイルがこれより大きければ、末尾からこの大きさまでを読む。 */
const WORK_LOG_MAX_BYTES = 8 * 1024 * 1024;

const NEWLINE = 0x0a;

// 先頭の行の後ろの位置。改行がなければ、末尾の位置を返す。
function firstLineEnd(bytes: Uint8Array): number {
  const newline = bytes.indexOf(NEWLINE);
  return newline === -1 ? bytes.length : newline + 1;
}

/**
 * 実行の出力(`agent.jsonl`)を、`Bun.file` で読む `WorkLogReader` を作る。
 *
 * 大きいファイルは、末尾から `maxBytes` までを読む。切れた先頭の行は捨て、`headCut` を立てる。
 * 改行のバイト(0x0A)は、UTF-8 の複数バイトの文字の中に現れないので、
 * 捨てる位置を改行で決めれば、文字の途中から読み始めない。
 *
 * @param options `dirs.runs` は、実行の場所を置くフォルダの絶対パス。`maxBytes` は、読む大きさの上限で、既定は `WORK_LOG_MAX_BYTES`。
 * @returns 実行の出力を読む ports。
 */
export function createWorkLogReader(options: {
  readonly dirs: { readonly runs: string };
  readonly maxBytes?: number | undefined;
}): WorkLogReader {
  const maxBytes = options.maxBytes ?? WORK_LOG_MAX_BYTES;
  return {
    async read(runId) {
      const file = Bun.file(agentLogPath(options.dirs, runId));
      if (!(await file.exists())) return { lines: [], headCut: false };
      const { size } = file;
      const headCut = size > maxBytes;
      // 切るときは、1バイト前から読む。直前が改行なら、先頭の行は欠けていないと分かるため。
      const from = headCut ? size - maxBytes - 1 : 0;
      const bytes = new Uint8Array(await file.slice(from, size).arrayBuffer());
      // 改行がなければ、読んだ範囲はすべて欠けた行の一部なので、何も残さない。
      const body = headCut ? bytes.subarray(firstLineEnd(bytes)) : bytes;
      const lines = new TextDecoder()
        .decode(body)
        .split("\n")
        .flatMap(parseWorkLogLine);
      return { lines, headCut };
    },
  };
}

import type {
  WorkLogReader,
  WorkLogSource,
} from "@/server/application/ports/work-log-reader";
import { agentLogPath } from "@/server/application/run-paths";
import {
  parseWorkLogLine,
  summarisedSessionOf,
} from "@/server/infrastructure/agent/work-log-lines";

/** 作業ログとして読む大きさの上限(バイト)。ファイルがこれより大きければ、末尾からこの大きさまでを読む。 */
const WORK_LOG_MAX_BYTES = 8 * 1024 * 1024;

const NEWLINE = 0x0a;

// 先頭の行の後ろの位置。改行がなければ、末尾の位置を返す。
function firstLineEnd(bytes: Uint8Array): number {
  const newline = bytes.indexOf(NEWLINE);
  return newline === -1 ? bytes.length : newline + 1;
}

/** ファイルの読み方。`Bun.file` と同じ形で、テストが、読む間にファイルが消える場面を作るために差し替える。 */
type FileAccess = {
  readonly size: number;
  slice(start: number, end: number): { arrayBuffer(): Promise<ArrayBuffer> };
};

// ファイルがないという失敗か。実行を消すと、読む間にファイルが消えうる。
function isMissingFile(error: unknown): boolean {
  return error instanceof Error && "code" in error && error.code === "ENOENT";
}

// 1行ずつの、ファイルの中の位置(バイト)と中身。`start` は、`bytes` の先頭のファイルの中の位置。
function* linesOf(
  bytes: Uint8Array,
  start: number,
): Generator<{ readonly offset: number; readonly text: string }> {
  const decoder = new TextDecoder();
  let position = 0;
  while (position < bytes.length) {
    const newline = bytes.indexOf(NEWLINE, position);
    const end = newline === -1 ? bytes.length : newline;
    yield {
      offset: start + position,
      text: decoder.decode(bytes.subarray(position, end)),
    };
    position = end + 1;
  }
}

/**
 * 実行の出力(`agent.jsonl`)を、`Bun.file` で読む `WorkLogReader` を作る。
 *
 * 大きいファイルは、末尾から `maxBytes` までを読む。切れた先頭の行は捨て、`headCut` を立てる。
 * 改行のバイト(0x0A)は、UTF-8 の複数バイトの文字の中に現れないので、
 * 捨てる位置を改行で決めれば、文字の途中から読み始めない。
 * 行の位置は、ファイルの先頭からのバイト数で、読む範囲が動いても変わらない(件の鍵に使う)。
 * ファイルがないことは、読む前に確かめない。Bun は、ないファイルを、投げずに大きさ 0 として読むので、
 * 大きさ 0 は、ないファイルと空のファイルを合わせて、空の素材にする。
 * 大きさを読んだ後、中身を読む前に、ファイルが消されたとき(タスクを完全に消すとき)だけは、読みが ENOENT で失敗する。
 * その失敗も、空の素材にする。ほかの失敗は、隠さずに投げる。
 * 要約の回数(`countSummaries`)は、`maxBytes` で切らずに、ファイルの全体から数える。
 *
 * @param options `dirs.runs` は、実行の場所を置くフォルダの絶対パス。`maxBytes` は、読む大きさの上限で、既定は `WORK_LOG_MAX_BYTES`。
 *   `openFile` は、パスからファイルを開く関数で、既定は `Bun.file`。
 * @returns 実行の出力を読む ports。
 */
export function createWorkLogReader(options: {
  readonly dirs: { readonly runs: string };
  readonly maxBytes?: number | undefined;
  readonly openFile?: ((path: string) => FileAccess) | undefined;
}): WorkLogReader {
  const maxBytes = options.maxBytes ?? WORK_LOG_MAX_BYTES;
  const openFile = options.openFile ?? ((path: string) => Bun.file(path));
  // 実行の出力を開いて読む。ファイルがなければ `missing` を返す。
  const readOutput = async <T>(
    runId: string,
    missing: T,
    read: (file: FileAccess) => Promise<T>,
  ): Promise<T> => {
    const file = openFile(agentLogPath(options.dirs, runId));
    try {
      return file.size === 0 ? missing : await read(file);
    } catch (error) {
      if (isMissingFile(error)) return missing;
      throw error;
    }
  };
  return {
    read: (runId) =>
      readOutput<WorkLogSource>(
        runId,
        { lines: [], headCut: false },
        async (file) => {
          const { size } = file;
          const headCut = size > maxBytes;
          // 切るときは、1バイト前から読む。直前が改行なら、先頭の行は欠けていないと分かるため。
          const from = headCut ? size - maxBytes - 1 : 0;
          const bytes = new Uint8Array(
            await file.slice(from, size).arrayBuffer(),
          );
          // 改行がなければ、読んだ範囲はすべて欠けた行の一部なので、何も残さない。
          const skipped = headCut ? firstLineEnd(bytes) : 0;
          const lines = [...linesOf(bytes.subarray(skipped), from + skipped)];
          return {
            lines: lines.flatMap(({ offset, text }) =>
              parseWorkLogLine(text, offset),
            ),
            headCut,
          };
        },
      ),
    countSummaries: (runId, sessionId) =>
      readOutput(runId, 0, async (file) => {
        const bytes = new Uint8Array(
          await file.slice(0, file.size).arrayBuffer(),
        );
        let count = 0;
        for (const { text } of linesOf(bytes, 0)) {
          if (summarisedSessionOf(text) === sessionId) count += 1;
        }
        return count;
      }),
  };
}

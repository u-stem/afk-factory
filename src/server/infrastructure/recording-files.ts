import { constants } from "node:fs";
import { type FileHandle, lstat, open, rm } from "node:fs/promises";

import type {
  RecordingFiles,
  RecordingVideos,
} from "@/server/application/ports/recording-files";
import { videoProblem } from "@/server/domain/recording";

// 1回に読む大きさ(バイト)。録画の全体を、メモリに載せないため。
const CHUNK_BYTES = 256 * 1024;

// 開いたファイルの先頭から `bytes` バイトを、読む側が求めた分だけ読む流れを作る。終わるか、やめたら、ファイルを閉じる。
// 途中で短くなったら、流れを失敗にする。欠けた録画を、終わりまで届いたものとして渡さないため。
function streamOf(file: FileHandle, bytes: number): ReadableStream<Uint8Array> {
  let position = 0;
  let closing: Promise<void> | undefined;
  const close = () => (closing ??= file.close());
  return new ReadableStream<Uint8Array>(
    {
      async pull(controller) {
        try {
          const buffer = new Uint8Array(
            Math.min(CHUNK_BYTES, bytes - position),
          );
          const { bytesRead } = await file.read(
            buffer,
            0,
            buffer.byteLength,
            position,
          );
          if (bytesRead === 0) {
            throw new Error("The recording became shorter while it was read");
          }
          position += bytesRead;
          controller.enqueue(buffer.subarray(0, bytesRead));
        } catch (error) {
          await close();
          throw error;
        }
        if (position < bytes) return;
        await close();
        controller.close();
      },
      cancel: close,
    },
    // 読む側が求めるまで、読まない。
    { highWaterMark: 0 },
  );
}

/**
 * 録画の台本と録画のファイルを、確かめ、消し、画面に返すために開く口を作る。
 *
 * 台本はエージェントが、録画はリポジトリのコマンドが書く。どちらも信頼せず、種類と大きさだけを見る。
 *
 * @returns 録画のファイルの ports。
 */
export function createRecordingFiles(): RecordingFiles & RecordingVideos {
  return {
    async sizeOf(path) {
      try {
        const stats = await lstat(path);
        return stats.isFile() ? stats.size : undefined;
      } catch {
        return undefined;
      }
    },
    async clear(path) {
      // コマンドが同じ名前のフォルダを作っていても消す。
      await rm(path, { recursive: true, force: true });
    },
    async open(path) {
      try {
        const file = await open(
          path,
          constants.O_RDONLY | constants.O_NOFOLLOW | constants.O_NONBLOCK,
        );
        const stats = await file.stat();
        if (stats.isFile() && videoProblem(stats.size) === undefined) {
          return streamOf(file, stats.size);
        }
        await file.close();
        return undefined;
      } catch {
        return undefined;
      }
    },
  };
}

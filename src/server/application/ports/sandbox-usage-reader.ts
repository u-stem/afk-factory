import type { SandboxUsage } from "@/server/domain/sandbox-usage";

/** 動いている VM の中の様子を読む。 */
export interface SandboxUsageReader {
  /**
   * VM の中の、メモリとコンテナを読む。
   *
   * 止まっている VM を渡すと、起こしてしまう。動いているものだけを渡す。
   *
   * @param name VM の名前。
   * @returns 中の様子。読めなければ undefined。例外は投げない。
   */
  read(name: string): Promise<SandboxUsage | undefined>;
}

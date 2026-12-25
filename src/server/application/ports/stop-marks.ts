import type { StopMark } from "@/server/domain/server-start";

/** サーバーを止める側が残した印を読む口。どの操作も投げない。 */
export interface StopMarks {
  /**
   * 残っている印を読む。
   *
   * @returns 印。ないときと、読めないときは空。読めない印だけを除く。
   */
  read(): readonly StopMark[];
  /** 印を、すべて片づける。 */
  clear(): void;
}

import { autoResumeAtMs } from "@/server/application/paused-runs";
import type { Run } from "@/server/application/ports/run-repository";

// 時刻は ISO の文字列にする。分からない時刻と、省いた時刻は、null で返す。
export function toIsoOrNull(date: Date | null | undefined): string | null {
  return date == null ? null : date.toISOString();
}

// 利用の上限で止めた実行が、再開してよくなる時刻。解除の時刻が知らされていなければ、止めた時刻から決めた値になる。
export function resumesAtOf(
  run: Pick<Run, "pauseReason" | "pausedAt" | "resumeAt">,
): string | null {
  const ms = autoResumeAtMs(run);
  return ms === null ? null : new Date(ms).toISOString();
}

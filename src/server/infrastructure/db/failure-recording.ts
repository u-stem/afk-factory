import { and, eq, lt } from "drizzle-orm";

import type { AppDatabase } from "@/server/infrastructure/db/open-database";
import { failureRecording } from "@/server/infrastructure/db/schema";

// `failure_recording` の、記録の種類。
type RecordingSubject = "internal_errors" | "server_starts";

type Writer = Pick<AppDatabase, "insert" | "update">;

/**
 * 記録を始めた時刻を残す。すでに残っていれば、変えない。
 *
 * @param db 接続か、トランザクション。
 * @param subject 記録の種類。
 * @param at 始めた時刻。
 */
export function beginFailureRecording(
  db: Writer,
  subject: RecordingSubject,
  at: Date,
): void {
  db.insert(failureRecording)
    .values({ subject, since: at })
    .onConflictDoNothing()
    .run();
}

/**
 * 記録が揃っている始まりの時刻を読む。
 *
 * @param db 接続か、トランザクション。
 * @param subject 記録の種類。
 * @returns 時刻。まだ始めていなければ null。
 */
export function failureRecordedSince(
  db: Pick<AppDatabase, "select">,
  subject: RecordingSubject,
): Date | null {
  return (
    db
      .select({ since: failureRecording.since })
      .from(failureRecording)
      .where(eq(failureRecording.subject, subject))
      .get()?.since ?? null
  );
}

/**
 * 古い記録を消したときに、記録が揃っている始まりを、消した境まで進める。境より後に始めた記録は、変えない。
 *
 * @param db 記録を消すのと同じトランザクション。
 * @param subject 記録の種類。
 * @param before 消した境の時刻。
 */
export function advanceFailureRecording(
  db: Writer,
  subject: RecordingSubject,
  before: Date,
): void {
  db.update(failureRecording)
    .set({ since: before })
    .where(
      and(
        eq(failureRecording.subject, subject),
        lt(failureRecording.since, before),
      ),
    )
    .run();
}

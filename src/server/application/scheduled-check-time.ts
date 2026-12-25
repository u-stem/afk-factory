import type { Clock } from "@/server/application/ports/clock";
import type { LocalCalendar } from "@/server/application/ports/local-calendar";
import { nextDays, type Schedule } from "@/server/domain/scheduled-check";

/**
 * 定期の確認を次に流す、今より後のいちばん早い時刻を決める。
 *
 * 過ぎた回は、何回分あっても数えない。止まっていた後に、まとめて流さないためである。
 *
 * @param deps この Mac の暦と、時刻。
 * @param schedule 間隔と時刻。
 */
export function nextDueAt(
  deps: { readonly calendar: LocalCalendar; readonly clock: Clock },
  schedule: Schedule,
): Date {
  const { calendar } = deps;
  const now = deps.clock.now();
  const [first, second] = nextDays(schedule, calendar.dateOf(now));
  const due = calendar.instantOf(first, schedule.minuteOfDay);
  return due.getTime() > now.getTime()
    ? due
    : calendar.instantOf(second, schedule.minuteOfDay);
}

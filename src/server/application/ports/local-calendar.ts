import type {
  CalendarDate,
  CalendarDay,
} from "@/server/domain/scheduled-check";

/** この Mac の時間帯の暦。人が決めた曜日と時刻を、時刻の値に直すために使う。 */
export interface LocalCalendar {
  /** 時刻が当たる、この Mac の日。 */
  dateOf(at: Date): CalendarDate;
  /**
   * この Mac の日と、0時からの分を、時刻にする。
   *
   * 月の日数を超える日は、次の月の日として読む。夏時間でなくなる時刻は、進んだ後の時刻にする。
   */
  instantOf(day: CalendarDay, minuteOfDay: number): Date;
}

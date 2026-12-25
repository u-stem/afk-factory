import type { LocalCalendar } from "@/server/application/ports/local-calendar";

/** この Mac の時間帯で答える `LocalCalendar`。 */
export const systemCalendar: LocalCalendar = {
  dateOf: (at) => ({
    year: at.getFullYear(),
    month: at.getMonth() + 1,
    day: at.getDate(),
    weekday: at.getDay(),
  }),
  instantOf: ({ year, month, day }, minuteOfDay) =>
    new Date(year, month - 1, day, 0, minuteOfDay),
};

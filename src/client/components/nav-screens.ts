import {
  BookOpenIcon,
  CalendarClockIcon,
  ChartColumnIcon,
  LightbulbIcon,
  ListTodoIcon,
  type LucideIcon,
  SlidersHorizontalIcon,
} from "lucide-react";

import { SCHEDULED_CHECKS_PATH } from "@/shared/scheduled-check-path";

/** サイドバーに並べる行き先。 */
export type NavScreen = {
  readonly to:
    "/" | "/docs" | "/proposals" | "/scheduled-checks" | "/settings" | "/stats";
  readonly icon: LucideIcon;
  readonly label: string;
  /** 指すか触れたときに、押すのを待たずに読み始めるか。読むのに時間のかかる画面だけに付ける。 */
  readonly readsAhead?: boolean;
};

/** サイドバーと、スマホの下の帯と「メニュー」の画面が並べる、行き先の名前とアイコン。 */
export const NAV_SCREENS = {
  workItems: { to: "/", icon: ListTodoIcon, label: "タスク" },
  stats: {
    to: "/stats",
    icon: ChartColumnIcon,
    label: "統計",
    readsAhead: true,
  },
  proposals: { to: "/proposals", icon: LightbulbIcon, label: "提案" },
  scheduledChecks: {
    to: SCHEDULED_CHECKS_PATH,
    icon: CalendarClockIcon,
    label: "点検",
  },
  docs: { to: "/docs", icon: BookOpenIcon, label: "ドキュメント" },
  settings: { to: "/settings", icon: SlidersHorizontalIcon, label: "設定" },
} as const satisfies Record<string, NavScreen>;

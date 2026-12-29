import {
  CalendarClockIcon,
  CircleAlertIcon,
  CircleDashedIcon,
  type LucideIcon,
  PowerOffIcon,
} from "lucide-react";

import type { CheckSectionId } from "@/client/features/products/lib/scheduled-check-sections";

/** 区切りのアイコン。一覧の見出しと、詳細の、名前の上のラベルが使う。 */
export const CHECK_SECTION_ICONS = {
  attention: CircleAlertIcon,
  planned: CalendarClockIcon,
  unset: CircleDashedIcon,
  disabled: PowerOffIcon,
} as const satisfies Record<CheckSectionId, LucideIcon>;

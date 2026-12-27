import {
  CircleAlertIcon,
  CircleCheckIcon,
  CircleQuestionMarkIcon,
  CircleSlashIcon,
  type LucideIcon,
  MessageSquareReplyIcon,
  WrenchIcon,
} from "lucide-react";

import type { ShownFixStatus } from "@/client/features/work-items/lib/finding-list";

/** 指摘の直し方の状態のアイコン。色では分けないので、形と文字で示す。飾りなので、読み上げは、隣に置く文字が担う。 */
export const FINDING_FIX_ICONS = {
  fixing: WrenchIcon,
  fixed: CircleCheckIcon,
  declined: CircleSlashIcon,
  answered: MessageSquareReplyIcon,
  failed: CircleAlertIcon,
  unfixed: CircleAlertIcon,
  unconfirmed: CircleQuestionMarkIcon,
} as const satisfies Record<ShownFixStatus, LucideIcon>;

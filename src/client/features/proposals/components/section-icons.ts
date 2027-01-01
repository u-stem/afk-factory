import {
  CircleCheckIcon,
  CircleDotIcon,
  CircleSlashIcon,
  type LucideIcon,
  RepeatIcon,
} from "lucide-react";

import type { AuditProposalState } from "@/shared/api-types";

/** 案の状態のアイコン。一覧の区切りの見出しと、詳細の、題の上のラベルが使う。 */
export const STATE_ICONS = {
  candidate: RepeatIcon,
  linked: CircleCheckIcon,
  once: CircleDotIcon,
  dismissed: CircleSlashIcon,
} as const satisfies Record<AuditProposalState, LucideIcon>;

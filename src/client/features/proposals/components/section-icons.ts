import {
  BugIcon,
  CircleCheckIcon,
  CircleDotIcon,
  CircleSlashIcon,
  type LucideIcon,
  RepeatIcon,
  RotateCcwIcon,
  TriangleAlertIcon,
} from "lucide-react";

import type { ProposalSectionId } from "@/client/features/proposals/lib/proposal-sections";

/** 区切りのアイコン。一覧の見出しと、詳細の、題の上のラベルが使う。 */
export const SECTION_ICONS = {
  defects: BugIcon,
  critical: TriangleAlertIcon,
  again: RotateCcwIcon,
  repeated: RepeatIcon,
  once: CircleDotIcon,
  linked: CircleCheckIcon,
  dismissed: CircleSlashIcon,
} as const satisfies Record<ProposalSectionId, LucideIcon>;

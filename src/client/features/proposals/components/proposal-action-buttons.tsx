import {
  CircleSlashIcon,
  type LucideIcon,
  PlusIcon,
  Undo2Icon,
} from "lucide-react";

import { PageActionButtons } from "@/client/components/page-action-buttons";
import type { TreatmentActionControl } from "@/client/features/proposals/hooks/use-treatment-actions";
import {
  PROPOSAL_ACTION_LABELS,
  type ProposalAction,
} from "@/client/features/proposals/lib/proposal-actions";

/** 操作のアイコン。ボタンと、コマンドパレットが使う。 */
export const PROPOSAL_ACTION_ICONS = {
  make: PlusIcon,
  dismiss: CircleSlashIcon,
  reopen: Undo2Icon,
} as const satisfies Record<ProposalAction, LucideIcon>;

/**
 * 提案と不具合の詳細の、操作のボタンの並び。
 *
 * @param props.actions 操作。先頭が、主な操作である。
 * @param props.floating 下に浮かせるか。
 */
export function ProposalActionButtons({
  actions,
  control: { running, pending, start },
  floating = false,
}: {
  actions: readonly ProposalAction[];
  control: TreatmentActionControl;
  floating?: boolean;
}) {
  return (
    <PageActionButtons
      floating={floating}
      actions={actions.map((action) => ({
        id: action,
        label: PROPOSAL_ACTION_LABELS[action],
        icon: PROPOSAL_ACTION_ICONS[action],
        primary: action === "make",
        busy: running === action,
        disabled: false,
        pending: pending && running === action,
        onPress: () => void start(action),
      }))}
    />
  );
}

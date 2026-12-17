import { Link } from "@tanstack/react-router";
import { PlusIcon } from "lucide-react";
import { m } from "motion/react";
import { useEffect, useRef } from "react";

import { PendingLabel } from "@/client/components/pending-label";
import { Button } from "@/client/components/ui/button";
import {
  PROPOSAL_ACTION_ATTRIBUTE,
  useAddFromProposal,
} from "@/client/features/proposals/hooks/use-add-from-proposal";
import {
  ADD_FROM_PROPOSAL_TEXTS,
  type ProposalAction,
} from "@/client/features/proposals/lib/audit-view";
import { usePrefersReducedMotion } from "@/client/hooks/use-reduced-motion";
import { isFocusLost } from "@/client/lib/main-content";
import { MOTION_BUTTON_TRANSITION, tapMotion } from "@/client/lib/motion";
import { cn } from "@/client/lib/utils";

// 結んだ項目の番号のリンクの見た目。作業項目の詳細の、属性の行のリンクと同じにする(`detail-linked-properties.tsx`)。
// 機能は、ほかの機能を import できないので、同じ class を、ここにも持つ。
const ITEM_LINK_CLASS_NAME =
  "min-w-0 rounded-sm font-medium tabular-nums underline-offset-4 outline-none hover:underline focus-visible:ring-[3px] focus-visible:ring-ring/50";

// 選択欄(`AuditTreatmentSelect`)と同じ幅と左の余白。選択欄の下に、そろえて置くため。
const COLUMN_CLASS_NAME = "w-[8.5rem] px-3";

// 「作業項目を足す」のボタン。選択欄より控えめにするため、枠も地もない小さなボタンにする。
// 下書きを読んでいる間は、押せない見た目と読み上げ(`aria-disabled`、`aria-busy`)にして、フォーカスは受けたまま残す。
function AddButton({
  number,
  onFocusChange,
}: {
  number: number;
  onFocusChange: (focused: boolean) => void;
}) {
  const reduceMotion = usePrefersReducedMotion();
  const add = useAddFromProposal(number);
  return (
    <Button
      asChild
      variant="ghost"
      size="xs"
      className={cn(
        "relative w-[8.5rem] justify-start px-3 text-[13px] font-normal text-muted-foreground hover:text-foreground",
        // 押せない見た目のときは、ホバーで地の色を変えない。押せるように見えてしまうため。
        "aria-disabled:cursor-not-allowed aria-disabled:opacity-50 aria-disabled:hover:bg-transparent aria-disabled:hover:text-muted-foreground",
        MOTION_BUTTON_TRANSITION,
      )}
    >
      <m.button
        type="button"
        {...{ [PROPOSAL_ACTION_ATTRIBUTE]: number }}
        {...(add.loading ? {} : tapMotion(reduceMotion))}
        onClick={() => void add.start()}
        onFocus={() => onFocusChange(true)}
        onBlur={() => onFocusChange(false)}
        aria-busy={add.loading || undefined}
        aria-disabled={add.loading || undefined}
      >
        <PendingLabel
          pending={add.pending}
          pendingText={ADD_FROM_PROPOSAL_TEXTS.pending}
        >
          <PlusIcon aria-hidden="true" />
          {ADD_FROM_PROPOSAL_TEXTS.button}
        </PendingLabel>
      </m.button>
    </Button>
  );
}

/**
 * 案の行の、作業項目の操作。扱いの選択欄の下に置く。
 *
 * 出すものは、`proposalAction` が決める。結んだ項目があればリンク(番号と状態)、対応する案は「作業項目を足す」のボタンを出す。
 * 結んだ項目が完了した後に再発した案は、リンクとボタンを、リンクを上にして並べる。
 * ボタンを押すと、案から作った下書きで、足すダイアログを開く(`useAddFromProposal`)。
 * ボタンにフォーカスがあるまま、足した項目へのリンクに替わったときは、フォーカスをリンクへ移す。
 * フォーカスが行き場を失ったときだけ移す。あなたがほかへ移したフォーカスは、動かさない。
 *
 * @param props.number 案の番号。
 * @param props.action 出す操作。
 */
export function AuditProposalWorkItem({
  number,
  action,
}: {
  number: number;
  action: ProposalAction;
}) {
  // ボタンにフォーカスがあるか。ボタンが外れても blur は届かないので、外れた後も、最後の値が残る。
  const buttonFocused = useRef(false);
  const link = useRef<HTMLAnchorElement>(null);
  const hasLink = action.link !== null;
  useEffect(() => {
    if (!hasLink) return;
    if (buttonFocused.current && isFocusLost(document.activeElement)) {
      link.current?.focus({ preventScroll: true });
    }
    buttonFocused.current = false;
  }, [hasLink]);

  return (
    <>
      {action.link !== null && (
        <p
          className={cn(
            COLUMN_CLASS_NAME,
            "flex h-6 items-baseline gap-x-2 text-[13px]",
          )}
        >
          <Link
            ref={link}
            to="/items/$id"
            params={{ id: action.link.id }}
            {...{ [PROPOSAL_ACTION_ATTRIBUTE]: number }}
            data-arrival-focus={`/items/${action.link.id}`}
            className={ITEM_LINK_CLASS_NAME}
          >
            {action.link.number}
          </Link>
          <span className="min-w-0 truncate text-muted-foreground">
            {action.link.status}
          </span>
        </p>
      )}
      {action.add && (
        <AddButton
          number={number}
          onFocusChange={(focused) => {
            buttonFocused.current = focused;
          }}
        />
      )}
    </>
  );
}

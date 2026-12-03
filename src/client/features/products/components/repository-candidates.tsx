import { m } from "motion/react";
import { useId } from "react";

import {
  BelowFieldReveal,
  PendingLabel,
} from "@/client/components/form-feedback";
import { Phrases } from "@/client/components/phrases";
import { Button } from "@/client/components/ui/button";
import type { RepositoryCandidate } from "@/client/features/products/api/products-api";
import { REPOSITORY_AMBIGUOUS_MESSAGE } from "@/client/features/products/lib/product-errors";
import { candidateForkNote } from "@/client/features/products/lib/repository-input";
import { usePrefersReducedMotion } from "@/client/hooks/use-reduced-motion";
import { MOTION_BUTTON_TRANSITION, tapMotion } from "@/client/lib/motion";
import { cn } from "@/client/lib/utils";

function CandidateItem({
  candidate,
  saving,
  pending,
  onChoose,
}: {
  candidate: RepositoryCandidate;
  saving: boolean;
  pending: boolean;
  onChoose: (fullName: string) => void;
}) {
  const noteId = useId();
  const reduceMotion = usePrefersReducedMotion();
  const note = candidateForkNote(candidate);

  return (
    // 狭い幅では、フォークの添え書きをボタンの下へ折り返す。
    <li className="flex flex-wrap items-center gap-x-3 gap-y-1">
      {/* 長い名前でも欄の幅に収まるよう、ボタンの中で文節の切れ目で折り返す。 */}
      <Button
        asChild
        variant="outline"
        size="sm"
        className={cn(
          "relative h-auto min-h-8 max-w-full justify-start py-1.5 text-left whitespace-normal",
          MOTION_BUTTON_TRANSITION,
        )}
      >
        <m.button
          type="button"
          onClick={() => onChoose(candidate.fullName)}
          aria-busy={saving || undefined}
          aria-describedby={note === undefined ? undefined : noteId}
          {...tapMotion(reduceMotion)}
        >
          <PendingLabel pending={pending}>
            <Phrases text={`${candidate.fullName} を登録`} />
          </PendingLabel>
        </m.button>
      </Button>
      {note !== undefined && (
        <span id={noteId} className="text-[13px] text-muted-foreground">
          <Phrases text={note} />
        </span>
      )}
    </li>
  );
}

/**
 * 名前だけの入力が、2つ以上の owner で見つかったときの候補。各候補は、その正式な表記で登録するボタンにする。
 *
 * 押すと、通常の登録と同じ流れで、gh でもう一度確かめてから登録する。保存中の表示は、押した候補にだけ出す。
 * 出入りは、欄のエラーと同じ箱(`BelowFieldReveal`)で動かす。候補が別の候補に替わるときは、箱を残して中身だけが替わる。
 */
export function RepositoryCandidates({
  candidates,
  choosing,
  saving,
  pending,
  onChoose,
}: {
  candidates: readonly RepositoryCandidate[];
  choosing: string | undefined;
  saving: boolean;
  pending: boolean;
  onChoose: (fullName: string) => void;
}) {
  return (
    <BelowFieldReveal show={candidates.length > 0}>
      <div className="pt-2">
        <p className="text-[13px] text-pretty text-muted-foreground">
          <Phrases text={REPOSITORY_AMBIGUOUS_MESSAGE} />
        </p>
        <ul className="mt-2 flex flex-col gap-2">
          {candidates.map((candidate) => (
            <CandidateItem
              key={candidate.fullName}
              candidate={candidate}
              saving={saving && choosing === candidate.fullName}
              pending={pending && choosing === candidate.fullName}
              onChoose={onChoose}
            />
          ))}
        </ul>
      </div>
    </BelowFieldReveal>
  );
}

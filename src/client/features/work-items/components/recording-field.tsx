import { useId } from "react";

import {
  BelowFieldReveal,
  FieldError,
} from "@/client/components/form-feedback";
import { Phrases } from "@/client/components/phrases";
import { Checkbox } from "@/client/components/ui/checkbox";
import { Label } from "@/client/components/ui/label";
import { FIELD_LABELS, RECORDING_NOTE } from "@/shared/work-item-labels";

/**
 * 「録画を残す」の欄。チェックボックスの右に、いつ録るかの説明を添える。
 *
 * 出入りは、ほかの条件で出る欄と同じく、高さごと動かす。
 * 出さない条件のときも、エラーがあれば出す。変えられなくなった後に断られたときに、エラーの文が行き場をなくさないため。
 * 名前は、行全体を押せるラベルである。「ファクトリーに任せる」の行と同じ作りにする。
 */
export function RecordingField({
  id,
  show,
  checked,
  onChange,
  elementRef,
  error,
  errorId,
}: {
  id: string;
  show: boolean;
  checked: boolean;
  onChange: (checked: boolean) => void;
  elementRef: (element: HTMLButtonElement | null) => void;
  error: string | undefined;
  errorId: string;
}) {
  const noteId = useId();
  const invalid = error !== undefined;
  return (
    <BelowFieldReveal show={show || invalid}>
      {/* 上の欄との隙間は、動く箱の中に持たせる。 */}
      <div className="pt-4">
        <div className="relative grid min-h-6 grid-cols-[1rem_max-content_1fr] items-center gap-x-2.5">
          <Checkbox
            id={id}
            ref={elementRef}
            checked={checked}
            aria-invalid={invalid || undefined}
            aria-describedby={invalid ? `${noteId} ${errorId}` : noteId}
            // 断られて運ばれたとき、下のエラーの文が、固定したフッターに隠れないようにする。
            className="scroll-mb-12"
            onCheckedChange={(next) => onChange(next === true)}
          />
          <Label
            htmlFor={id}
            className="font-normal whitespace-nowrap after:absolute after:inset-0"
          >
            {FIELD_LABELS.recording}
          </Label>
          <span
            id={noteId}
            className="min-w-0 text-sm text-pretty text-muted-foreground"
          >
            <Phrases text={RECORDING_NOTE} />
          </span>
        </div>
        <FieldError id={errorId} message={error} />
      </div>
    </BelowFieldReveal>
  );
}

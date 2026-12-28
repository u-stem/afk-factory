import { FieldError } from "@/client/components/form-feedback";
import {
  ChipErrors,
  chipsOf,
  FieldChip,
} from "@/client/features/work-items/components/field-chip";
import { FieldMenu } from "@/client/features/work-items/components/field-menu";
import type { ErrorField } from "@/client/features/work-items/lib/form-errors";
import type { WorkItemInputs } from "@/client/features/work-items/lib/work-item-inputs";

/**
 * スマホでない幅の入力の窓で、題と説明のほかの欄を、札にして、紙の下に並べる。
 *
 * 札を押すと、その隣にメニューか面が開き、そこで選ぶ(`FieldMenu`)。
 * 入りきらない札は、次の行へ折り返す。選べるものを、いつもすべて見せるため。
 * 流れてきた説明の文は、並びの上で、地の色へ溶かす。
 *
 * @param errorId 欄のエラーの文の ID を作る関数。
 * @param emptied 開いたまま、入力を空に戻した回数。開いている面を、次のタスクに残さない。
 */
export function PaperChips({
  inputs,
  errorId,
  emptied,
}: {
  inputs: WorkItemInputs;
  errorId: (field: ErrorField) => string;
  emptied: number;
}) {
  const { errors, session } = inputs;
  const chips = chipsOf(inputs, undefined);
  return (
    <div className="relative z-10 shrink-0 px-6 pb-3 before:pointer-events-none before:absolute before:inset-x-0 before:bottom-full before:h-4 before:bg-linear-to-t before:from-background before:to-transparent">
      <FieldError
        key={`description-${session}`}
        id={errorId("description")}
        message={errors.fields.description}
      />
      <ChipErrors chips={chips} inputs={inputs} errorId={errorId} />
      <ul
        role="list"
        aria-label="タスクの項目"
        className="flex flex-wrap gap-2 pt-2"
      >
        {chips.map((chip) => {
          const { field } = chip;
          const button = (
            <FieldChip chip={chip} inputs={inputs} errorId={errorId} />
          );
          return (
            <li key={field} className="flex">
              {/* 変えられない種別は、開くものを持たない。 */}
              {field === "images" ||
              (field === "kind" && inputs.kindChoices === null) ? (
                button
              ) : (
                <FieldMenu
                  key={`${session}-${emptied}`}
                  field={field}
                  inputs={inputs}
                >
                  {button}
                </FieldMenu>
              )}
            </li>
          );
        })}
      </ul>
    </div>
  );
}

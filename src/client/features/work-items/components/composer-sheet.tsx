import { useEffect, useId, useState } from "react";

import { BottomSheet } from "@/client/components/bottom-sheet";
import { FieldNote } from "@/client/components/form-feedback";
import { SheetCheckRow, SheetRows } from "@/client/components/sheet-rows";
import { CauseList } from "@/client/features/work-items/components/cause-list";
import { ChoiceMark } from "@/client/features/work-items/components/choice-mark";
import { DescriptionPreviewBody } from "@/client/features/work-items/components/description-field";
import { StartAfterPicker } from "@/client/features/work-items/components/start-after-picker";
import { useCauseCandidates } from "@/client/features/work-items/hooks/use-cause-candidates";
import type { Composer } from "@/client/features/work-items/hooks/use-composer";
import {
  COMPOSER_FIELD_LABELS,
  type ComposerField,
} from "@/client/features/work-items/lib/composer-chips";
import {
  type ChoiceField,
  fieldChoicesOf,
  UNDECIDED_KEY,
} from "@/client/features/work-items/lib/field-choices";
import type { WorkItemInputs } from "@/client/features/work-items/lib/work-item-inputs";

type PageProps = { inputs: WorkItemInputs; close: () => void };

// 並んだ選択肢から選ぶ欄。1つを選ぶ欄は、選んだら閉じる。いくつも選べる欄は、閉じずに、続けて選べるようにする。
function ChoicePage({
  field,
  inputs,
  close,
}: PageProps & { field: ChoiceField }) {
  const noteId = useId();
  const { multiple, choices, note } = fieldChoicesOf(field, inputs);
  return (
    <>
      <SheetRows>
        {choices.map((choice) => (
          <SheetCheckRow
            key={choice.key}
            role={multiple ? "checkbox" : "radio"}
            checked={choice.checked}
            disabled={choice.disabled}
            note={choice.note}
            onPress={() => {
              choice.choose();
              if (!multiple) close();
            }}
          >
            <ChoiceMark
              mark={choice.mark}
              place="palette"
              className="size-5 text-muted-foreground"
            />
            <span
              className={
                choice.key === UNDECIDED_KEY
                  ? "text-muted-foreground"
                  : "truncate"
              }
            >
              {choice.label}
            </span>
          </SheetCheckRow>
        ))}
      </SheetRows>
      <div className="px-3">
        <FieldNote id={noteId} parts={note} />
      </div>
    </>
  );
}

function CausePage({ inputs, close }: PageProps) {
  const listId = useId();
  const { state, load } = useCauseCandidates(inputs.causedByOwnerId);
  useEffect(load, [load]);
  return (
    <CauseList
      id={listId}
      state={state}
      value={inputs.values.causedBy}
      onChoose={(cause) => {
        inputs.onCausedByChange(cause);
        close();
      }}
      listClassName="max-h-[min(45svh,24rem)] min-h-48"
    />
  );
}

function StartAfterPage({ inputs, close }: PageProps) {
  // 候補と、選べる日は、開いている間は変えない。
  const [now] = useState(() => new Date());
  return (
    <StartAfterPicker
      value={inputs.values.startAfter}
      now={now}
      onChange={inputs.onStartAfterChange}
      onDone={close}
    />
  );
}

function SheetPage({
  field,
  ...props
}: PageProps & { field: Exclude<ComposerField, "images"> }) {
  if (field === "causedBy") return <CausePage {...props} />;
  if (field === "startAfter") return <StartAfterPage {...props} />;
  return <ChoicePage field={field} {...props} />;
}

/**
 * スマホの入力の画面で、札から開く面と、プレビューの面。
 *
 * @param open 入力の画面が開いているか。画面を移って閉じたときに、面も一緒に閉じるため。
 */
export function ComposerSheets({
  open,
  composer: { sheet, preview },
  inputs,
}: {
  open: boolean;
  composer: Composer;
  inputs: WorkItemInputs;
}) {
  const { description } = inputs.values;
  return (
    <>
      <BottomSheet
        open={open && sheet.open}
        onOpenChange={(next) => {
          if (!next) sheet.close();
        }}
        title={COMPOSER_FIELD_LABELS[sheet.field]}
      >
        <div className="-mx-3">
          {sheet.field !== "images" && (
            <SheetPage
              field={sheet.field}
              inputs={inputs}
              close={sheet.close}
            />
          )}
        </div>
      </BottomSheet>
      <BottomSheet
        open={open && preview.open}
        onOpenChange={preview.onOpenChange}
        title="プレビュー"
      >
        <DescriptionPreviewBody
          source={inputs.previewOf?.(description) ?? description}
        />
      </BottomSheet>
    </>
  );
}

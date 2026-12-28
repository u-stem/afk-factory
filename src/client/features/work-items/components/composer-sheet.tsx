import { XIcon } from "lucide-react";
import { useEffect, useId, useState } from "react";

import { BottomSheet } from "@/client/components/bottom-sheet";
import { FieldHint, FieldNote } from "@/client/components/form-feedback";
import { ProductMark } from "@/client/components/product-mark";
import {
  SHEET_ROW,
  SheetCheckRow,
  SheetRows,
} from "@/client/components/sheet-rows";
import { CauseList } from "@/client/features/work-items/components/cause-picker";
import { DescriptionPreviewBody } from "@/client/features/work-items/components/description-field";
import { KindIcon } from "@/client/features/work-items/components/kind-status-label";
import { StartAfterPicker } from "@/client/features/work-items/components/start-after-picker";
import { useCauseCandidates } from "@/client/features/work-items/hooks/use-cause-candidates";
import type { Composer } from "@/client/features/work-items/hooks/use-composer";
import {
  COMPOSER_FIELD_LABELS,
  type ComposerField,
} from "@/client/features/work-items/lib/composer-chips";
import type { WorkItemInputs } from "@/client/features/work-items/lib/work-item-inputs";
import {
  documentToggleHandler,
  shownPatternOf,
} from "@/client/features/work-items/lib/work-item-pattern";
import { repositoriesOf } from "@/client/features/work-items/lib/work-item-repository";
import { documentChoiceOf } from "@/shared/flow-pattern";
import { GATE_DOCUMENT_NAMES } from "@/shared/gate-document-text";
import {
  FACTORY_CHOICE_LABEL,
  FACTORY_CHOICE_PENDING_TEXT,
  FIELD_LABELS,
  KIND_LABELS,
  PRE_IMPLEMENTATION_LABELS,
  RECORDING_NOTE,
  UNDECIDED_TEXT,
} from "@/shared/work-item-labels";

type PageProps = { inputs: WorkItemInputs; close: () => void };

function UndecidedText() {
  return <span className="text-muted-foreground">{UNDECIDED_TEXT}</span>;
}

// プロダクトとリポジトリの面に共通の形。先頭に「未定」を置く。今の状態では変えられないときは、押せなくして、理由を添える。
function PlacementPage<
  T extends { readonly id: string; readonly name: string },
>({
  options,
  value,
  onChoose,
  marks,
  lockedNote,
  close,
}: {
  options: readonly T[];
  value: string | null;
  onChoose: (id: string | null) => void;
  marks: boolean;
  lockedNote: string | undefined;
  close: () => void;
}) {
  const noteId = useId();
  const locked = lockedNote !== undefined;
  const row = (id: string | null) => ({
    role: "radio" as const,
    checked: value === id,
    disabled: locked,
    onPress: () => {
      onChoose(id);
      close();
    },
  });
  return (
    <>
      <SheetRows>
        <SheetCheckRow {...row(null)}>
          <UndecidedText />
        </SheetCheckRow>
        {options.map(({ id, name }) => (
          <SheetCheckRow key={id} {...row(id)}>
            {marks && <ProductMark name={name} place="palette" />}
            <span className="truncate">{name}</span>
          </SheetCheckRow>
        ))}
      </SheetRows>
      <div className="px-3">
        <FieldHint id={noteId} message={lockedNote} />
      </div>
    </>
  );
}

function ProductPage({ inputs, close }: PageProps) {
  return (
    <PlacementPage
      options={inputs.products}
      value={inputs.productId}
      onChoose={inputs.onProductChange}
      marks
      lockedNote={inputs.placementLockedNote}
      close={close}
    />
  );
}

function RepositoryPage({ inputs, close }: PageProps) {
  return (
    <PlacementPage
      options={repositoriesOf(inputs.productId, inputs.products).map(
        (name) => ({ id: name, name }),
      )}
      value={inputs.repository}
      onChoose={inputs.onRepositoryChange}
      marks={false}
      lockedNote={inputs.placementLockedNote}
      close={close}
    />
  );
}

function KindPage({ inputs, close }: PageProps) {
  const noteId = useId();
  return (
    <>
      <SheetRows>
        {(inputs.kindChoices ?? []).map(({ kind, disabled }) => (
          <SheetCheckRow
            key={kind}
            role="radio"
            checked={inputs.values.kind === kind}
            disabled={disabled}
            onPress={() => {
              inputs.onKindChange(kind);
              close();
            }}
          >
            <KindIcon kind={kind} className="size-5 text-muted-foreground" />
            {KIND_LABELS[kind]}
          </SheetCheckRow>
        ))}
      </SheetRows>
      <div className="px-3">
        <FieldNote id={noteId} parts={inputs.kindNote} />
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

const DOCUMENT_NOTES = {
  requirements: "実装の前に要件を書いて、確認を待ちます",
  design: "実装の前に設計を書いて、確認を待ちます",
} as const;

// 2つの文書は、両方を選べるので、選んでも閉じない。
function FlowPage({ inputs }: PageProps) {
  const { values, factoryChoice, onPatternChange } = inputs;
  const shown = shownPatternOf(values.kind, values.pattern);
  const choice = documentChoiceOf(shown);
  return (
    <SheetRows>
      {factoryChoice !== undefined && (
        <SheetCheckRow
          role="checkbox"
          checked={factoryChoice.checked}
          // ファクトリーがもう選んだタスクでは、「着手の前に選びます」は当たらない。
          note={
            factoryChoice.checked && !factoryChoice.pending
              ? undefined
              : FACTORY_CHOICE_PENDING_TEXT
          }
          onPress={() => factoryChoice.onChange(!factoryChoice.checked)}
        >
          {FACTORY_CHOICE_LABEL}
        </SheetCheckRow>
      )}
      {GATE_DOCUMENT_NAMES.map((document) => (
        <SheetCheckRow
          key={document}
          role="checkbox"
          checked={choice[document]}
          note={DOCUMENT_NOTES[document]}
          onPress={() =>
            documentToggleHandler(
              values.kind,
              shown,
              document,
              onPatternChange,
            )(!choice[document])
          }
        >
          {PRE_IMPLEMENTATION_LABELS[document]}
        </SheetCheckRow>
      ))}
    </SheetRows>
  );
}

function RecordingPage({ inputs: { values, onRecordingChange } }: PageProps) {
  return (
    <SheetRows>
      <SheetCheckRow
        role="checkbox"
        checked={values.recording}
        note={RECORDING_NOTE}
        onPress={() => onRecordingChange(!values.recording)}
      >
        {FIELD_LABELS.recording}
      </SheetCheckRow>
    </SheetRows>
  );
}

function StartAfterPage({ inputs, close }: PageProps) {
  const { startAfter } = inputs.values;
  // 候補と、選べる日は、開いている間は変えない。
  const [now] = useState(() => new Date());
  // 消した後も、閉じる動きの間は、行を残す。行が抜けて、面の高さが跳ばないようにするため。
  const [removed, setRemoved] = useState(false);
  return (
    <>
      {(startAfter !== "" || removed) && (
        <button
          type="button"
          onClick={() => {
            setRemoved(true);
            inputs.onStartAfterChange("");
            close();
          }}
          className={SHEET_ROW}
        >
          <XIcon aria-hidden="true" className="size-5 text-muted-foreground" />
          開始日時を消す
        </button>
      )}
      <StartAfterPicker
        value={startAfter}
        now={now}
        onChange={inputs.onStartAfterChange}
        onDone={close}
      />
    </>
  );
}

const PAGES = {
  productId: ProductPage,
  repository: RepositoryPage,
  kind: KindPage,
  causedBy: CausePage,
  pattern: FlowPage,
  recording: RecordingPage,
  startAfter: StartAfterPage,
} as const satisfies Record<
  Exclude<ComposerField, "images">,
  (props: PageProps) => React.ReactNode
>;

/**
 * スマホの入力の画面で、札から開く面と、プレビューの面。
 *
 * 1つを選ぶ欄は、選んだら閉じる。いくつも選べる欄(流れ、録画)は、閉じずに、続けて選べるようにする。
 *
 * @param open 入力の画面が開いているか。画面を移って閉じたときに、面も一緒に閉じるため。
 */
export function ComposerSheets({
  open,
  composer: { sheet, preview, description },
  inputs,
}: {
  open: boolean;
  composer: Composer;
  inputs: WorkItemInputs;
}) {
  const Page = sheet.field === "images" ? undefined : PAGES[sheet.field];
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
          {Page !== undefined && <Page inputs={inputs} close={sheet.close} />}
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

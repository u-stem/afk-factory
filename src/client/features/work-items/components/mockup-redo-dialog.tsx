import { XIcon } from "lucide-react";
import {
  type RefObject,
  useId,
  useLayoutEffect,
  useRef,
  useState,
} from "react";

import { Button } from "@/client/components/ui/button";
import { Label } from "@/client/components/ui/label";
import {
  Select,
  SelectContent,
  SelectGroup,
  SelectItem,
  SelectLabel,
  SelectTrigger,
  SelectValue,
} from "@/client/components/ui/select";
import { redoMockup } from "@/client/features/work-items/api/work-items-api";
import {
  MockupAssumptions,
  MockupFrame,
} from "@/client/features/work-items/components/design-mockup-view";
import { LoadFailed } from "@/client/features/work-items/components/load-failed";
import { NoteFormDialog } from "@/client/features/work-items/components/note-form-dialog";
import { useNumberedMockup } from "@/client/features/work-items/hooks/use-design-mockup";
import { useGateRedoForm } from "@/client/features/work-items/hooks/use-gate-redo-form";
import { mockupRedoFailureErrors } from "@/client/features/work-items/lib/gate-redo-form";
import type { MockupRedoTarget } from "@/client/features/work-items/lib/gate-review";
import {
  choosePlace,
  MOCKUP_PLACE_LIMITS,
  type MockupPlace,
  type MockupPlaceGroup,
} from "@/client/features/work-items/lib/mockup-places";
import { useFormDialogLifecycle } from "@/client/hooks/use-form-dialog-lifecycle";
import type { useScreenDialog } from "@/client/hooks/use-shared-dialog";
import { focusMainHeading } from "@/client/lib/main-content";
import { MOCKUP_LOAD_FAILED_TEXT } from "@/shared/design-mockup-text";
import { GATE_REDO_NOTE_LABEL } from "@/shared/gate-document-text";
import {
  MOCKUP_REDO_TEXTS,
  mockupPlaceText,
} from "@/shared/mockup-revision-text";

/** 入力欄の見本。見本だけを変える注文の例を挙げる。 */
const NOTE_PLACEHOLDER = "例: 絞り込みの欄を、一覧の見出しの右に置く";

// 場所の番号。枠の中の印と同じ見た目にして、見比べられるようにする。
function PlaceNumber({ number }: { number: number }) {
  return (
    <span className="min-w-5 shrink-0 rounded-full bg-foreground px-1.5 text-center text-xs/5 font-semibold text-background tabular-nums">
      {number}
    </span>
  );
}

// 選択欄の1つの区切り。見出しも場所の1つなので、名前の行を別に出さず、先頭の項目を太くして、始まりを示す。
// 見出しを表す項目がないときだけ、名前の行を出す。
function PlaceGroup({
  group: { heading, titled, places },
  chosen,
}: {
  group: MockupPlaceGroup;
  chosen: readonly MockupPlace[];
}) {
  return (
    // 部品は、名前の行を `aria-labelledby` で指す。行がないので、外して `aria-label` に替える。
    <SelectGroup aria-labelledby={undefined} aria-label={heading ?? undefined}>
      {heading !== null && !titled && (
        <SelectLabel className="truncate">{heading}</SelectLabel>
      )}
      {places.map((place, index) => (
        <SelectItem
          key={place.number}
          value={String(place.number)}
          disabled={chosen.some(({ number }) => number === place.number)}
          className={titled && index === 0 ? "font-semibold" : undefined}
        >
          <PlaceNumber number={place.number} />{" "}
          <span className="min-w-0 wrap-anywhere">
            {mockupPlaceText(place.label)}
          </span>
        </SelectItem>
      ))}
    </SelectGroup>
  );
}

// 選んだ場所の1行。
function PickedPlace({
  place,
  onRemove,
}: {
  place: MockupPlace;
  onRemove: () => void;
}) {
  return (
    <li className="flex items-center gap-2">
      <PlaceNumber number={place.number} />
      <span className="min-w-0 flex-1 truncate text-note">
        {mockupPlaceText(place.label)}
      </span>
      <Button
        type="button"
        variant="ghost"
        size="icon-sm"
        aria-label={`${place.number}番の場所を外す`}
        onClick={onRemove}
        className="shrink-0 text-muted-foreground max-sm:size-11"
      >
        <XIcon />
      </Button>
    </li>
  );
}

// 場所の選択欄。選ぶたびに空に戻し、続けて選べるようにする。
function PlaceSelect({
  id,
  trigger,
  places,
  groups,
  chosen,
  onChange,
}: {
  id: string;
  trigger: RefObject<HTMLButtonElement | null>;
  places: readonly MockupPlace[];
  groups: readonly MockupPlaceGroup[];
  chosen: readonly MockupPlace[];
  onChange: (chosen: readonly MockupPlace[]) => void;
}) {
  const [open, setOpen] = useState(false);
  const full = chosen.length >= MOCKUP_PLACE_LIMITS.places;
  return (
    <>
      <Label htmlFor={id}>{MOCKUP_REDO_TEXTS.placesLabel}</Label>
      <Select
        value=""
        onValueChange={(value) => onChange(choosePlace(chosen, places, value))}
        open={open}
        // 上限まで選んだら、開かない。欄を無効にしないのは、今選んだ欄からフォーカスが外れるため。
        onOpenChange={(next) => setOpen(next && !full)}
      >
        <SelectTrigger
          ref={trigger}
          id={id}
          aria-describedby={`${id}-hint`}
          aria-disabled={full || undefined}
          className="w-full max-sm:h-11 aria-disabled:opacity-50"
        >
          <SelectValue placeholder={MOCKUP_REDO_TEXTS.placesPlaceholder} />
        </SelectTrigger>
        {/* 下に開けるよう、高さを抑える。上に開くと、番号を見ている見本を覆う。 */}
        <SelectContent className="max-h-[min(15rem,var(--radix-select-content-available-height))] max-w-(--radix-select-trigger-width)">
          {groups.map((group) => (
            <PlaceGroup
              key={group.places[0]?.number}
              group={group}
              chosen={chosen}
            />
          ))}
        </SelectContent>
      </Select>
    </>
  );
}

// 場所の選択欄と、選んだ場所の並び。`found` は見本の場所で、見本を読めていなければ undefined である。
// 選んだ場所は注文と一緒に送るので、選択欄を出せない間も、並びを見せ、外せるようにする。
function PlaceField({
  found,
  chosen,
  onChange,
  focusNote,
}: {
  found:
    | {
        readonly places: readonly MockupPlace[];
        readonly groups: readonly MockupPlaceGroup[];
      }
    | undefined;
  chosen: readonly MockupPlace[];
  onChange: (chosen: readonly MockupPlace[]) => void;
  focusNote: () => void;
}) {
  const id = useId();
  const trigger = useRef<HTMLButtonElement>(null);
  const selectable = found !== undefined && found.places.length > 0;
  if (!selectable && chosen.length === 0) return null;
  return (
    <div className="grid gap-2">
      {selectable ? (
        <PlaceSelect
          id={id}
          trigger={trigger}
          places={found.places}
          groups={found.groups}
          chosen={chosen}
          onChange={onChange}
        />
      ) : (
        <p className="text-sm leading-none font-medium">
          {MOCKUP_REDO_TEXTS.pickedLabel}
        </p>
      )}
      {/* 選んだことは、フォーカスが選択欄に残るので、読み上げで知らせる。 */}
      <div aria-live="polite">
        {chosen.length > 0 && (
          <ul aria-label={MOCKUP_REDO_TEXTS.pickedLabel} className="space-y-1">
            {chosen.map((place) => (
              <PickedPlace
                key={place.number}
                place={place}
                onRemove={() => {
                  onChange(
                    chosen.filter(({ number }) => number !== place.number),
                  );
                  // 押したボタンが消えるので、選択欄へ移す。選択欄がなければ、注文の欄へ移す。
                  if (trigger.current === null) focusNote();
                  else trigger.current.focus();
                }}
              />
            ))}
          </ul>
        )}
      </div>
      {selectable && (
        <p id={`${id}-hint`} className="text-xs text-muted-foreground">
          {MOCKUP_REDO_TEXTS.placesHint(MOCKUP_PLACE_LIMITS.places)}
        </p>
      )}
    </div>
  );
}

// 番号付きの見本と、場所の選択欄。ダイアログを開くたびに読む。
// 読めない間も、読めなかったときも、注文だけで頼める。番号を振る要素がなければ、選択欄を出さない。
function NumberedMockup({
  itemId,
  runId,
  assumptions,
  chosen,
  onChange,
  focusNote,
}: {
  itemId: string;
  runId: string;
  assumptions: readonly string[];
  chosen: readonly MockupPlace[];
  onChange: (chosen: readonly MockupPlace[]) => void;
  focusNote: () => void;
}) {
  const { mockup, reload } = useNumberedMockup(itemId, runId);
  const frame =
    mockup.kind === "failed" ? (
      <LoadFailed
        text={MOCKUP_LOAD_FAILED_TEXT}
        reloading={mockup.reloading}
        onReload={reload}
      />
    ) : (
      <div>
        <p className="text-xs text-muted-foreground">
          {MOCKUP_REDO_TEXTS.frameLabel}
        </p>
        <div
          aria-busy={mockup.kind === "loading" || undefined}
          className="mt-1.5 h-[40svh] overflow-hidden rounded-lg border border-border bg-white max-sm:h-[35svh]"
        >
          {mockup.kind === "ready" && (
            <MockupFrame
              srcDoc={mockup.document}
              title={MOCKUP_REDO_TEXTS.frameLabel}
              className="h-full"
            />
          )}
        </div>
      </div>
    );
  return (
    <div className="grid gap-5">
      <div>
        {frame}
        <MockupAssumptions items={assumptions} />
      </div>
      <PlaceField
        found={mockup.kind === "ready" ? mockup : undefined}
        chosen={chosen}
        onChange={onChange}
        focusNote={focusNote}
      />
    </div>
  );
}

// 選んだ場所と、それを選んだ設計の指紋。設計が替わると、番号の指す要素が替わりうるので、指紋の違う場所は使わない。
type Picked = {
  readonly digest: string;
  readonly places: readonly MockupPlace[];
};

const NOTHING: readonly MockupPlace[] = [];

/**
 * 画面のモックアップだけを直させるダイアログ。「設計の確認」の節の「モックアップを直す」から開く。
 *
 * 番号付きの見本を見ながら、直す場所を選び、注文を書いて送る。場所は選ばなくてもよい。注文は必須である。
 * 何も書いていない注文も送り、サーバーが断った理由を欄の下に出す。見えない文字だけの注文と、同じ伝え方にするため。
 * 開いたときのフォーカスは、欄ではなくダイアログに置く。スマホで、キーボードが見本を隠さないようにするため。
 * 頼むのに成功したときと、断られたときの動きは、設計のやり直しと同じである(`GateRedoDialog`)。
 *
 * @param itemId タスクの ID。
 * @param target 直しの対象(`mockupRedoTargetOf`)。頼めないときは undefined。
 * @param dialog 画面が持つダイアログの開閉(`useScreenDialog`)。
 */
export function MockupRedoDialog({
  itemId,
  target: shown,
  dialog,
}: {
  itemId: string;
  target: MockupRedoTarget | undefined;
  dialog: ReturnType<typeof useScreenDialog>;
}) {
  const { open, setOpen, restoreFocusOr, discardFocusReturn } = dialog;
  // 開いたときに画面が見せていた対象。開いている間と、閉じる動きの間は、動かさない。
  const [target, setTarget] = useState<MockupRedoTarget | undefined>(undefined);
  useLayoutEffect(() => {
    if (open || shown === undefined) return;
    setTarget(shown);
  }, [open, shown?.runId, shown?.digest]);
  const [picked, setPicked] = useState<Picked | undefined>(undefined);
  const chosen =
    picked !== undefined && picked.digest === target?.digest
      ? picked.places
      : NOTHING;
  const form = useGateRedoForm({
    ask:
      target &&
      ((note) =>
        redoMockup(itemId, target.runId, {
          digest: target.digest,
          note,
          places: chosen,
        })),
    errorsOf: mockupRedoFailureErrors,
    asksBlank: true,
    onReset: () => setPicked(undefined),
    open,
    close: () => setOpen(false),
  });
  const dialogProps = useFormDialogLifecycle({
    open,
    focusFirst: (options) => dialogProps.contentRef.current?.focus(options),
    resetAfterClose: form.resetAfterClose,
    // 頼んだボタンは、節と一緒に消えるので、本文の見出しへ移す。
    restoreFocus: () =>
      restoreFocusOr(form.takeRedone() ? focusMainHeading : undefined),
    discardFocusReturn,
  });
  return (
    <NoteFormDialog
      open={open}
      onOpenChange={setOpen}
      title={MOCKUP_REDO_TEXTS.label}
      description={MOCKUP_REDO_TEXTS.description}
      dialogProps={dialogProps}
      form={form}
      field={{
        label: GATE_REDO_NOTE_LABEL,
        placeholder: NOTE_PLACEHOLDER,
        value: form.note,
        onChange: form.setNote,
        error: form.errors.fields.note,
      }}
      submit={{
        label: MOCKUP_REDO_TEXTS.submitLabel,
        pendingText: MOCKUP_REDO_TEXTS.pendingText,
        disabled: form.blank || target === undefined,
      }}
      formError={form.errors.form}
      keepsErrorInView
      notice={
        target !== undefined && (
          <NumberedMockup
            itemId={itemId}
            runId={target.runId}
            assumptions={target.assumptions}
            chosen={chosen}
            onChange={(places) => setPicked({ digest: target.digest, places })}
            focusNote={form.focusField}
          />
        )
      }
    />
  );
}

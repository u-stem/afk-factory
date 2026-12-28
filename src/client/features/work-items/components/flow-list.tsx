import { ArrowRightIcon } from "lucide-react";
import { AnimatePresence, m } from "motion/react";
import { type Ref, useId } from "react";

import { Phrases } from "@/client/components/phrases";
import { Checkbox } from "@/client/components/ui/checkbox";
import { Label } from "@/client/components/ui/label";
import type { WorkItemKind } from "@/client/features/work-items/api/work-items-api";
import {
  type FlowRow,
  flowRowsOf,
  flowRowViewOf,
} from "@/client/features/work-items/lib/flow-rows";
import {
  CONDITIONAL_GATE_LABEL,
  GATE_LABEL,
} from "@/client/features/work-items/lib/flow-steps";
import {
  documentToggleHandler,
  factoryChoiceToggleHandler,
  shownPatternOf,
} from "@/client/features/work-items/lib/work-item-pattern";
import { SELECTION_FADE } from "@/client/lib/motion";
import { cn } from "@/client/lib/utils";
import {
  combinesGates,
  type DocumentChoice,
  documentChoiceOf,
  type FlowPattern,
} from "@/shared/flow-pattern";
import type { GateDocument } from "@/shared/gate-document-text";
import {
  FACTORY_CHOICE_LABEL,
  PRE_IMPLEMENTATION_LABELS,
} from "@/shared/work-item-labels";

/**
 * 「ファクトリーに任せる」の状態と、入れ替えたときに呼ぶ関数。
 *
 * `note` は、名前の右に、同じ行で添える短い文。あるときだけ、不透明度で現れて消える。
 * 行の高さを変えないので、下の一覧は動かない。チェックボックスの説明として結ぶ(`aria-describedby`)。
 */
export type FactoryChoice = {
  readonly checked: boolean;
  readonly onChange: (checked: boolean) => void;
  readonly note?: string | undefined;
};

// 行の高さは、押せる大きさの下限(24px)にする。縦に8行が並ぶので、これ以上は高くしない。
// 3つの列(マーカー、名前、人の承認)を、すべての行で揃える。名前の列は、一番長い名前に合わせる。行は、列を引き継ぐ(subgrid)。
const LIST = "grid grid-cols-[1rem_max-content_1fr] gap-x-2.5";
const ROW = "relative col-span-3 grid min-h-6 grid-cols-subgrid items-center";

// マーカーの列を貫く線。最初の行は中央から、最後の行は中央までにして、線が列の外へはみ出さないようにする。
function Rail({ first, last }: { first: boolean; last: boolean }) {
  return (
    <span
      aria-hidden="true"
      className={cn(
        "absolute left-[calc(0.5rem-1px)] w-0.5 bg-border dark:bg-muted-foreground/30",
        first ? "top-1/2" : "top-0",
        last ? "bottom-1/2" : "bottom-0",
      )}
    />
  );
}

// いつも通る行。状況のタブの段階の印と同じ、縁だけの丸を置く。
function FixedRow({
  row,
  first,
  last,
}: {
  row: FlowRow;
  first: boolean;
  last: boolean;
}) {
  return (
    <li className={ROW}>
      <Rail first={first} last={last} />
      <span
        aria-hidden="true"
        className="relative grid size-4 place-items-center"
      >
        <span className="size-2.5 rounded-full border-[1.5px] border-muted-foreground/50 bg-background ring-2 ring-background" />
      </span>
      <span className="col-span-2 text-sm">{row.label}</span>
    </li>
  );
}

// 選びで入れ替わる行。マーカーの場所がチェックボックスで、名前は、行全体を押せるラベルである。
// 書かない文書は、行を残し、名前を弱い色にして、人の承認を出さない。人の承認は、チェックボックスの説明として結ぶ。
function ChoiceRow({
  row,
  document,
  choice,
  first,
  last,
  invalid,
  combined,
  onCheckedChange,
}: {
  row: FlowRow;
  document: GateDocument;
  choice: DocumentChoice;
  combined: boolean;
  first: boolean;
  last: boolean;
  invalid: boolean;
  onCheckedChange: (checked: boolean | "indeterminate") => void;
}) {
  const id = useId();
  const approvalId = `${id}-approval`;
  const view = flowRowViewOf(row, choice, combined);
  return (
    <li className={ROW}>
      <Rail first={first} last={last} />
      {/* 線を隠す地と、線との間の隙間(ring)。チェックボックスは地が透けるので、角の丸みを揃えた箱の中に置く。丸の印も同じ隙間を持つ。 */}
      <span className="relative grid size-4 rounded-[4px] bg-background ring-2 ring-background">
        <Checkbox
          id={id}
          checked={choice[document]}
          aria-invalid={invalid || undefined}
          aria-describedby={view.approval ? approvalId : undefined}
          onCheckedChange={onCheckedChange}
        />
      </span>
      <Label
        htmlFor={id}
        className={cn(
          "font-normal whitespace-nowrap after:absolute after:inset-0",
          view.skipped && "text-muted-foreground",
        )}
      >
        {PRE_IMPLEMENTATION_LABELS[document]}
      </Label>
      {view.approval && (
        <span
          id={approvalId}
          className="flex items-center gap-1.5 text-sm whitespace-nowrap"
        >
          <ArrowRightIcon
            aria-hidden="true"
            className="size-3.5 shrink-0 text-muted-foreground"
          />
          {view.conditional ? CONDITIONAL_GATE_LABEL : GATE_LABEL}
        </span>
      )}
    </li>
  );
}

// 「ファクトリーに任せる」の行。一覧の外に置き、2つの文書の行の上に並べる。チェックボックスと名前の列は、一覧の印の列と名前の列に揃える。
// 名前は、行全体を押せるラベルである。一覧の行(ROW)と同じ高さにする。
function FactoryChoiceRow({ checked, onChange, note }: FactoryChoice) {
  const id = useId();
  const noteId = `${id}-note`;
  return (
    <div className="relative mb-1.5 grid min-h-6 grid-cols-[1rem_max-content_1fr] items-center gap-x-2.5">
      <Checkbox
        id={id}
        checked={checked}
        aria-describedby={note === undefined ? undefined : noteId}
        onCheckedChange={factoryChoiceToggleHandler(onChange)}
      />
      <Label
        htmlFor={id}
        className="font-normal whitespace-nowrap after:absolute after:inset-0"
      >
        {FACTORY_CHOICE_LABEL}
      </Label>
      {/* 添え書きは、同じ行の3列目に置く。人の承認の列と同じ作りで、現れても行の高さも一覧の位置も変わらない。 */}
      <AnimatePresence initial={false}>
        {note !== undefined && (
          <m.span
            key="note"
            id={noteId}
            className="min-w-0 text-sm text-pretty text-muted-foreground"
            initial={{ opacity: 0 }}
            animate={{ opacity: 1 }}
            exit={{ opacity: 0 }}
            transition={SELECTION_FADE}
          >
            <Phrases text={note} />
          </m.span>
        )}
      </AnimatePresence>
    </div>
  );
}

/**
 * 追加と編集のダイアログの流れの欄。タスクが通る流れを、縦の1つの並びで見せ、実装の前に書かせる文書(要件、設計)は、その行のチェックボックスで選ぶ。
 *
 * 行は、いつも同じ並びである(`flowRowsOf`)。選びで、行を足したり除いたりしないので、欄の高さが変わらない。
 * 書かない文書の行は、場所に残し、名前を弱い色にして、後ろの人の承認を出さない。入っていないことは、チェックボックスの空が伝える。
 * 選びは、パターンが書く文書で表す(`documentChoiceOf`)。入れ替えると、選びに当たるパターンを、`onChange` に渡す(`documentToggleHandler`)。
 * どちらも入れないときは、種別の既定のパターンである。選んでいなければ、種別の既定のパターンの選びで出す。
 * ファクトリーが要件と設計の両方を選んだタスクは、要件の後で止まらないので、要件の行に人の承認を出さず、設計の行を「必要なら人の承認」にする。
 * 選べるパターンが1つだけの種別には、呼ぶ側が、この欄を置かない。誤りがあって置いたときは、一覧もチェックボックスも描かず、箱だけを残す。
 * 見出しは、呼ぶ側が置き、`labelledBy` で結ぶ。誤りは、`describedBy` で結ぶ。
 * `factoryChoice` を渡すと、一覧の上に、「ファクトリーに任せる」のチェックボックスを1つ置く。2つの文書のチェックボックスと同じ形で、状態を読める名前にする。
 * 入っている間の `value` は、呼ぶ側が決める(ファクトリーの今の選びを渡す)。文書のチェックボックスを入れ替えたときに、これを切るのも、呼ぶ側である。
 *
 * @param props `value` は、入力が持つ選んだパターン(種別の既定のときは null)。`onChange` は、選んだパターンを渡して呼ぶ。`factoryChoice` は、「ファクトリーに任せる」が入っているかと、入れ替えたときに呼ぶ関数。置かないときは省く。`invalid` は、誤りが出ているか。
 */
export function FlowList({
  ref,
  kind,
  value,
  onChange,
  factoryChoice,
  labelledBy,
  describedBy,
  invalid,
}: {
  ref: Ref<HTMLDivElement>;
  kind: WorkItemKind;
  value: FlowPattern | null;
  onChange: (pattern: FlowPattern) => void;
  factoryChoice?: FactoryChoice | undefined;
  labelledBy: string;
  describedBy: string | undefined;
  invalid: boolean;
}) {
  const shown = shownPatternOf(kind, value);
  const choice = documentChoiceOf(shown);
  const rows = flowRowsOf(kind);
  // 「ファクトリーに任せる」が入っている間に見せる選びは、ファクトリーの選びである。
  const combined = combinesGates(
    shown,
    factoryChoice?.checked === true ? "factory" : "human",
  );
  // 選べない種別には、行がない。誤りだけが残ったときも、箱は残す。
  // フォーカスの移し先と、誤りの文を結ぶ先(aria-describedby)になる。高さと枠は持たず、見出しの下に誤りの文だけが出る。
  const empty = rows.length === 0;
  return (
    <div
      ref={ref}
      role="group"
      aria-labelledby={labelledBy}
      aria-describedby={describedBy}
      tabIndex={empty ? -1 : undefined}
      className={empty ? "outline-none" : undefined}
    >
      {!empty && (
        <>
          {factoryChoice !== undefined && (
            <FactoryChoiceRow {...factoryChoice} />
          )}
          {/* list-style を消した grid は、WebKit で一覧の意味を失う。role で戻す。 */}
          <ol role="list" className={LIST}>
            {rows.map((row, index) => {
              const first = index === 0;
              const last = index === rows.length - 1;
              const { document } = row;
              return document === null ? (
                <FixedRow key={row.id} row={row} first={first} last={last} />
              ) : (
                <ChoiceRow
                  key={row.id}
                  row={row}
                  document={document}
                  choice={choice}
                  first={first}
                  last={last}
                  invalid={invalid}
                  combined={combined}
                  onCheckedChange={documentToggleHandler(
                    kind,
                    shown,
                    document,
                    onChange,
                  )}
                />
              );
            })}
          </ol>
        </>
      )}
    </div>
  );
}

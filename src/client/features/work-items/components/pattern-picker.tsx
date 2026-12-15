import { type Ref, useId } from "react";

import { Checkbox } from "@/client/components/ui/checkbox";
import { Label } from "@/client/components/ui/label";
import type { WorkItemKind } from "@/client/features/work-items/api/work-items-api";
import {
  documentToggleHandler,
  shownPatternOf,
} from "@/client/features/work-items/lib/work-item-pattern";
import { documentChoiceOf, type FlowPattern } from "@/shared/flow-pattern";
import {
  GATE_DOCUMENT_NAMES,
  type GateDocument,
} from "@/shared/gate-document-text";
import { PRE_IMPLEMENTATION_LABELS } from "@/shared/work-item-labels";

// 1つの文書の、チェックボックスと名前。名前を押しても入れ替わる。名前は、チェックボックスと離れて折り返さない。
function DocumentCheckbox({
  document,
  checked,
  invalid,
  onCheckedChange,
}: {
  document: GateDocument;
  checked: boolean;
  invalid: boolean;
  onCheckedChange: (checked: boolean | "indeterminate") => void;
}) {
  const id = useId();
  return (
    <div className="flex items-center gap-2 whitespace-nowrap">
      <Checkbox
        id={id}
        checked={checked}
        aria-invalid={invalid || undefined}
        onCheckedChange={onCheckedChange}
      />
      <Label htmlFor={id} className="py-1.5 font-normal">
        {PRE_IMPLEMENTATION_LABELS[document]}
      </Label>
    </div>
  );
}

/**
 * 実装の前に書かせる文書を、チェックボックスで選ぶ。要件、設計の順に、独立に入れ替えられる。
 *
 * 選びは、パターンが書く文書で表す(`documentChoiceOf`)。入れ替えると、選びに当たるパターンを、`onChange` に渡す(`documentToggleHandler`)。
 * どちらも入れないときは、種別の既定のパターンである。選んでいなければ、種別の既定のパターンの選びで出す。
 * 選べるパターンが1つだけの種別には、呼ぶ側が、この欄を置かない。
 * 見出しは、呼ぶ側が置き、`labelledBy` で結ぶ。説明(流れの文と誤り)は、`describedBy` で結ぶ。
 * 幅が足りないときは、チェックボックスと名前の組ごとに、次の行へ折り返す。
 *
 * @param props `value` は、入力が持つ選んだパターン(種別の既定のときは null)。`onChange` は、選んだパターンを渡して呼ぶ。`invalid` は、誤りが出ているか。
 */
export function PatternPicker({
  ref,
  kind,
  value,
  onChange,
  labelledBy,
  describedBy,
  invalid,
}: {
  ref: Ref<HTMLDivElement>;
  kind: WorkItemKind;
  value: FlowPattern | null;
  onChange: (pattern: FlowPattern) => void;
  labelledBy: string;
  describedBy: string | undefined;
  invalid: boolean;
}) {
  const shown = shownPatternOf(kind, value);
  const choice = documentChoiceOf(shown);
  return (
    <div
      ref={ref}
      role="group"
      aria-labelledby={labelledBy}
      aria-describedby={describedBy}
      className="flex flex-wrap gap-x-5 gap-y-0.5"
    >
      {GATE_DOCUMENT_NAMES.map((document) => (
        <DocumentCheckbox
          key={document}
          document={document}
          checked={choice[document]}
          invalid={invalid}
          onCheckedChange={documentToggleHandler(
            kind,
            shown,
            document,
            onChange,
          )}
        />
      ))}
    </div>
  );
}

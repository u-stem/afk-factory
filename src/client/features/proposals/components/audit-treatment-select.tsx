import {
  CircleCheckIcon,
  CircleDashedIcon,
  CircleSlashIcon,
} from "lucide-react";
import type { ReactNode } from "react";

import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/client/components/ui/select";
import { treatmentChangeHandler } from "@/client/features/proposals/lib/audit-view";
import { cn } from "@/client/lib/utils";
import type { AuditProposalTreatment } from "@/shared/api-types";
import {
  AUDIT_TREATMENT_LABELS,
  AUDIT_TREATMENTS,
} from "@/shared/audit-proposal-text";

// 扱いの印。色では区別せず(アクセント色とぶつかるため)、アイコンと文字で示す(docs/ui/principles.md の「色」)。
const TREATMENT_ICONS = {
  open: <CircleDashedIcon aria-hidden="true" />,
  accepted: <CircleCheckIcon aria-hidden="true" />,
  dismissed: <CircleSlashIcon aria-hidden="true" />,
} as const satisfies Record<AuditProposalTreatment, ReactNode>;

function TreatmentOption({ treatment }: { treatment: AuditProposalTreatment }) {
  return (
    <>
      {TREATMENT_ICONS[treatment]}
      {AUDIT_TREATMENT_LABELS[treatment]}
    </>
  );
}

/**
 * 案の扱いを選ぶ欄。案の行の右に置く。
 *
 * 読み上げの名前は「案 #N の扱い」。案ごとの欄を、番号で見分けるため。
 * 選んだ扱いの見た目は、結果を待たずに替わる(呼ぶ側が値を持つ)。
 * 扱いは、アイコンと文字で示す。対応すると決めた案は、文字を太くして、一覧の中で見分けられるようにする。
 * `data-audit-treatment` は、行が別の区画へ移った後に、フォーカスを戻す先を見つけるための印である。
 *
 * @param props.number 案の番号。
 * @param props.value 今の扱い。
 * @param props.bold 文字を太くするか。対応すると決めた案で太くする(`treatmentTone`)。
 * @param props.onChange 扱いを選んだときに呼ぶ。
 */
export function AuditTreatmentSelect({
  number,
  value,
  bold,
  onChange,
}: {
  number: number;
  value: AuditProposalTreatment;
  bold: boolean;
  onChange: (treatment: AuditProposalTreatment) => void;
}) {
  return (
    <Select value={value} onValueChange={treatmentChangeHandler(onChange)}>
      <SelectTrigger
        size="sm"
        aria-label={`案 #${number} の扱い`}
        data-audit-treatment={number}
        className={cn("w-[8.5rem] text-[13px]", bold && "font-medium")}
      >
        <SelectValue>
          <TreatmentOption treatment={value} />
        </SelectValue>
      </SelectTrigger>
      <SelectContent align="end">
        {AUDIT_TREATMENTS.map((treatment) => (
          <SelectItem key={treatment} value={treatment} className="text-[13px]">
            <TreatmentOption treatment={treatment} />
          </SelectItem>
        ))}
      </SelectContent>
    </Select>
  );
}

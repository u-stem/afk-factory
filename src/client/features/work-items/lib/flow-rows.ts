import type { WorkItemKind } from "@/client/features/work-items/api/work-items-api";
import { flowStepsOf } from "@/client/features/work-items/lib/flow-steps";
import {
  type DocumentChoice,
  patternForChoice,
  STAGE_PARTS,
} from "@/shared/flow-pattern";
import {
  GATE_DOCUMENT_NAMES,
  type GateDocument,
} from "@/shared/gate-document-text";

/**
 * 追加と編集のダイアログの流れの欄の、1行。1つの段階に1行で、段階の後の門(人の承認)は、同じ行の続きに置く。
 *
 * - `id`: 流れの中で重ならない名前。描くときの鍵に使う
 * - `label`: 段階の名前
 * - `approval`: 段階の後に、門(人の承認)があるか
 * - `document`: 選びで入れ替わる段階が書く文書。いつも通る段階は null
 */
export type FlowRow = {
  readonly id: string;
  readonly label: string;
  readonly approval: boolean;
  readonly document: GateDocument | null;
};

// 段階が、文書を書く段階か。文書を書く部品が動く間の段階の名前で、見分ける。
function documentOfStage(stageId: string): GateDocument | null {
  return (
    GATE_DOCUMENT_NAMES.find(
      (document) => STAGE_PARTS[document].phases[0] === stageId,
    ) ?? null
  );
}

/**
 * 流れの欄の行を、上から順に答える。選びによらず、いつも同じ行を返す。
 *
 * 全部の文書を書くパターンの流れから作る。選べるパターンの流れは、その流れから、書かない文書の行(と、その後の門)を除いたものである。
 * 行の高さが選びで変わらないよう、行は除かず、`flowRowViewOf` で、跳ばす行を決める。
 * 全部の文書を書くパターンがない種別(選べるパターンが1つの種別)は、欄を出さないので、行を持たない。
 *
 * @param kind 作業項目の種別。段階の名前を決める。
 */
export function flowRowsOf(kind: WorkItemKind): readonly FlowRow[] {
  const widest = patternForChoice(kind, { requirements: true, design: true });
  if (widest === undefined) return [];
  const rows: FlowRow[] = [];
  for (const step of flowStepsOf(kind, widest)) {
    const previous = rows.at(-1);
    if (step.kind === "gate" && previous !== undefined) {
      rows[rows.length - 1] = { ...previous, approval: true };
      continue;
    }
    rows.push({
      id: step.id,
      label: step.label,
      approval: false,
      document: documentOfStage(step.id),
    });
  }
  return rows;
}

/**
 * 行が、選びの下で、どう見えるか。
 *
 * - `skipped`: 書かない文書の行か。行は残し、流れから外れたことを見せる
 * - `approval`: 行の後に、人の承認を出すか。跳ばす行には出さない
 * - `conditional`: 人の承認が、見るべきことがあるときだけか
 *
 * 要件と設計の門をまとめた流れ(`combinesGates`)は、要件の後で止まらないので、設計の行だけに、条件付きの承認を出す。
 *
 * @param row 流れの欄の行(`flowRowsOf`)。
 * @param choice 文書ごとの選び。
 * @param combined 門をまとめた流れか。省くと、まとめない。
 */
export function flowRowViewOf(
  row: FlowRow,
  choice: DocumentChoice,
  combined = false,
): {
  readonly skipped: boolean;
  readonly approval: boolean;
  readonly conditional: boolean;
} {
  const skipped = row.document !== null && !choice[row.document];
  const approval =
    row.approval && !skipped && !(combined && row.document === "requirements");
  return { skipped, approval, conditional: combined && approval };
}

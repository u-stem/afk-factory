import { approvalFailureMessage } from "@/client/lib/approval-text";
import { checkOutput } from "@/client/lib/draft-text";
import {
  code,
  plain,
  quotedLabel,
  type TextPart,
} from "@/client/lib/text-parts";
import type { SetupNotice } from "@/shared/api-types";

/** 「設定の案」の節の見出し。 */
export const SETUP_DRAFT_HEADING = "設定の案";

/** 「設定の案」の節の、承認のダイアログを開くボタンの文。続きの入力があるので「…」を付ける。 */
export const SETUP_APPROVE_TEXT = "承認…";

/**
 * 頭の文の次に、強調して出す1文。承認が決めることを、エージェントの文より前に伝える。
 *
 * 流すのは、この Mac の上で、利用者のユーザーとしてである(docs/ui/detail.md の「設定の案」)。
 */
export const SETUP_RISK_TEXT =
  "承認すると、下のコマンドを、この Mac の上で、あなたのユーザーとして流します。";

/** エージェントが挙げた判断が要る点の見出しの横に添える、書き手の名前。 */
export const AGENT_EXPLANATION_TEXT = "エージェントの説明";

/** 値がないときの文。 */
export const NO_VALUE_TEXT = "なし";

/**
 * `CLAUDE.md` の案の下の1行。足すかは承認のときに選べるので、そのことと、今の選び方を伝える。
 *
 * @param included 案の `CLAUDE.md` を足すか。承認していなければ、足すものとして出す。
 * @returns 文。
 */
export function claudeMdNote(included: boolean): string {
  return included
    ? "実装のエージェントが従う指示になります。足すかは、承認のときに選べます。"
    : "承認で、足さないと決めました。";
}

// 案内の文の中の、操作の名前。
const APPROVE = quotedLabel(SETUP_APPROVE_TEXT);
const REDO = quotedLabel("やり直す");

/**
 * 確かめが通らずに承認待ちへ戻った理由の、次にすることの案内。
 *
 * 一時停止の項目には「やり直す」がないので、中止してから「やり直す」を押すことを伝える。
 *
 * @param notice 承認待ちへ戻った理由。
 * @returns 文の片。
 */
export function setupNoticeGuidance(notice: SetupNotice): readonly TextPart[] {
  switch (notice.kind) {
    case "check_failed":
      return [APPROVE, plain("でコマンドを直して、もう一度確かめてください。")];
    case "leftover":
      return [
        plain("残ったパスを、既定のブランチの "),
        code(".gitignore"),
        plain(" に足してから、"),
        APPROVE,
        plain("でもう一度確かめてください。"),
      ];
    case "changed":
      return [
        plain("古い中身から作った案なので、中止してから"),
        REDO,
        plain("で、作り直してください。"),
      ];
  }
}

/**
 * 落ちたコマンドの出力を、箱に出す形にする。
 *
 * @param notice 承認待ちへ戻った理由。
 * @returns 落ちたコマンドの出力。コマンドが落ちた理由でなければ null。
 */
export function setupNoticeOutput(
  notice: SetupNotice,
): { readonly output: string } | "no_output" | null {
  return notice.kind === "check_failed" ? checkOutput(notice.outputTail) : null;
}

/**
 * 承認の操作に失敗したときの、エラーのトーストの文。
 *
 * @param reason 失敗の理由。
 * @returns 日本語の文。
 */
export function setupApprovalFailureMessage(
  reason: Parameters<typeof approvalFailureMessage>[0],
): string {
  return approvalFailureMessage(reason, "この作業項目は、もうありません。");
}

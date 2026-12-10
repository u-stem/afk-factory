import type { ReviewFlag } from "@/server/domain/review-flags";
import type { FailureKind } from "@/server/domain/run";
import {
  stripControlCharacters,
  truncateText,
} from "@/server/domain/untrusted-text";
import { countGraphemes, type Result } from "@/server/domain/validation";
import {
  DESCRIPTION_MAX_LENGTH,
  type WorkItemStatus,
} from "@/server/domain/work-item";

/**
 * 入力待ちの止まりに残す文とパスの、長さと件数の上限。
 *
 * `message` は、エージェントの最後の文の長さ(コードポイントの数)。問いは末尾に来るので、超えたら前を省く。
 * `paths` は、止まりの記録に残すパスの数。`path` は、パス1つの長さ(コードポイントの数)。超えた分は、数だけを残す。
 */
export const INPUT_REQUEST_LIMITS = {
  message: 4000,
  paths: 20,
  path: 300,
} as const;

/**
 * 止まったときに、ファクトリーが確かめた事実。
 *
 * エージェントの言い分ではなく、ファクトリーが数えたり読んだりした値だけを持つ。読めなかった欄は null にする。
 * リポジトリ由来の文(パス、検証の名前)を含むので、画面に出すときも、エージェントへ渡すときも、信頼しない文として扱う。
 */
export type InputRequestFacts = {
  /** 最後の検証で通らなかった検証の名前。通らなかった検証がなければ null。 */
  readonly failedCheck: string | null;
  /** 直した回数と、その上限。 */
  readonly fixCount: number;
  readonly fixLimit: number;
  /** 止まるまでに動いていた時間(ミリ秒)。 */
  readonly activeMs: number;
  /** 止まるまでの費用(米ドル)。 */
  readonly costUsd: number;
  /** 止まったときのブランチの先頭のコミット。読めなかったときは null。 */
  readonly headSha: string | null;
  /** コミットした差分の、ファイル数と行数と、パス。読めなかったときは null。`omitted` は、パスの上限で省いた数。 */
  readonly changes: {
    readonly files: number;
    readonly additions: number;
    readonly deletions: number;
    readonly paths: readonly string[];
    readonly omitted: number;
  } | null;
  /** コミットしていない変更のパス。読めなかったときは null。`omitted` は、パスの上限で省いた数。 */
  readonly uncommitted: {
    readonly paths: readonly string[];
    readonly omitted: number;
  } | null;
  /** 人の確認が要る変更の印。読めなかったときは null。 */
  readonly reviewFlags: readonly ReviewFlag[] | null;
};

/** 新しく足す、入力待ちの止まり。 */
export type NewInputRequest = {
  readonly id: string;
  readonly workItemId: string;
  /** 止まった実行。1つの実行に、止まりは1つ。 */
  readonly runId: string;
  /** 止まった実行の失敗の種類。 */
  readonly failureKind: FailureKind;
  readonly facts: InputRequestFacts;
  /** エージェントの最後の文(`toAgentMessage`で整えたもの)。残っていなければ null。 */
  readonly agentMessage: string | null;
  /** `agentMessage` の前を省いたか。 */
  readonly agentMessageTruncated: boolean;
  /** 止まった時刻。 */
  readonly askedAt: Date;
};

/**
 * 入力待ちの止まり。
 *
 * 続きの実行(`continuationRunId`)を始めるか、やり直して閉じる(`closedAt`)までが、開いた止まりである。
 * 開いた止まりは、作業項目に1つまで持つ。
 */
export type InputRequest = Omit<NewInputRequest, "facts"> & {
  /** 事実。保存した値が読み戻せなかったときは null。 */
  readonly facts: InputRequestFacts | null;
  /** 事実が保存されているのに、読み戻せなかったか。真のとき、`facts` は null である。 */
  readonly factsUnreadable: boolean;
  /** 人が渡した補足。渡していないか、補足なしで続けたときは null。 */
  readonly note: string | null;
  /** 人が「続ける」を押した時刻。押していなければ null。 */
  readonly answeredAt: Date | null;
  /** 補足を受けて始めた続きの実行。始めるまでは null。 */
  readonly continuationRunId: string | null;
  /** やり直して、続けないと決まった時刻。決まっていなければ null。 */
  readonly closedAt: Date | null;
};

/**
 * 人が渡す補足が決まりに合うかを確かめる。
 *
 * 前後の空白を除く。空なら null にする(補足なしで続ける)。上限は、説明と同じ(`DESCRIPTION_MAX_LENGTH`)で、書記素の数で数える。
 *
 * @param note 人が書いた補足。
 * @returns 決まりに合えば前後の空白を除いた補足(空なら null)を、合わなければ理由を返す。
 */
export function validateInputNote(note: string): Result<string | null> {
  const trimmed = note.trim();
  if (countGraphemes(trimmed) > DESCRIPTION_MAX_LENGTH) {
    return {
      ok: false,
      errors: [
        { field: "note", code: "too_long", max: DESCRIPTION_MAX_LENGTH },
      ],
    };
  }
  return { ok: true, value: trimmed === "" ? null : trimmed };
}

/**
 * エージェントの最後の文を、止まりに残す形に整える。
 *
 * 制御文字を除き、上限(`INPUT_REQUEST_LIMITS.message`)を超えたら、末尾を残して前を省く。問いは文の最後に来るため。
 *
 * @param text エージェントが書いた最後の文。
 * @returns 整えた文と、前を省いたか。空の文(整えた後に空白だけの文を含む)なら null。
 */
export function toAgentMessage(
  text: string,
): { readonly text: string; readonly truncated: boolean } | null {
  const stripped = stripControlCharacters(text);
  if (stripped.trim() === "") return null;
  return truncateText(stripped, INPUT_REQUEST_LIMITS.message, "end");
}

/** 「続ける」を断る理由。名前は、API の 409 の `reason` と同じである。 */
type ContinueRefusal = "not_continuable" | "input_request_changed";

/**
 * 人が「続ける」を押したときに、続けてよいかを決める。
 *
 * - `not_continuable`: 作業項目が入力待ちでない、開いた止まりがない、もう答えた
 * - `input_request_changed`: 画面が見せた止まり(`requestId`)が、今の開いた止まりと違う
 *
 * 作業項目の状態を先に見る。次に、止まりの ID を比べる。最後に、答えたかを見る。
 *
 * @param input 作業項目の状態、画面が見せた止まりの ID、今の開いた止まり(なければ undefined)。
 * @returns 続けてよければ `ok`。ほかは断る理由。
 */
export function judgeContinue(input: {
  readonly status: WorkItemStatus;
  readonly requestId: string;
  readonly open:
    { readonly id: string; readonly answeredAt: Date | null } | undefined;
}): "ok" | ContinueRefusal {
  if (input.status !== "awaiting_input" || input.open === undefined) {
    return "not_continuable";
  }
  if (input.open.id !== input.requestId) return "input_request_changed";
  return input.open.answeredAt === null ? "ok" : "not_continuable";
}

/**
 * 開いた止まりが、人の答えを待っているか、答えた後で枠を待っているかを答える。
 *
 * @param request 止まりの、「続ける」を押した時刻。
 * @returns 押していなければ `unanswered`、押していれば `queued`。
 */
export function inputState(request: {
  readonly answeredAt: Date | null;
}): "unanswered" | "queued" {
  return request.answeredAt === null ? "unanswered" : "queued";
}

/**
 * 止まりの、今の行き先を答える。実行ごとの一覧が、止まった回と続きの回の印を決めるのに使う。
 *
 * - `unanswered`: 人の答えを待っている
 * - `queued`: 人が答えて、続きの実行の枠を待っている
 * - `continued`: 続きの実行を始めた
 * - `closed`: やり直して、続けないと決まった。答えた後でも、続きを始める前にやり直せば、こうなる
 *
 * @param request 止まりの、答えた時刻と、続きの実行と、閉じた時刻。
 * @returns 行き先。続きの実行、閉じた時刻、答えた時刻の順に見る。
 */
export function inputOutcome(request: {
  readonly answeredAt: Date | null;
  readonly continuationRunId: string | null;
  readonly closedAt: Date | null;
}): "unanswered" | "queued" | "continued" | "closed" {
  if (request.continuationRunId !== null) return "continued";
  if (request.closedAt !== null) return "closed";
  return inputState(request);
}

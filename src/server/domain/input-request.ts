import type { DecisionEntry } from "@/server/domain/decision-entry";
import type { BriefKind, InputBrief } from "@/server/domain/input-brief";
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
 * 止まりに残す、注意が必要な変更の印の1つ。理由と、当たったパス(上限まで)と、上限で省いたパスの数。
 *
 * `omitted` は、省いた数を別に持つ欄である。持つ前の記録は、省いた数を、パスの並びの最後の「ほかN件」の文として持つので、この欄がない。
 */
type StoredReviewFlag = Omit<ReviewFlag, "kind"> & {
  readonly omitted?: number | undefined;
};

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
  /** 実行が数えた、1回の実行の金額の上限(米ドル。実行を始めたときに読んだ設定の値)。上限は設定で変わるので、止まりに残す。この項目を持たない前の記録は null。 */
  readonly budgetUsd: number | null;
  /**
   * 残りの金額が、直しを始められる下限(`FIX_LIMITS.minBudgetUsd`)を下回って止まったか。止まったときの上限と費用から、ファクトリーが決めた値。
   * 金額が、実行を縛ったことを言う。この項目を持たない前の記録は false。
   */
  readonly budgetLow: boolean;
  /** 残りの金額が足りず、直しを始めずに止まったか。この項目を持たない前の記録は false。 */
  readonly fixNotStarted: boolean;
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
  /** 注意が必要な変更の印。読めなかったときは null。止まりに残す形は、種類を持たない理由とパスだけである。 */
  readonly reviewFlags: readonly StoredReviewFlag[] | null;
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
 * 開いた止まりは、タスクに1つまで持つ。
 */
export type InputRequest = Omit<NewInputRequest, "facts"> & {
  /** 事実。保存した値が読み戻せなかったときは null。 */
  readonly facts: InputRequestFacts | null;
  /** 事実が保存されているのに、読み戻せなかったか。真のとき、`facts` は null である。 */
  readonly factsUnreadable: boolean;
  /** 最後の文の要点。まだ作っていないか、作れなかったか、読み戻せないときは null。 */
  readonly brief: InputBrief | null;
  /** 渡した補足。書いたのが誰かは `answeredEntry` で分かる。渡していないか、補足なしで続けたときは null。 */
  readonly note: string | null;
  /** 「続ける」を送った時刻。送っていなければ null。 */
  readonly answeredAt: Date | null;
  /** 「続ける」を送った入口。押していないか、この欄を持つ前の記録は null。 */
  readonly answeredEntry: DecisionEntry | null;
  /** 補足を受けて始めた続きの実行。始めるまでは null。 */
  readonly continuationRunId: string | null;
  /** やり直して、続けないと決まった時刻。決まっていなければ null。 */
  readonly closedAt: Date | null;
};

/**
 * 渡す補足が決まりに合うかを確かめる。
 *
 * 前後の空白を除く。空なら null にする(補足なしで続ける)。上限は、説明と同じ(`DESCRIPTION_MAX_LENGTH`)で、書記素の数で数える。
 *
 * @param note 渡す補足。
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
 * 「続ける」を送ったときに、続けてよいかを決める。
 *
 * - `not_continuable`: タスクが入力待ちでない、開いた止まりがない、もう答えた
 * - `input_request_changed`: 画面が見せた止まり(`requestId`)が、今の開いた止まりと違う
 *
 * タスクの状態を先に見る。次に、止まりの ID を比べる。最後に、答えたかを見る。
 *
 * @param input タスクの状態、画面が見せた止まりの ID、今の開いた止まり(なければ undefined)。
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

/** 「変更不要で完了にする」を断る理由。名前は、API の 409 の `reason` と同じである。 */
type CompleteRefusal = "not_completable" | "input_request_changed";

/**
 * 人が「変更不要で完了にする」を押したときに、止まりの側から見て、完了にしてよいかを決める。
 *
 * 「続ける」と同じ条件を、同じ順で見る(`judgeContinue`)。入力待ちで、開いた止まりがあり、まだ答えておらず、画面が見せた止まりと同じであること。
 * 作業のフォルダが手つかずかは、git の今の状態でしか決められないので、ここでは見ない(`isUntouchedWork`)。
 *
 * - `not_completable`: タスクが入力待ちでない、開いた止まりがない、もう答えた
 * - `input_request_changed`: 画面が見せた止まり(`requestId`)が、今の開いた止まりと違う
 *
 * @param input タスクの状態、画面が見せた止まりの ID、今の開いた止まり(なければ undefined)。
 * @returns 完了にしてよければ `ok`。ほかは断る理由。
 */
export function judgeComplete(input: {
  readonly status: WorkItemStatus;
  readonly requestId: string;
  readonly open:
    { readonly id: string; readonly answeredAt: Date | null } | undefined;
}): "ok" | CompleteRefusal {
  const verdict = judgeContinue(input);
  return verdict === "not_continuable" ? "not_completable" : verdict;
}

/**
 * 作業のフォルダが、手つかずかを答える。HEAD が実行のブランチにいて、ブランチの先頭が着手のコミットから動かず、コミットしていない変更もないことである。
 *
 * エージェントが何も変えずに、変更は要らないと結論したときの姿である。git の今の状態から決める。
 * HEAD が別のブランチや detached HEAD にあるときは、ブランチの先頭と作業ツリーが手つかずに見えても、そこにコミットがありうる。
 * 片付けは実行のブランチを消すので、そのコミットに届かなくなる。そのため、手つかずとは言わない。
 *
 * @param input 作業のフォルダの HEAD が指すブランチ(ブランチを離れていれば null)と、実行のブランチ、ブランチの先頭、着手のコミット、コミットしていない変更がないか。ブランチがなければ、先頭は undefined。
 * @returns 手つかずなら true。
 */
export function isUntouchedWork(input: {
  readonly currentBranch: string | null;
  readonly branch: string;
  readonly head: string | undefined;
  readonly startSha: string;
  readonly clean: boolean;
}): boolean {
  return (
    input.currentBranch === input.branch &&
    input.head === input.startSha &&
    input.clean
  );
}

/**
 * 止まりの事実(止まったときの写し)から、作業のフォルダが手つかずだったかを答える。
 *
 * 画面が「変更不要で完了にする」を出すかを、git に触れずに安く決めるために使う。
 * 写しは古くなりうるので、完了にしてよいかの判定には使わない(`isUntouchedWork`)。
 * 事実が読めなかったときと、ブランチの先頭かコミットしていない変更を読めなかったときは、偽にする。
 *
 * @param facts 止まりの事実。読めなかったときは null。
 * @param startSha 止まった実行の、着手のコミット。決まっていなければ null。
 * @returns 止まったときに、ブランチの先頭が着手のコミットのままで、コミットしていない変更が0件なら true。
 */
export function wasUntouchedAtStop(
  facts: Pick<InputRequestFacts, "headSha" | "uncommitted"> | null,
  startSha: string | null,
): boolean {
  if (facts === null || startSha === null || facts.uncommitted === null) {
    return false;
  }
  return (
    facts.headSha === startSha &&
    facts.uncommitted.paths.length === 0 &&
    facts.uncommitted.omitted === 0
  );
}

/**
 * 止まりの種類を、要点と、ファクトリーが確かめた事実から決める。一覧の行の、次にすることと、詳細のカードの操作が使う。
 *
 * 要点は、エージェントの最後の文だけから作るので、「もう済んでいた」(`settled`)は、事実と合うときだけ信じる。
 * コミットがいらないと決めて終えた(`no_commits`)、手つかずの止まり(`wasUntouchedAtStop`)である。上限に達した止まりは、手つかずでも、作業の途中のことがある。
 * 合わなければ、`stuck` とする。
 *
 * @param request 止まりの、要点と、失敗の種類と、事実。
 * @param startSha 止まった実行の、着手のコミット。決まっていなければ null。
 * @returns 止まりの種類。要点がなければ null。
 */
export function stopKindOf(
  request: {
    readonly brief: Pick<InputBrief, "kind"> | null;
    readonly failureKind: FailureKind;
    readonly facts: Parameters<typeof wasUntouchedAtStop>[0];
  },
  startSha: string | null,
): BriefKind | null {
  const kind = request.brief?.kind ?? null;
  if (kind !== "settled") return kind;
  return request.failureKind === "no_commits" &&
    wasUntouchedAtStop(request.facts, startSha)
    ? kind
    : "stuck";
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

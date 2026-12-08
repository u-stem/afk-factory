import { CLAUDE_MD_PATH } from "@/server/domain/claude-md";
import {
  type ApprovedConfig,
  CONFIG_PATH,
  type ConfigDraft,
} from "@/server/domain/config-draft";
import type {
  ClaudeMdOutcome,
  PreparationNotice,
  VerificationRecord,
} from "@/server/domain/preparation-verification";
import { COMMIT_TRAILER } from "@/server/domain/run";

/**
 * 人が承認した設定と、その承認が向いている案の版。
 *
 * 承認は、実行が承認を待つ一時停止に入るたびに上がる版(`setupVersion`)に結ぶ。
 * 検証が通らずに戻った実行は、版が上がるので、前の承認は効かなくなる(`approvalOf`)。
 */
export type SetupApproval = {
  readonly version: number;
  readonly config: ApprovedConfig;
  /** 案の `CLAUDE.md` を足すと承認したか。 */
  readonly claudeMd: boolean;
};

/**
 * 検証が通らずに、承認を待つ一時停止へ戻った理由。リポジトリの準備の知らせの一部である。
 *
 * `check_failed` の `run` と `outputTail` は、リポジトリの出力なので、画面では文字として出す。
 * `changed` は、案を作ったコミットから、取り込んだ先頭までに、変わっていたとみなすパスが変わったこと。
 */
export type SetupNotice = Extract<
  PreparationNotice,
  { readonly kind: "check_failed" | "leftover" | "changed" }
>;

/**
 * 実行が持つ、初期設定の案の記録。
 *
 * 初期設定の実行だけが値を持つ。ほかの実行は、`setupVersion` が 0 で、残りが null である。
 */
export type SetupRecord = {
  /** 仕上げた案。案作りを終えるまでは null。 */
  readonly setupDraft: ConfigDraft | null;
  /** 承認を待つ一時停止に入るたびに上げる版。承認と画面が、見せた案に向いているかを確かめる。 */
  readonly setupVersion: number;
  /** 人が承認した設定。承認するまでは null。版が今と違えば、前の版の承認である。 */
  readonly setupApproval: SetupApproval | null;
  /** 承認を待つ一時停止へ戻った理由。戻っていなければ null。 */
  readonly setupNotice: SetupNotice | null;
  /** 検証で流したコマンドと結果。検証を通るまでは null。PR の本文と、PR の途中からの再開が使う。 */
  readonly setupVerification: VerificationRecord | null;
};

/**
 * 初期設定の実行かを答える。
 *
 * 案作りを終えた実行だけが、案を持つ。PR を作った実行は、必ず案を持つ。
 * 作業項目の種別でなく実行の記録で見分けるのは、削除した項目の実行も見分けるため。
 *
 * @param run 実行の、案。
 */
export function isSetupRun(run: Pick<SetupRecord, "setupDraft">): boolean {
  return run.setupDraft !== null;
}

/**
 * 今の版に向いた承認を返す。
 *
 * @param run 実行の、案の版と承認。
 * @returns 今の版の承認。承認がないか、前の版の承認なら null。
 */
export function approvalOf(
  run: Pick<SetupRecord, "setupVersion" | "setupApproval">,
): SetupApproval | null {
  const { setupApproval } = run;
  return setupApproval !== null && setupApproval.version === run.setupVersion
    ? setupApproval
    : null;
}

/**
 * 承認した設定を、`.afk-factory/config.json` の中身にする。
 *
 * 鍵の順は、`repoConfigSchema` の欄の順にそろえる。読み戻すと同じ値になる。
 *
 * @param config 人が承認した設定。
 * @returns 末尾に改行のある JSON の文字列。
 */
export function configFileContent(config: ApprovedConfig): string {
  const content = {
    setup: config.setup,
    checks: config.checks.map(({ name, run }) => ({ name, run })),
    prTemplate: config.prTemplate,
    protectedPaths: config.protectedPaths,
  };
  return `${JSON.stringify(content, null, 2)}\n`;
}

/** `CLAUDE.md` をどうするかの決め。`text` は作業のフォルダに書く中身で、書かないなら null。 */
export type ClaudeMdPlan = {
  readonly text: string | null;
  readonly outcome: ClaudeMdOutcome;
};

/** `CLAUDE.md` の結果のうち、承認になかったもの(`none`)。落ちた確かめの記録と、足す案がないときの計画が使う。 */
export const NOTHING_ADDED: ClaudeMdOutcome = { kind: "none" };

/**
 * `CLAUDE.md` をどうするかを決める。
 *
 * 承認になければ、足さない。確かめたコミットに人が書いた指示のファイルがあれば、足さない。待つ間に、人が足したときである。
 *
 * @param text 案の `CLAUDE.md` の中身のうち、承認で足すとしたもの。足さないなら null。
 * @param existing 人が書いた指示のファイルのパス(`existingInstructionPath`)。なければ null。
 */
export function decideClaudeMd(
  text: string | null,
  existing: string | null,
): ClaudeMdPlan {
  if (text === null) return { text: null, outcome: NOTHING_ADDED };
  return existing === null
    ? { text, outcome: { kind: "added" } }
    : { text: null, outcome: { kind: "exists", path: existing } };
}

/**
 * 設定を足すコミットのメッセージを決める。
 *
 * 末尾の行(`COMMIT_TRAILER`)を付ける。案を書いたのはエージェントで、この行のないコミットは、人のコミットとして数えられるため(`countHumanCommits`)。
 *
 * @param claudeMd `CLAUDE.md` をどうしたか。`added` のときだけ、題に `CLAUDE.md` を挙げる。
 */
export function setupCommitMessage(claudeMd: ClaudeMdOutcome): string {
  const subject =
    claudeMd.kind === "added"
      ? `chore: add ${CONFIG_PATH} and ${CLAUDE_MD_PATH}`
      : `chore: add ${CONFIG_PATH}`;
  return `${subject}\n\n${COMMIT_TRAILER}`;
}

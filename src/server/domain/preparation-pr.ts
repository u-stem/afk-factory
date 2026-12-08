import { CLAUDE_MD_PATH } from "@/server/domain/claude-md";
import {
  type ApprovedConfig,
  CONFIG_PATH,
  type ConfigDraft,
  type FactoryExclusionRule,
} from "@/server/domain/config-draft";
import { codeSpan } from "@/server/domain/markdown-code";
import type {
  ClaudeMdOutcome,
  VerificationRecord,
} from "@/server/domain/preparation-verification";
import { shownDraft } from "@/server/domain/repository-preparation";
import { reviewFlags } from "@/server/domain/review-flags";

/**
 * 設定の PR の題を決める。足すファイルに合わせた、決まった文にする。
 *
 * 題は Markdown として読まれないので、コードの字体にしない。
 *
 * @param claudeMd `CLAUDE.md` をどうしたか。`added` のときだけ、題に `CLAUDE.md` を挙げる。
 */
export function preparationPrTitle(claudeMd: ClaudeMdOutcome): string {
  return claudeMd.kind === "added"
    ? `${CONFIG_PATH} と ${CLAUDE_MD_PATH} を足す`
    : `${CONFIG_PATH} を足す`;
}

/**
 * 設定の PR のブランチの名前を決める。
 *
 * エージェントのブランチの接頭辞(`AGENT_BRANCH_PREFIXES` の `chore/afk-`)で始める。
 * CI の確かめが、ブランチの保護の名前の形を、エージェントのブランチとして見るため。
 *
 * @param attempt 何番目の候補か。1 から数え、1 番目には接尾辞を付けない。
 */
export function preparationBranch(attempt: number): string {
  const base = "chore/afk-config";
  return attempt === 1 ? base : `${base}-${attempt}`;
}

/**
 * 設定の PR の本文を作る。
 *
 * 決まった文と、コードの範囲(`codeSpan`)だけで組み立てる。
 * エージェントと人の文(コマンド、名前、理由、パス、判断が要る点)は、すべてコードの範囲に入れる。`@` の通知と `#12` の参照が効かず、HTML としても読まれないため。
 * どの行も、決まった文か、`- ` に続く決まった文かコードの範囲で始まる。行の頭にエージェントと人の文が来ないので、開いたままのコメントや折りたたみは残らない。
 * コマンドは、承認した中身の順に並べ、確かめで通ったかを添える。出力は載せない。
 * 人が案から直したコマンドには「直したもの」と付ける。決め方は `shownDraft` と同じである。
 * 最初の文は、足したファイルに合わせる。`CLAUDE.md` をどうしたか(`verification` の `claudeMd`)を、決まった文で添える。`none` は何も添えない。
 * 人の確認が要る変更の印は、足したファイルの一覧(設定のファイルと、足したなら `CLAUDE.md`)から決める(`reviewFlags`)。
 *
 * 判断が要る点は、人が最初に読むように、コマンドより前に置く。
 *
 * @param input `draft` はエージェントの案(判断が要る点、入れなかったコマンド、消えた検証を読む)、`approval` は人が承認した中身、
 *   `verification` は確かめで流したコマンドの結果。段ごとの並びで、承認した中身と突き合わせる。
 * @returns PR の本文。
 */
export function preparationPrBody(input: {
  readonly draft: ConfigDraft;
  readonly approval: ApprovedConfig;
  readonly verification: VerificationRecord;
}): string {
  // 本文は `CLAUDE.md` の中身を載せない。足したか(`added`)だけを、見せる案に合わせる。
  const shown = shownDraft(
    input.draft,
    input.approval,
    input.verification.claudeMd.kind === "added",
  );
  const results = (phase: "setup" | "checks") =>
    input.verification.commands.filter((command) => command.phase === phase);
  const setupResults = results("setup");
  const checkResults = results("checks");
  const { claudeMd } = input.verification;
  const added = claudeMd.kind === "added";
  const flags = reviewFlags(
    [
      { status: "A", path: CONFIG_PATH },
      ...(added ? [{ status: "A" as const, path: CLAUDE_MD_PATH }] : []),
    ],
    input.approval.protectedPaths,
    [],
  );
  const claudeMdSentence = claudeMdText(claudeMd);
  return [
    added
      ? `リポジトリの準備のための PR です。${codeSpan(CONFIG_PATH)} と ${codeSpan(CLAUDE_MD_PATH)} の2つを足すだけで、ほかのファイルは変えません。`
      : `リポジトリの準備のための PR です。${codeSpan(CONFIG_PATH)} を1つ足すだけで、ほかのファイルは変えません。`,
    ...(claudeMdSentence === null ? [] : [claudeMdSentence]),
    "マージすると、これらのコマンドが人のいない間に流れます。",
    "#### 判断が要る点",
    bulletsOrNone(input.draft.reviewPoints.map(codeSpan)),
    "#### 準備のコマンド（`setup`）",
    bulletsOrNone(
      shown.setup.map(
        (command, index) =>
          `${commandText(command)}: ${resultText(setupResults[index]?.ok)}`,
      ),
    ),
    "#### 検証（`checks`）",
    bulletsOrNone(
      shown.checks.map(
        (check, index) =>
          `${codeSpan(check.name)}: ${commandText(check)}: ${resultText(checkResults[index]?.ok)}`,
      ),
    ),
    "#### 入れなかったコマンド",
    bulletsOrNone(
      input.draft.excluded.map((command) =>
        command.by === "agent"
          ? `${codeSpan(command.run)}: エージェントが外しました。理由: ${reasonText(command.reason)}`
          : `${codeSpan(command.run)}: ${FACTORY_EXCLUSION_TEXTS[command.rule]}、ファクトリーが外しました。エージェントが挙げた理由: ${reasonText(command.reason)}`,
      ),
    ),
    "#### 消えた検証",
    bulletsOrNone(input.draft.removedChecks.map(codeSpan)),
    "#### 人の確認が要る変更",
    bulletsOrNone(
      flags.map(
        (flag) => `${flag.reason}: ${flag.paths.map(codeSpan).join(", ")}`,
      ),
    ),
  ].join("\n\n");
}

// `CLAUDE.md` をどうしたかを言う決まった文。承認になかったとき(`none`)は言うことがない。
// 既にあるファイルのパスは、リポジトリが決めた名前なので、コードの範囲に入れる。
function claudeMdText(claudeMd: ClaudeMdOutcome): string | null {
  switch (claudeMd.kind) {
    case "added":
      return `${codeSpan(CLAUDE_MD_PATH)} は、エージェントが書いた案で、実装のエージェントが従う指示になります。中身を確かめてからマージしてください。`;
    case "exists":
      return `${codeSpan(claudeMd.path)} が既にあるので、${codeSpan(CLAUDE_MD_PATH)} は足していません。`;
    case "ignored":
      return `git が ${codeSpan(CLAUDE_MD_PATH)} を無視しているので、足していません。`;
    case "dropped":
      return `${codeSpan(CLAUDE_MD_PATH)} を置いた検証が落ち、外すと通ったので、足していません。`;
    case "none":
      return null;
  }
}

// ファクトリーが外した理由。「、ファクトリーが外しました。」に続く。
// 画面の同じ文は `src/client/features/products/lib/preparation-text.ts` の `FACTORY_EXCLUSION_TEXTS` にある。変えるときは揃える。
const FACTORY_EXCLUSION_TEXTS = {
  shell_symbols: "シェルの記号を含むので",
  no_op: "検証はコミット済みのきれいな作業ツリーで流れ、何も確かめないので",
} as const satisfies Record<FactoryExclusionRule, string>;

function commandText(command: {
  readonly run: string;
  readonly edited: boolean;
}): string {
  return command.edited
    ? `${codeSpan(command.run)}（直したもの）`
    : codeSpan(command.run);
}

// 空白だけの理由は、コードの範囲にならない(`codeSpan` は空でない文を前提にする)ので、決まった文にする。
function reasonText(reason: string): string {
  return reason.trim() === "" ? "理由なし" : codeSpan(reason);
}

// 結果がないのは、確かめの記録と承認した中身が食い違うときで、流したとは言えない。
function resultText(ok: boolean | undefined): string {
  if (ok === undefined) return "流していない";
  return ok ? "通った" : "落ちた";
}

function bulletsOrNone(lines: readonly string[]): string {
  return (lines.length === 0 ? ["なし"] : lines)
    .map((line) => `- ${line}`)
    .join("\n");
}

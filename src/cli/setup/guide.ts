import { shellWord } from "@/cli/lib/shell";
import type { ServiceHost } from "@/cli/service/host";
import { findTool } from "@/cli/service/tools";
import type { NextLine, Outcome, Prompter } from "@/cli/setup/outcome";
import { isYes, type LinePrompt } from "@/cli/setup/prompt";
import { COMMAND_NAME } from "@/shared/app-name";

// 道具を動かした後に、様子が変わるのを待つ回数と、間(ミリ秒)。
const SETTLE_TRIES = 8;
const SETTLE_INTERVAL_MS = 1000;

/** 続きから始めるコマンド。 */
export const SETUP: NextLine = { command: `${COMMAND_NAME} setup` };

/** 聞いてから、道具を動かして進める手順の、変わらないもの。 */
export type Guide = {
  readonly host: ServiceHost;
  /** 項目の名前。 */
  readonly label: string;
  /** 見せるコマンドに、色を付ける。 */
  readonly paint: (command: string) => string;
  readonly prompt: LinePrompt;
  readonly prompter: Prompter;
};

/**
 * この項目を、手が要るとは数えずに終える結果を作る。
 *
 * @param label 項目の名前。
 * @param text 状態を伝える短い文。
 * @param next 次の手。
 */
export const skipped = (
  label: string,
  text: string,
  next: readonly NextLine[],
): Outcome => ({ state: "skipped", label, text, next });

/**
 * 1行の答えを待つ。入力が閉じたら、質問の行を終わらせる。
 *
 * @param guide 手順。
 * @param question 質問。
 * @returns 答え。入力が閉じていれば undefined。
 */
export async function askLine(
  { prompt, prompter }: Guide,
  question: string,
): Promise<string | undefined> {
  prompter.ask(`  ${question} `);
  const answer = await prompt.readLine();
  if (answer === undefined) prompter.line("");
  return answer;
}

/**
 * 様子が落ち着くまで、読み直す。落ち着かなければ、最後の答えを返す。
 *
 * @param guide 手順。
 * @param read 様子を読む関数。答えがなければ undefined。
 * @param passing まだ変わりきっていない様子か。
 */
export async function settle<T>(
  { host, prompter }: Guide,
  read: () => Promise<T | undefined>,
  passing: (answer: T) => boolean,
): Promise<T | undefined> {
  prompter.line("  確認しています…");
  let answer = await read();
  for (let tries = 1; tries < SETTLE_TRIES; tries += 1) {
    if (answer !== undefined && !passing(answer)) break;
    await host.sleep(SETTLE_INTERVAL_MS);
    answer = await read();
  }
  return answer;
}

/**
 * 途中でやめた結果を作る。
 *
 * @param guide 手順。
 */
export const stoppedOutcome = ({ label }: Guide): Outcome =>
  skipped(label, "準備の途中でやめました", [
    "続きは、次を、もう一度実行すると、ここから始められます。",
    SETUP,
  ]);

/**
 * コマンドを、利用者に見せる1行にする。シェルに貼っても、同じことが起きる。
 *
 * @param commands コマンドごとの、道具の名前と引数。
 */
export function commandText(commands: readonly (readonly string[])[]): string {
  return commands
    .map((command) => command.map(shellWord).join(" "))
    .join(" && ");
}

/**
 * 説明とコマンドを見せて、動かしてよいかを聞く。
 *
 * @param guide 手順。
 * @param lines コマンドの前に書く説明。空文字は、空行になる。
 * @param commands コマンドごとの、道具の名前と引数。
 * @returns 終わらせる結果。動かしてよければ undefined。
 */
export async function confirm(
  guide: Guide,
  lines: readonly string[],
  commands: readonly (readonly string[])[],
): Promise<Outcome | undefined> {
  const { prompter } = guide;
  prompter.line("");
  for (const line of lines) prompter.line(line === "" ? "" : `  ${line}`);
  prompter.line(`    ${guide.paint(commandText(commands))}`);
  const answer = await askLine(guide, "実行しますか？ [Y/n]");
  return isYes(answer, true) ? undefined : stoppedOutcome(guide);
}

/**
 * コマンドを、この端末につないで順に動かす。1つ失敗したら、後は動かさない。
 *
 * @param guide 手順。
 * @param commands コマンドごとの、道具の名前と引数。シェルは通さない。
 * @param stopped 途中でやめるか。コマンドを始める前ごとに確かめる。省くと、最後まで動かす。
 * @returns 終わらせる結果。最後まで動けば undefined。
 */
export async function runAll(
  guide: Guide,
  commands: readonly (readonly string[])[],
  stopped: () => boolean = () => false,
): Promise<Outcome | undefined> {
  for (const command of commands) {
    if (stopped()) break;
    const code = await guide.host.runAttached(command);
    if (code !== 0 && !stopped()) {
      return skipped(guide.label, "コマンドが失敗しました", [
        "上に出た理由を確認して、次をもう一度実行してください。",
        SETUP,
      ]);
    }
  }
  return stopped() ? stoppedOutcome(guide) : undefined;
}

/**
 * 説明とコマンドを見せ、聞いてから、この端末につないで順に動かす。
 *
 * @param guide 手順。
 * @param lines コマンドの前に書く説明。
 * @param commands コマンドごとの、道具の名前と引数。シェルは通さない。
 * @returns 終わらせる結果。最後まで動けば undefined。
 */
export const runAsked = async (
  guide: Guide,
  lines: readonly string[],
  commands: readonly (readonly string[])[],
): Promise<Outcome | undefined> =>
  (await confirm(guide, lines, commands)) ?? (await runAll(guide, commands));

/**
 * Homebrew がなければ、終わらせる結果を作る。
 *
 * @param guide 手順。
 * @param tool Homebrew で入れる道具の名前。
 * @returns 終わらせる結果。Homebrew があれば undefined。
 */
export async function withoutBrew(
  { host, label }: Guide,
  tool: string,
): Promise<Outcome | undefined> {
  const path = host.env["PATH"] ?? "";
  if ((await findTool("brew", path, host.files.isExecutable)) !== undefined) {
    return undefined;
  }
  return skipped(label, "Homebrew が見つかりません", [
    `${tool} は、Homebrew で入れます。`,
    "Homebrew を入れてから、次を、もう一度実行してください（https://brew.sh/）。",
    SETUP,
  ]);
}

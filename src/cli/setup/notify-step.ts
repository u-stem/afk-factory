import { stripControl, toOneLine } from "@/cli/lib/text";
import {
  buildNotifier,
  currentBuild,
  launchNotifier,
  NOTICE_TITLE,
  readNotifier,
  removeMarker,
  writeMarker,
} from "@/cli/service/notifier-app";
import type { ServiceDeps } from "@/cli/service/service";
import type { Outcome, Prompter } from "@/cli/setup/outcome";
import { isYes, type LinePrompt } from "@/cli/setup/prompt";
import { qualifiedOutcome } from "@/cli/setup/service-step";
import { COMMAND_NAME } from "@/shared/app-name";

/** 通知の確かめと設定のオプション。 */
export type NotifyStepOptions = {
  /** 調べるだけにするか。何も変えない。 */
  readonly check: boolean;
  /** 聞く口。標準入力か標準出力が端末でなければ、聞けないので undefined。 */
  readonly prompt: LinePrompt | undefined;
};

// `open` を待つ上限(ミリ秒)。アプリを起こすだけなので、すぐに終わる。
const LAUNCH_TIMEOUT_MS = 10_000;

// 見本の通知の本文。見本だと分かる文にする。
const SAMPLE_TEXT =
  "これは見本の通知です。更新が止まったときも、このアイコンで出ます。";

// 項目の名前。
const LABEL = "通知";

const CURRENT = `${NOTICE_TITLE} のアイコンで出ます`;
const CURRENT_DONE = `${NOTICE_TITLE} のアイコンで出るようにしました`;
const FALLBACK = "スクリプトエディタのアイコンで出ます";

// 今までの通知のままであることを伝える行。
const UNCHANGED = `更新が止まったときの通知は、今までのまま、${FALLBACK}。`;

// 組み立てか起動に失敗したことを、1行の理由とともに伝える。通知は、どちらでも届くので、要対応にしない。
function failed(text: string, error: unknown, next: string): Outcome {
  const reason = error instanceof Error ? error.message : String(error);
  return {
    state: "skipped",
    label: LABEL,
    text,
    next: [toOneLine(stripControl(reason)), next],
  };
}

// 組み立てて、許可を求め、見本を見せて、見えたと答えたときだけ、印を書く。
async function setUp(
  deps: ServiceDeps,
  prompt: LinePrompt,
  prompter: Prompter,
): Promise<Outcome> {
  const { host } = deps;
  prompter.line(
    `  更新に失敗して止まったときの通知を、${NOTICE_TITLE} のアイコンで出します。`,
  );
  prompter.line(
    "  小さなアプリを作り、macOS が画面の右上で、通知の許可を求めます。",
  );
  prompter.line(
    "  許可を求める画面は、30秒ほどで消えます。出たら、すぐ「許可」を押してください。",
  );
  prompter.ask("  始めますか？ [Y/n] ");
  const start = await prompt.readLine();
  if (start === undefined) prompter.line("");
  if (!isYes(start, true)) {
    return {
      state: "skipped",
      label: LABEL,
      text: "通知のアプリを作りませんでした",
      next: [
        UNCHANGED,
        "作るときは、次を、もう一度実行してください。",
        { command: `${COMMAND_NAME} setup` },
      ],
    };
  }
  let build: string;
  try {
    // 前の印が、見えたと答えるまで、新しいアプリを使ってよいと言わないように、先に消す。
    await removeMarker(host);
    prompter.line("  通知のアプリを作っています…");
    build = await buildNotifier(host);
    await launchNotifier(host, ["--request-permission"], LAUNCH_TIMEOUT_MS);
    prompter.line("  「許可」を押したら、Enter を押してください。");
    await prompt.readLine();
    await launchNotifier(host, [NOTICE_TITLE, SAMPLE_TEXT], LAUNCH_TIMEOUT_MS);
  } catch (error) {
    return failed("通知のアプリを作れませんでした", error, UNCHANGED);
  }
  prompter.ask("  見本の通知は見えましたか？ [y/N] ");
  const seen = await prompt.readLine();
  if (seen === undefined) prompter.line("");
  if (!isYes(seen, false)) {
    return {
      state: "skipped",
      label: LABEL,
      text: "見本の通知が見えなかったので、設定を終えていません",
      next: [
        UNCHANGED,
        `システム設定 → 通知 → ${NOTICE_TITLE} で、通知を許可してください。`,
        "許可したら、次を、もう一度実行してください。",
        { command: `${COMMAND_NAME} setup` },
      ],
    };
  }
  await writeMarker(host, build);
  return {
    state: "done",
    label: LABEL,
    text: CURRENT_DONE,
  };
}

// 作ってある通知のアプリを確かめる。指紋が違えば、聞かずに作り直す。
async function keepUpToDate(
  deps: ServiceDeps,
  options: NotifyStepOptions,
  built: string,
): Promise<Outcome> {
  const { host } = deps;
  // 今のチェックアウトの指紋を調べられなければ、作り直せないので、古いとは言わない。
  const current = await currentBuild(host).catch(() => built);
  const ok: Outcome = { state: "ok", label: LABEL, text: CURRENT };
  if (current === built) return ok;
  if (options.check) {
    return {
      ...ok,
      next: [
        "アプリの作りが新しくなっています。次を実行すると、作り直せます。",
        { command: `${COMMAND_NAME} setup` },
      ],
    };
  }
  try {
    await writeMarker(host, await buildNotifier(host));
  } catch (error) {
    return failed(
      "通知のアプリを作り直せませんでした",
      error,
      "今までのアプリで、通知は出ます。",
    );
  }
  return {
    state: "done",
    label: LABEL,
    text: "通知のアプリを、新しい作りに直しました",
    next: ["許可は、そのまま残っています。"],
  };
}

/**
 * 通知を確かめる。`check` でなければ、必要なら、設定する。
 *
 * 更新に失敗して止まったときの通知を、ファクトリーのアイコンのアプリで出す設定である。
 * どちらの通知でも、知らせは届くので、この項目は、決して要対応にしない。
 *
 * - macOS でなければ、対象外にする
 * - アプリと印があれば、済み。作りが新しくなっていれば、聞かずに作り直す(`check` では、作り直せると伝える)
 * - なければ、`check` と、端末でないときは、何も変えず、設定できることを伝える
 * - 端末なら、説明して、聞いてから、組み立てる。許可を求め、見本を見せ、見えたと答えたときだけ、印を書く
 *
 * 組み立てか起動に失敗したときは、理由を伝えて、省略にする。
 *
 * @param deps 環境と、出力の先。
 * @param options オプション。
 * @param prompter 質問と、質問の前の説明を書く先。
 * @returns 項目の結果。勧めるコマンドは、いつも、パス付きにしてある。
 */
export async function checkNotifier(
  deps: ServiceDeps,
  options: NotifyStepOptions,
  prompter: Prompter,
): Promise<Outcome> {
  const { host } = deps;
  // 勧めるコマンドは、いつも、パス付きにする。
  return qualifiedOutcome(
    host,
    await outcomeOfNotifier(deps, options, prompter),
  );
}

async function outcomeOfNotifier(
  deps: ServiceDeps,
  options: NotifyStepOptions,
  prompter: Prompter,
): Promise<Outcome> {
  const { host } = deps;
  if (host.backend === undefined) {
    return {
      state: "skipped",
      label: LABEL,
      text: "macOS だけが対象です",
      next: ["通知のアプリは、この環境では、作りません。"],
    };
  }
  try {
    const built = await readNotifier(host);
    if (built !== undefined) return await keepUpToDate(deps, options, built);
    if (options.check || options.prompt === undefined) {
      return {
        state: "skipped",
        label: LABEL,
        text: FALLBACK,
        next: [
          options.check
            ? `${NOTICE_TITLE} のアイコンに変えるには、次を実行してください。`
            : `${NOTICE_TITLE} のアイコンに変えるには、ターミナルで、次を実行してください。`,
          { command: `${COMMAND_NAME} setup` },
        ],
      };
    }
    return await setUp(deps, options.prompt, prompter);
  } catch (error) {
    return failed("通知の設定を進められませんでした", error, UNCHANGED);
  }
}

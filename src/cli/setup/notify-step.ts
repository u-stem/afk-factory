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
import type { Outcome, Reporter } from "@/cli/setup/outcome";
import { qualify } from "@/cli/setup/service-step";

/** 利用者に、1行の答えを聞く口。端末のときだけ持つ。 */
export type LinePrompt = {
  /** 次の1行を読む。入力が閉じていれば undefined。 */
  readonly readLine: () => Promise<string | undefined>;
};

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

const CURRENT = "AFK Factory のアイコンで出ます";
const FALLBACK = "スクリプトエディタのアイコンで出ます";

// 今までの通知のままであることを伝える行。
const UNCHANGED = `更新が止まったときの通知は、今までのまま、${FALLBACK}。`;

// 聞いた答えが、「はい」か。`fallback` は、何も入力せずに Enter を押したときの答え。
function isYes(answer: string | undefined, fallback: boolean): boolean {
  if (answer === undefined) return false;
  const text = answer.trim().toLowerCase();
  if (text === "") return fallback;
  return text === "y" || text === "yes";
}

// 組み立てか起動に失敗したことを、1行の理由とともに伝える。通知は、どちらでも届くので、要対応にしない。
function failed(text: string, error: unknown, next: string): Outcome {
  const reason = error instanceof Error ? error.message : String(error);
  return {
    state: "skipped",
    text: `${text}: ${toOneLine(stripControl(reason))}`,
    next: [next],
  };
}

// 組み立てて、許可を求め、見本を見せて、見えたと答えたときだけ、印を書く。
async function setUp(
  deps: ServiceDeps,
  prompt: LinePrompt,
  report: Reporter,
): Promise<Outcome> {
  const { host, say } = deps;
  report.line(
    "  更新に失敗して止まったときの通知を、AFK Factory のアイコンで出します。",
  );
  report.line(
    "  小さなアプリを作り、macOS が画面の右上で、通知の許可を求めます。",
  );
  report.line(
    "  許可を求める画面は、30秒ほどで消えます。出たら、すぐ「許可」を押してください。",
  );
  say.raw("  始めますか？ [Y/n] ");
  const start = await prompt.readLine();
  if (start === undefined) say.raw("\n");
  if (!isYes(start, true)) {
    return {
      state: "skipped",
      text: "通知のアプリを作りませんでした。",
      next: [
        UNCHANGED,
        "作るときは、afkctl setup をもう一度実行してください。",
      ],
    };
  }
  let build: string;
  try {
    // 前の印が、見えたと答えるまで、新しいアプリを使ってよいと言わないように、先に消す。
    await removeMarker(host);
    report.line("  通知のアプリを作っています…");
    build = await buildNotifier(host);
    await launchNotifier(host, ["--request-permission"], LAUNCH_TIMEOUT_MS);
    report.line("  「許可」を押したら、Enter を押してください。");
    await prompt.readLine();
    await launchNotifier(host, [NOTICE_TITLE, SAMPLE_TEXT], LAUNCH_TIMEOUT_MS);
  } catch (error) {
    return failed("通知のアプリを作れませんでした", error, UNCHANGED);
  }
  say.raw("  見本の通知は見えましたか？ [y/N] ");
  const seen = await prompt.readLine();
  if (seen === undefined) say.raw("\n");
  if (!isYes(seen, false)) {
    return {
      state: "skipped",
      text: "見本の通知が見えなかったので、設定を終えていません。",
      next: [
        UNCHANGED,
        "システム設定 → 通知 → AFK Factory で、通知を許可してください。",
        "許可したら、afkctl setup をもう一度実行してください。",
      ],
    };
  }
  await writeMarker(host, build);
  return {
    state: "done",
    text: "更新が止まったときの通知を、AFK Factory のアイコンで出すようにしました。",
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
  const ok: Outcome = {
    state: "ok",
    text: `更新が止まったときの通知は、${CURRENT}。`,
  };
  if (current === built) return ok;
  if (options.check) {
    return {
      ...ok,
      next: [
        "アプリの作りが新しくなっています。afkctl setup で、作り直せます。",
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
    text: "通知のアプリを、新しい作りに直しました。許可は、そのまま残っています。",
  };
}

/**
 * 通知を確かめる。`check` でなければ、必要なら、設定する。
 *
 * 更新に失敗して止まったときの通知を、AFK Factory のアイコンのアプリで出す設定である。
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
 * @param rawReport 結果を書く先。
 */
export async function checkNotifier(
  deps: ServiceDeps,
  options: NotifyStepOptions,
  rawReport: Reporter,
): Promise<void> {
  const { host } = deps;
  // 勧めるコマンドは、いつも、パス付きにする。
  const report: Reporter = {
    line: rawReport.line,
    outcome: (outcome) =>
      rawReport.outcome({
        ...outcome,
        text: qualify(host, outcome.text),
        ...(outcome.next === undefined
          ? {}
          : { next: outcome.next.map((line) => qualify(host, line)) }),
      }),
  };
  if (host.backend === undefined) {
    report.outcome({
      state: "skipped",
      text: "通知のアプリは、macOS だけが対象です。この環境では、作りません。",
    });
    return;
  }
  try {
    const built = await readNotifier(host);
    if (built !== undefined) {
      report.outcome(await keepUpToDate(deps, options, built));
      return;
    }
    if (options.check || options.prompt === undefined) {
      report.outcome({
        state: "skipped",
        text: `更新が止まったときの通知は、${FALLBACK}。`,
        next: [
          options.check
            ? "afkctl setup で、AFK Factory のアイコンに変えられます。"
            : "ターミナルで afkctl setup を実行すると、AFK Factory のアイコンに変えられます。",
        ],
      });
      return;
    }
    report.outcome(await setUp(deps, options.prompt, report));
  } catch (error) {
    report.outcome(
      failed("通知の設定を進められませんでした", error, UNCHANGED),
    );
  }
}

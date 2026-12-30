import type { Style } from "@/cli/lib/style";
import type { PhonesAnswer, ServiceHost, TunnelKind } from "@/cli/service/host";
import type { ServiceDeps } from "@/cli/service/service";
import { findTool } from "@/cli/service/tools";
import type { NextLine, Outcome, Prompter } from "@/cli/setup/outcome";
import {
  type CommandKind,
  commandText,
  phoneCommands,
  phoneSocketOf,
  TAILSCALE_PLACES,
} from "@/cli/setup/phone-commands";
import { isYes, type LinePrompt } from "@/cli/setup/prompt";
import { qualifiedOutcome } from "@/cli/setup/service-step";
import { COMMAND_NAME } from "@/shared/app-name";

/** デバイスの確かめと準備のオプション。 */
export type PhoneStepOptions = {
  /** 調べるだけにするか。何も変えない。 */
  readonly check: boolean;
  /** 聞く口。標準入力か標準出力が端末でなければ、聞けないので undefined。 */
  readonly prompt: LinePrompt | undefined;
  /** ほかの項目が、すべて整っているか。整うまでは、始めるかを聞かない。 */
  readonly ready: boolean;
  /** サーバーのポート。 */
  readonly port: number;
  /** サーバーのデータの置き場(`dataHomeOf`)。 */
  readonly dataHome: string;
  /** 画面の URL を、既定のブラウザで開く。開けなくても投げない。 */
  readonly openScreen: (url: string) => Promise<unknown>;
};

const LABEL = "デバイス";
const SETUP: NextLine = { command: `${COMMAND_NAME} setup` };
const TAILSCALE_DNS_PAGE = "https://login.tailscale.com/admin/dns";

// 道具を動かした後に、様子が変わるのを待つ回数と、間(ミリ秒)。
const SETTLE_TRIES = 8;
const SETTLE_INTERVAL_MS = 1000;

/** コマンドで進める様子ごとの、説明と、進んだとはまだ言えない様子。 */
type CommandStep = {
  readonly lines: readonly string[];
  /** 動き始めの Tailscale は、少しの間、ログインしていないように答える。進んだと取り違えないよう、待つ。 */
  readonly passing: readonly TunnelKind[];
};

const COMMAND_STEPS: Readonly<Record<CommandKind, CommandStep>> = {
  missing: {
    lines: ["Tailscale を入れて、動かします。Mac のパスワードを聞かれます。"],
    passing: ["missing", "not_running", "signed_out"],
  },
  not_running: {
    lines: [
      "Tailscale を動かします。Mac のパスワードを聞かれることがあります。",
    ],
    passing: ["not_running", "signed_out"],
  },
  signed_out: {
    lines: [
      "Tailscale にログインします。Mac のパスワードを聞かれることがあります。",
      "URL が出たら、ブラウザで開いて、ログインしてください。",
    ],
    passing: ["signed_out", "not_running"],
  },
  not_served: {
    lines: [
      "この Mac の画面を、あなたのデバイスだけが接続できる入口に載せます。",
      "Mac のパスワードを聞かれることがあります。",
    ],
    passing: ["not_served"],
  },
};

function isCommandKind(kind: TunnelKind): kind is CommandKind {
  return Object.hasOwn(COMMAND_STEPS, kind);
}

// この手順で進められる様子か。ほかは、何を変えるかを利用者が決めるので、画面の案内に任せる。
const canGuide = (kind: TunnelKind) =>
  kind === "no_https" || isCommandKind(kind);

const screenOf = (port: number) => `http://127.0.0.1:${port}/settings/devices`;

const skipped = (text: string, next: readonly NextLine[]): Outcome => ({
  state: "skipped",
  label: LABEL,
  text,
  next,
});

const stopped = skipped("準備の途中でやめました", [
  "続きは、次を、もう一度実行すると、ここから始められます。",
  SETUP,
]);

const failed = skipped("コマンドが失敗しました", [
  "上に出た理由を確認して、次をもう一度実行してください。",
  SETUP,
]);

const unchanged = (port: number) =>
  skipped("Tailscale の様子が変わりませんでした", [
    "今の様子は、次の画面の「接続」に出ます。",
    screenOf(port),
    "続きは、次を、もう一度実行すると、始められます。",
    SETUP,
  ]);

const leftToUser = (port: number) =>
  skipped("Tailscale の設定に、あなたが決めることがあります", [
    "理由と、次にすることは、次の画面の「接続」に出ます。",
    screenOf(port),
  ]);

// デバイスで開く場所。サーバーは、つながっていれば、いつも名前を答える。
const addressOf = ({ host }: PhonesAnswer) =>
  host === null ? {} : { sub: `https://${host}` };

const REGISTER = "デバイスは、次の画面の「登録を始める」で登録します。";

function readyOutcome(answer: PhonesAnswer, port: number): Outcome {
  const base = {
    state: "ok",
    label: LABEL,
    ...addressOf(answer),
  } as const;
  return answer.registered > 0
    ? { ...base, text: `${answer.registered}台を登録しています` }
    : {
        ...base,
        text: "この Mac の準備はできています",
        next: [REGISTER, screenOf(port)],
      };
}

const notReadyText = ({ registered }: PhonesAnswer) =>
  registered > 0
    ? "登録したデバイスと接続していません"
    : "使う準備をしていません";

/** 手順の中で、変わらないもの。 */
type Guide = {
  readonly host: ServiceHost;
  /** 見せるコマンドの色に使う。 */
  readonly style: Style;
  readonly options: PhoneStepOptions;
  readonly prompt: LinePrompt;
  readonly prompter: Prompter;
};

// 1行の答えを待つ。入力が閉じたら、質問の行を終わらせる。
async function askLine(
  { prompt, prompter }: Guide,
  question: string,
): Promise<string | undefined> {
  prompter.ask(`  ${question} `);
  const answer = await prompt.readLine();
  if (answer === undefined) prompter.line("");
  return answer;
}

// 様子が `passing` の外へ出るのを待つ。出なければ、最後の答えを返す。
async function settle(
  { host, options, prompter }: Guide,
  passing: readonly TunnelKind[],
): Promise<PhonesAnswer | undefined> {
  prompter.line("  確認しています…");
  let answer = await host.readPhones(options.port);
  for (let tries = 1; tries < SETTLE_TRIES; tries += 1) {
    if (answer !== undefined && !passing.includes(answer.kind)) break;
    await host.sleep(SETTLE_INTERVAL_MS);
    answer = await host.readPhones(options.port);
  }
  return answer;
}

/** 1つの段の終わり。次の様子か、そこで終わる結果。 */
type StepEnd =
  { readonly next: PhonesAnswer | undefined } | { readonly outcome: Outcome };

async function runCommands(guide: Guide, kind: CommandKind): Promise<StepEnd> {
  const { host, style, options, prompter } = guide;
  if (
    kind === "missing" &&
    (await findTool(
      "brew",
      host.env["PATH"] ?? "",
      host.files.isExecutable,
    )) === undefined
  ) {
    return {
      outcome: skipped("Homebrew が見つかりません", [
        "Tailscale は、Homebrew で入れます。",
        "Homebrew を入れてから、次を、もう一度実行してください（https://brew.sh/）。",
        SETUP,
      ]),
    };
  }
  const tailscale = await tailscaleOf(host);
  // サーバーだけが、別の場所の Tailscale を見ている。同じものを動かせないので、画面の案内に任せる。
  if (kind !== "missing" && tailscale === undefined) {
    return { outcome: leftToUser(options.port) };
  }
  const commands = phoneCommands(
    kind,
    tailscale ?? "",
    phoneSocketOf(options.dataHome, options.port),
  );
  const { lines, passing } = COMMAND_STEPS[kind];
  prompter.line("");
  for (const line of lines) prompter.line(`  ${line}`);
  prompter.line(`    ${style.cyan(commandText(commands))}`);
  if (!isYes(await askLine(guide, "実行しますか？ [Y/n]"), true)) {
    return { outcome: stopped };
  }
  for (const command of commands) {
    if ((await host.runAttached(command)) !== 0) return { outcome: failed };
  }
  return { next: await settle(guide, passing) };
}

async function tailscaleOf(host: ServiceHost): Promise<string | undefined> {
  for (const place of TAILSCALE_PLACES) {
    if (await host.files.isExecutable(place)) return place;
  }
  return undefined;
}

// 証明書は、Tailscale の管理画面でだけ有効にできる。有効になるか、やめるまで、聞き直す。
async function waitForCertificate(guide: Guide): Promise<StepEnd> {
  const { prompter } = guide;
  prompter.line("");
  prompter.line(
    "  Tailscale の管理画面で、MagicDNS と HTTPS の証明書を有効にしてください。",
  );
  prompter.line(`    ${TAILSCALE_DNS_PAGE}`);
  for (;;) {
    const answer = await askLine(
      guide,
      "有効にしたら、Enter を押してください。やめるときは、n を入力します。",
    );
    if (!isYes(answer, true)) return { outcome: stopped };
    const next = await settle(guide, ["no_https"]);
    if (next?.kind !== "no_https") return { next };
    prompter.line("  まだ有効になっていません。");
  }
}

async function finish(guide: Guide, answer: PhonesAnswer): Promise<Outcome> {
  const { port, openScreen } = guide.options;
  const base = {
    state: "done",
    label: LABEL,
    ...addressOf(answer),
  } as const;
  if (answer.registered > 0) {
    return { ...base, text: "登録したデバイスと接続しました" };
  }
  await openScreen(screenOf(port));
  return {
    ...base,
    text: "この Mac の準備ができました",
    next: [
      "登録するデバイスにも Tailscale のアプリを入れて、同じアカウントでログインしてください。",
      REGISTER,
      screenOf(port),
    ],
  };
}

// 様子が1つ進むたびに、次の段へ移る。前にいた様子へ戻ったら、回り続けないように終える。
async function walk(guide: Guide, start: PhonesAnswer): Promise<Outcome> {
  const { port } = guide.options;
  const visited = new Set<TunnelKind>();
  let answer = start;
  while (answer.kind !== "ready") {
    if (visited.has(answer.kind)) return unchanged(port);
    visited.add(answer.kind);
    if (!canGuide(answer.kind)) return leftToUser(port);
    const end = isCommandKind(answer.kind)
      ? await runCommands(guide, answer.kind)
      : await waitForCertificate(guide);
    if ("outcome" in end) return end.outcome;
    if (end.next === undefined) return unchanged(port);
    answer = end.next;
  }
  return await finish(guide, answer);
}

const INTRODUCTION = [
  "スマートフォンなどほかのデバイスからも、作業を見たり、追加したり、承認したりできます。",
  "Tailscale というサービスで、この Mac とほかのデバイスを直接接続します。",
  "Tailscale のアカウントが必要です。個人の利用は無料です。",
] as const;

async function askAndWalk(
  guide: Guide,
  answer: PhonesAnswer,
): Promise<Outcome> {
  for (const line of INTRODUCTION) guide.prompter.line(`  ${line}`);
  if (isYes(await askLine(guide, "準備を始めますか？ [y/N]"), false)) {
    return await walk(guide, answer);
  }
  return skipped(notReadyText(answer), [
    "使うときは、次を、もう一度実行してください。",
    SETUP,
  ]);
}

async function outcomeOfPhone(
  { host, say }: ServiceDeps,
  options: PhoneStepOptions,
  prompter: Prompter,
): Promise<Outcome> {
  if (host.backend === undefined) {
    return { state: "skipped", label: LABEL, text: "macOS だけが対象です" };
  }
  const answer = await host.readPhones(options.port);
  if (answer === undefined) {
    return {
      state: "skipped",
      label: LABEL,
      text: "サーバーが応答しないので、確認していません",
    };
  }
  if (answer.kind === "ready") return readyOutcome(answer, options.port);
  if (!canGuide(answer.kind)) return leftToUser(options.port);
  if (!options.ready) {
    return skipped(notReadyText(answer), [
      "ほかの項目が整ったら、始めるかを聞きます。",
    ]);
  }
  const { prompt } = options;
  if (options.check || prompt === undefined) {
    return skipped(notReadyText(answer), [
      "準備するには、ターミナルで、次を実行してください。",
      SETUP,
    ]);
  }
  return await askAndWalk(
    { host, style: say.style, options, prompt, prompter },
    answer,
  );
}

/**
 * デバイスから使う準備を確かめる。`check` でなければ、聞いてから、Tailscale を入れて、つなぐ所まで進める。
 *
 * デバイスを使わない人もいるので、この項目は、決して要対応にしない。
 *
 * - macOS でないときと、サーバーが答えないときは、対象外にする
 * - つながっていれば、済み。登録したデバイスの数か、登録の画面を伝える
 * - ほかの項目が整うまでと、`check` と、端末でないときは、聞かずに、始め方を伝える
 * - 端末なら、説明して、聞いてから始める。何も入力せずに Enter を押したら、始めない
 * - 様子ごとに、次のコマンドを1つ見せ、聞いてから、この端末につないで動かす。パスワードは、道具が直に聞く
 * - 途中でやめても、次は、その時の様子から始まる。進み具合は、記録しない
 *
 * 公開をやめる、ログアウトするなど、ほかの用途の設定まで変えることは、動かさない。画面の案内に任せる。
 *
 * @param deps 環境と、出力の先。
 * @param options オプション。
 * @param prompter 質問と、質問の前の説明を書く先。
 * @returns 項目の結果。勧めるコマンドは、いつも、パス付きにしてある。
 */
export async function checkPhone(
  deps: ServiceDeps,
  options: PhoneStepOptions,
  prompter: Prompter,
): Promise<Outcome> {
  return qualifiedOutcome(
    deps.host,
    await outcomeOfPhone(deps, options, prompter),
  );
}

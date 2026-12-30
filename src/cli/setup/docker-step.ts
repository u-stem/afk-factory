import type { DockerAnswer, ServiceHost } from "@/cli/service/host";
import type { ServiceDeps } from "@/cli/service/service";
import { guardSignals } from "@/cli/service/signal-guard";
import {
  askLine,
  confirm,
  type Guide,
  runAll,
  runAsked,
  settle,
  SETUP,
  skipped,
  withoutBrew,
} from "@/cli/setup/guide";
import type { Outcome, Prompter } from "@/cli/setup/outcome";
import { isYes, type LinePrompt } from "@/cli/setup/prompt";
import { qualifiedOutcome } from "@/cli/setup/service-step";
import { APP_NAME } from "@/shared/app-name";

/** Docker の確かめと準備のオプション。 */
export type DockerStepOptions = {
  /** 調べるだけにするか。何も変えない。 */
  readonly check: boolean;
  /** 聞く口。標準入力か標準出力が端末でなければ、聞けないので undefined。 */
  readonly prompt: LinePrompt | undefined;
  /** ほかの項目が、すべて整っているか。整うまでは、始めるかを聞かない。 */
  readonly ready: boolean;
  /** サーバーのポート。 */
  readonly port: number;
};

const LABEL = "Docker";

/**
 * Homebrew が置く `sbx` の場所。
 *
 * `src/server/infrastructure/sandbox/sbx-command.ts` の写しで、食い違いは `docker-step.small.test.ts` が見つける。
 */
export const SBX = "/opt/homebrew/bin/sbx";

// Claude にログインするためだけの VM。実行の VM(`afk-<ID>`)とも、ひな形を作る VM とも、名前が重ならない。
const LOGIN_VM = `${APP_NAME}-login`;

// 道具の答えを待つ時間の上限(ミリ秒)。
const QUIET_LIMIT_MS = 60_000;

/** 準備の段。前の段が済むまで、後の段は確かめられない。 */
type Stage =
  "missing" | "signed_out" | "claude_signed_out" | "github_stored" | "ready";

function stageOf({ installed, problem }: DockerAnswer): Stage {
  if (!installed) return "missing";
  switch (problem) {
    case "docker_not_ready":
      return "signed_out";
    case "docker_login_missing":
      return "claude_signed_out";
    case "docker_github_login":
      return "github_stored";
    case null:
      return "ready";
  }
}

// 結果を見ずに動かす。済んでいれば失敗する決めごとと、後片付けに使う。
// 自分のプロセスグループで動かし、Ctrl-C を届かせない。重ねて押しても、後片付けを終わらせるためである。
async function runQuietly(
  host: ServiceHost,
  args: readonly string[],
): Promise<void> {
  await host.runTool([SBX, "--no-input", ...args], {
    env: { PATH: host.env["PATH"] ?? "", HOME: host.home },
    timeoutMs: QUIET_LIMIT_MS,
    killGroup: true,
  });
}

const install = async (guide: Guide): Promise<Outcome | undefined> =>
  (await withoutBrew(guide, "Docker Sandboxes")) ??
  runAsked(
    guide,
    [
      "Docker Sandboxes を入れます。",
      "先に、Docker の配布元（docker/tap）を、Homebrew に信頼させます。",
    ],
    [
      ["brew", "trust", "docker/tap"],
      ["brew", "install", "docker/tap/sbx"],
    ],
  );

const signIn = (guide: Guide): Promise<Outcome | undefined> =>
  runAsked(
    guide,
    [
      "Docker にログインします。URL が出たら、ブラウザで開いて、ログインしてください。",
    ],
    [[SBX, "login"]],
  );

// 設定は、ログインの段でなく、ここでまとめて変える。前から `sbx` にログインしていた Mac でも、途中で失敗してやり直したときも、変わるようにするためである。
async function signInToClaude(guide: Guide): Promise<Outcome | undefined> {
  const { host } = guide;
  const commands = [
    [SBX, "settings", "set", "telemetry.disabled", "true"],
    [SBX, "settings", "set", "ssh.agentForwardingEnabled", "false"],
    [SBX, "daemon", "restart"],
    [SBX, "create", "--name", LOGIN_VM, "claude"],
    [SBX, "exec", "-it", LOGIN_VM, "claude", "auth", "login"],
  ];
  const refused = await confirm(
    guide,
    [
      "VM で使う Claude にログインします。この Mac の Claude のログインとは別です。",
      "",
      "先に、Docker Sandboxes の設定を変えます。自分で使っている VM にも効きます。",
      "- 利用状況を、Docker に送らないようにします。",
      "- この Mac の SSH の鍵を、VM から使えないようにします。",
      "- 通信の決まりがまだなければ、`sbx policy init balanced` で決めます。",
      "変えた後に起動し直すので、動いている VM は止まります。",
      "",
      `ログインのためだけの VM「${LOGIN_VM}」を作ります。同じ名前の VM があれば消し、終わったときにも消します。`,
      "URL が出たら、ブラウザで開いて、ログインしてください。",
    ],
    commands,
  );
  if (refused !== undefined) return refused;
  // Ctrl-C で終えると、VM が残る。動かしている道具には届くので、そこで止まり、下で消してから終える。
  const guard = guardSignals(() => undefined);
  try {
    // 全体の通信の決まりがないと、VM を作れない。もう決めてあれば、失敗して、何も変わらない。
    await runQuietly(host, ["policy", "init", "balanced"]);
    // 前に途中で止めたときの VM が残っていると、同じ名前で作れない。
    await runQuietly(host, ["rm", "--force", LOGIN_VM]);
    return await runAll(guide, commands, guard.interrupted);
  } finally {
    await runQuietly(host, ["rm", "--force", LOGIN_VM]);
    guard.release();
  }
}

// 消すのは、利用者に任せる。自分の VM のために登録したものかもしれないためである。
const GITHUB_STORED = skipped(LABEL, "GitHub の認証が登録されています", [
  "VM の中から GitHub を操作できてしまうため、Docker を使う作業は始まりません。",
  "消すときは、次を実行してください。",
  { command: "sbx secret rm github" },
]);

const STAGES: Readonly<
  Record<
    Exclude<Stage, "ready">,
    (guide: Guide) => Promise<Outcome | undefined>
  >
> = {
  missing: install,
  signed_out: signIn,
  claude_signed_out: signInToClaude,
  github_stored: async () => GITHUB_STORED,
};

const screenOf = (port: number) => `http://127.0.0.1:${port}/settings/docker`;

// 段が1つ進むたびに、次へ移る。前にいた段から進まなければ、回り続けないように終える。
async function walk(
  guide: Guide,
  port: number,
  start: Exclude<Stage, "ready">,
): Promise<Outcome> {
  const visited = new Set<Stage>();
  let stage: Stage = start;
  while (stage !== "ready") {
    if (visited.has(stage)) return unchanged(port);
    visited.add(stage);
    const ended = await STAGES[stage](guide);
    if (ended !== undefined) return ended;
    const current = stage;
    const answer = await settle(
      guide,
      () => guide.host.readDocker(port),
      (seen) => stageOf(seen) === current,
    );
    if (answer === undefined) return unchanged(port);
    stage = stageOf(answer);
  }
  return {
    state: "done",
    label: LABEL,
    text: "準備ができました",
    next: ["Docker は、「初期設定」のタスクを追加するときに選べます。"],
  };
}

const unchanged = (port: number) =>
  skipped(LABEL, "Docker の様子が変わりませんでした", [
    "今の様子は、次の画面に出ます。",
    screenOf(port),
    "続きは、次を、もう一度実行すると、始められます。",
    SETUP,
  ]);

const NOT_READY = "使う準備をしていません";

const INTRODUCTION = [
  "テストに DB のコンテナなどが必要なリポジトリでも、作業できるようになります。",
  "Docker Sandboxes というツールで、作業ごとに、Docker の入った VM を作ります。",
  "Docker のアカウントが必要です。",
] as const;

async function outcomeOfDocker(
  { host, say }: ServiceDeps,
  options: DockerStepOptions,
  prompter: Prompter,
): Promise<Outcome> {
  if (host.backend === undefined) {
    return { state: "skipped", label: LABEL, text: "macOS だけが対象です" };
  }
  const answer = await host.readDocker(options.port);
  if (answer === undefined) {
    return {
      state: "skipped",
      label: LABEL,
      text: "サーバーから様子を読めないので、確認していません",
    };
  }
  const stage = stageOf(answer);
  if (stage === "ready") {
    return { state: "ok", label: LABEL, text: "準備ができています" };
  }
  if (stage === "github_stored") return GITHUB_STORED;
  if (!options.ready) {
    return skipped(LABEL, NOT_READY, [
      "ほかの項目が整ったら、始めるかを聞きます。",
    ]);
  }
  const { prompt } = options;
  if (options.check || prompt === undefined) {
    return skipped(LABEL, NOT_READY, [
      "準備するには、ターミナルで、次を実行してください。",
      SETUP,
    ]);
  }
  const paint = say.style.cyan;
  const guide: Guide = { host, label: LABEL, paint, prompt, prompter };
  for (const line of INTRODUCTION) prompter.line(`  ${line}`);
  if (isYes(await askLine(guide, "準備を始めますか？ [y/N]"), false)) {
    return await walk(guide, options.port, stage);
  }
  return skipped(LABEL, NOT_READY, [
    "使うときは、次を、もう一度実行してください。",
    SETUP,
  ]);
}

/**
 * Docker を使うリポジトリの準備を確かめる。`check` でなければ、聞いてから、Docker Sandboxes を入れて、ログインする所まで進める。
 *
 * Docker を使わない人もいるので、この項目は、決して要対応にしない。
 *
 * - macOS でないときと、サーバーが答えないときは、対象外にする
 * - ほかの項目が整うまでと、`check` と、端末でないときは、聞かずに、始め方を伝える
 * - 端末なら、説明して、聞いてから始める。何も入力せずに Enter を押したら、始めない
 * - 段ごとに、次のコマンドを見せ、聞いてから、この端末につないで動かす。ログインは、道具が直に行う
 * - 途中でやめても、次は、その時の段から始まる。進み具合は、記録しない
 *
 * 様子は、サーバーに聞く。何が足りないかの決まりを、サーバーの1か所にするためである。
 *
 * @param deps 環境と、出力の先。
 * @param options オプション。
 * @param prompter 質問と、質問の前の説明を書く先。
 * @returns 項目の結果。勧めるコマンドは、いつも、パス付きにしてある。
 */
export async function checkDocker(
  deps: ServiceDeps,
  options: DockerStepOptions,
  prompter: Prompter,
): Promise<Outcome> {
  return qualifiedOutcome(
    deps.host,
    await outcomeOfDocker(deps, options, prompter),
  );
}

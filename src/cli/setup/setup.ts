import { shellWord } from "@/cli/lib/shell";
import { padEnd } from "@/cli/lib/text";
import {
  dataHomeOf,
  type InstallFlags,
  type Locations,
  locationsOf,
  planEnvironment,
} from "@/cli/service/definition";
import {
  refuseDisposableCheckout,
  refuseRoot,
  type ServiceDeps,
} from "@/cli/service/service";
import { checkDocker } from "@/cli/setup/docker-step";
import { checkClaudeLogin, checkGhLogin } from "@/cli/setup/logins";
import { checkNotifier } from "@/cli/setup/notify-step";
import {
  type Outcome,
  type OutcomeEnv,
  outcomeLines,
  type Prompter,
} from "@/cli/setup/outcome";
import { launcherPath, placeCli } from "@/cli/setup/path-link";
import { checkPhone } from "@/cli/setup/phone-step";
import type { LinePrompt } from "@/cli/setup/prompt";
import {
  checkService,
  readInstalledDefinition,
} from "@/cli/setup/service-step";
import { APP_NAME, COMMAND_NAME } from "@/shared/app-name";

/** `afktory setup` のオプション。 */
export type SetupOptions = {
  readonly flags: InstallFlags;
  /** 調べるだけにするか。何も変えない。 */
  readonly check: boolean;
  /** 利用者に1行の答えを聞く口。標準入力か標準出力が端末でなければ、聞けないので undefined。 */
  readonly prompt: LinePrompt | undefined;
  /** 画面の URL を、既定のブラウザで開く。開けなくても投げない。 */
  readonly openScreen: (url: string) => Promise<unknown>;
};

/** `runSetup` の結果。 */
export type SetupResult = {
  /** 利用者の手が要る項目の数。0 なら、整っている。 */
  readonly needs: number;
};

const TITLE = `${APP_NAME} のセットアップ`;

// 項目の名前。回っている行にも使う。
const NAME_WIDTH = 12;

/**
 * 初めての準備を、順に確かめて、整える。
 *
 * 項目は、次の7つで、1項目が1行である。確かめている間は、その行で回す。
 *
 * 1. CLI を PATH に置く
 * 2. `gh` のログインを確かめる
 * 3. `claude` のログインを確かめる
 * 4. サービスを確かめて、なければ入れる(macOS だけ)
 * 5. 更新が止まったときの通知を確かめて、端末なら、聞いてから設定する(macOS だけ)
 * 6. デバイスから使う準備を確かめて、ほかが整っていて端末なら、聞いてから、Tailscale を入れてつなぐ(macOS だけ)
 * 7. Docker を使うリポジトリの準備を確かめて、ほかが整っていて端末なら、聞いてから、Docker Sandboxes を入れてログインする(macOS だけ)
 *
 * 何度実行しても、2度目は何も変えない。`check` なら、1度目も何も変えない。
 * 手が要る項目があっても、後の確かめは続ける。
 * 5つ目は、設定しなくても、知らせは届くので、手が要る項目に数えない。6つ目と7つ目も、使わない人がいるので、数えない。
 *
 * @param deps 環境と、出力の先。
 * @param options オプション。
 * @returns 手が要る項目の数。
 * @throws {CliError} root か worktree で動かしたとき、オプションが誤っているとき。
 */
export async function runSetup(
  deps: ServiceDeps,
  options: SetupOptions,
): Promise<SetupResult> {
  const { host, say } = deps;
  refuseRoot(host, `${COMMAND_NAME} setup を`);
  await refuseDisposableCheckout(host);
  // 書く前に、オプションの誤りを断る。
  const plan = planEnvironment(host.env, options.flags);
  // 定義は、1度だけ読む。読めなくても、PATH とログインの確かめは続ける。
  const definition = await readInstalledDefinition(host);
  // 入っているサービスがあれば、その定義の環境変数と場所を使う。なければ、これから入れる定義のものを使う。
  // ログインの確かめが、このシェルでなく、サービスが見るものを見るため。
  const installed =
    definition?.kind === "ok" ? definition.installed : undefined;
  const environment = installed?.environment ?? plan.environment;
  const locations: Locations =
    installed === undefined
      ? locationsOf(plan.environment, host.root, host.home)
      : locationsOf(
          installed.environment,
          installed.workingDirectory,
          host.home,
        );

  const { style } = say;
  const env: OutcomeEnv = { style, width: say.width, place: say.place };
  // 項目の行は、字下げと印を、自分で付ける。端末では、そのまま書く。
  const emit = (line: string) =>
    style.marked ? say.raw(`${line}\n`) : say.line(line);

  say.title(TITLE);
  say.plain(TITLE);
  say.line(style.dim(say.place(host.root)));
  if (options.check) say.line(style.dim("確認だけで、何も変えません"));
  say.blank();

  let needs = 0;
  let unconfirmed = false;
  // 1項目を確かめて、1行を書く。確かめている間は、その行で回す。質問の前には、先に消す。
  const item = async (
    label: string,
    check: (prompter: Prompter) => Promise<Outcome>,
  ): Promise<Outcome> => {
    const step = say.step(`${padEnd(label, NAME_WIDTH)}確認しています`);
    const prompter: Prompter = {
      line: (text) => {
        step.clear();
        emit(text);
      },
      ask: (text) => {
        step.clear();
        say.raw(text);
      },
    };
    try {
      const outcome = await check(prompter);
      step.clear();
      if (outcome.state === "needs") needs += 1;
      if (outcome.state === "unconfirmed") unconfirmed = true;
      for (const line of outcomeLines(outcome, env)) emit(line);
      return outcome;
    } finally {
      step.clear();
    }
  };

  await item("CLI", () => placeCli(host, options.check));
  await item("GitHub", () =>
    checkGhLogin(host, environment, installed !== undefined),
  );
  await item("Claude", () =>
    checkClaudeLogin(host, locations, environment, installed !== undefined),
  );
  await item("サービス", async () => {
    const outcome = await checkService(deps, {
      ...options,
      definition: definition ?? { kind: "missing" },
    });
    // 画面の URL は、サーバーが答えているときだけ、サービスの行に添える。
    if ((await host.probeServer(locations.port)).kind !== "factory") {
      return outcome;
    }
    return { ...outcome, sub: `http://127.0.0.1:${locations.port}` };
  });
  await item("通知", (prompter) =>
    checkNotifier(
      deps,
      { check: options.check, prompt: options.prompt },
      prompter,
    ),
  );

  // 使わない人もいる項目は、ほかがすべて整ってから聞く。
  const ready = needs === 0 && !unconfirmed;
  await item("デバイス", (prompter) =>
    checkPhone(
      deps,
      {
        check: options.check,
        prompt: options.prompt,
        ready,
        port: locations.port,
        dataHome: dataHomeOf(environment, host.home),
        openScreen: options.openScreen,
      },
      prompter,
    ),
  );

  await item("Docker", (prompter) =>
    checkDocker(
      deps,
      {
        check: options.check,
        prompt: options.prompt,
        ready,
        port: locations.port,
      },
      prompter,
    ),
  );

  const command = `${shellWord(launcherPath(host))} setup`;
  if (needs === 0) {
    const done = options.check
      ? "すべて整っています。"
      : unconfirmed
        ? "あとはサーバーの起動を確認するだけです。"
        : "準備ができました。";
    say.conclude(done, done, undefined);
    return { needs };
  }
  const left = `あと${needs}件で準備ができます。`;
  say.conclude(left, left, undefined);
  const again = options.check
    ? "整えるには、実行してください:"
    : "済ませたら、もう一度実行してください:";
  say.line(`${style.dim(again)} ${style.cyan(command)}`);
  if (options.check) {
    say.line(style.dim("手で済ませる項目は、各項目の下に書いてあります。"));
  }
  return { needs };
}

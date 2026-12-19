import { shellWord } from "@/cli/lib/shell";
import {
  type InstallFlags,
  locationsOf,
  planEnvironment,
} from "@/cli/service/definition";
import {
  refuseDisposableCheckout,
  refuseRoot,
  type ServiceDeps,
} from "@/cli/service/service";
import { checkLogins } from "@/cli/setup/logins";
import { checkNotifier, type LinePrompt } from "@/cli/setup/notify-step";
import { type Outcome, outcomeLines, type Reporter } from "@/cli/setup/outcome";
import { launcherPath, placeAfkctl } from "@/cli/setup/path-link";
import {
  checkService,
  readInstalledDefinition,
} from "@/cli/setup/service-step";

/** `afkctl setup` のオプション。 */
export type SetupOptions = {
  readonly flags: InstallFlags;
  /** 調べるだけにするか。何も変えない。 */
  readonly check: boolean;
  /** 利用者に1行の答えを聞く口。標準入力か標準出力が端末でなければ、聞けないので undefined。 */
  readonly prompt: LinePrompt | undefined;
};

/** `runSetup` の結果。 */
export type SetupResult = {
  /** 利用者の手が要る項目の数。0 なら、整っている。 */
  readonly needs: number;
};

/**
 * 初めての準備を、順に確かめて、整える。
 *
 * 1. `afkctl` を PATH に置く
 * 2. `gh` と `claude` のログインを確かめる
 * 3. サービスを確かめて、なければ入れる(macOS だけ)
 * 4. 更新が止まったときの通知を確かめて、端末なら、聞いてから設定する(macOS だけ)
 *
 * 何度実行しても、2度目は何も変えない。`check` なら、1度目も何も変えない。
 * 手が要る項目があっても、後の確かめは続ける。
 * 4つ目は、設定しなくても、知らせは届くので、手が要る項目に数えない。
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
  refuseRoot(host, "afkctl setup を");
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
  const locations =
    installed === undefined
      ? locationsOf(plan.environment, host.root, host.home)
      : locationsOf(
          installed.environment,
          installed.workingDirectory,
          host.home,
        );

  let needs = 0;
  const report: Reporter = {
    line: (text) => say.line(text),
    outcome: (outcome: Outcome) => {
      if (outcome.state === "needs") needs += 1;
      for (const line of outcomeLines(outcome)) say.line(line);
    },
  };

  say.line(
    options.check
      ? `afkctl のセットアップを確かめます（何も変えません）: ${host.root}`
      : `afkctl のセットアップをします: ${host.root}`,
  );
  say.line("1. afkctl を PATH に置く");
  report.outcome(await placeAfkctl(host, options.check));
  say.line("2. ログイン");
  for (const outcome of await checkLogins(
    host,
    locations,
    environment,
    installed !== undefined,
  )) {
    report.outcome(outcome);
  }
  say.line("3. サービス");
  await checkService(
    deps,
    { ...options, definition: definition ?? { kind: "missing" } },
    report,
  );
  say.line("4. 通知");
  await checkNotifier(
    deps,
    { check: options.check, prompt: options.prompt },
    report,
  );

  const command = shellWord(launcherPath(host));
  if (needs === 0) {
    say.line(options.check ? "すべて整っています。" : "準備ができました。");
  } else {
    say.line(`要対応が${needs}件あります。`);
    say.line(
      options.check
        ? `整えるには、実行してください: ${command} setup（手で済ませる項目は、各項目の下に書いてあります）`
        : `済ませたら、もう一度実行してください: ${command} setup`,
    );
  }
  if ((await host.probeServer(locations.port)).kind === "factory") {
    say.line(`画面: http://127.0.0.1:${locations.port}`);
  }
  return { needs };
}

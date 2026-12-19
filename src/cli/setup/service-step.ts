import { CliError } from "@/cli/errors";
import { shellWord } from "@/cli/lib/shell";
import { stripControl, toOneLine } from "@/cli/lib/text";
import type { InstalledService } from "@/cli/service/backend";
import {
  type InstallFlags,
  type Locations,
  locationsOf,
  planEnvironment,
} from "@/cli/service/definition";
import type { ServiceHost } from "@/cli/service/host";
import {
  type Definition,
  installService,
  prepareInstall,
  readDefinition,
  refuseInstallBlockers,
  type Say,
  type ServiceDeps,
} from "@/cli/service/service";
import type { Outcome, Reporter } from "@/cli/setup/outcome";
import { launcherPath } from "@/cli/setup/path-link";

/**
 * 入っているサービスの定義の、読み取りの結果。
 *
 * `failed` は、読もうとして、失敗したこと。ファイルの権限など、定義の中身以前の問題である。
 */
export type DefinitionRead =
  Definition | { readonly kind: "failed"; readonly message: string };

/**
 * 入っているサービスの定義を、1度だけ読む。失敗は、投げずに、結果として返す。
 *
 * 読めなくても、PATH とログインの確かめは続けたいので、`setup` の最初に1度だけ読んで、各段に渡す。
 *
 * @param host 環境。
 * @returns 読み取りの結果。サービスの仕組みのない環境では undefined。
 */
export async function readInstalledDefinition(
  host: ServiceHost,
): Promise<DefinitionRead | undefined> {
  if (host.backend === undefined) return undefined;
  try {
    return await readDefinition(host, host.backend);
  } catch (error) {
    const message = error instanceof CliError ? error.message : String(error);
    return { kind: "failed", message: toOneLine(stripControl(message)) };
  }
}

/** サービスの確かめと設置のオプション。 */
export type ServiceStepOptions = {
  /** `readInstalledDefinition` の結果。サービスの仕組みのない環境では、使わない。 */
  readonly definition: DefinitionRead;
  readonly flags: InstallFlags;
  /** 調べるだけにするか。 */
  readonly check: boolean;
};

// 何も書かない。入れるかどうかを決めるための確かめが、助言を2度書かないようにする。
const ignore = (): void => {};
const SILENT: Say = { line: ignore, raw: ignore, note: ignore };

/**
 * 文の中の、素の `afkctl service` と `afkctl setup` を、このチェックアウトの `bin/afkctl` のパスに替える。
 *
 * セットアップの出力が勧めるコマンドは、貼ればそのまま動くものにする。
 * 1つ目の確かめで PATH に置けていなければ、素の `afkctl` は見つからない。
 * すでに、パスの付いたものと、引用符で囲んだものは、替えない。
 *
 * @param host 環境。
 * @param text 替える文。
 */
export function qualify(host: ServiceHost, text: string): string {
  return text.replaceAll(
    /(?<![\w/'-])afkctl (?=service\b|setup\b)/g,
    `${shellWord(launcherPath(host))} `,
  );
}

// 行の頭に空白を足して書く。サービスの操作の出力を、セットアップの出力の中に収める。
function indented(host: ServiceHost, say: Say): Say {
  return {
    ...say,
    line: (text) => say.line(`    ${qualify(host, text)}`),
    note: (text) => say.note(`    ${qualify(host, text)}`),
  };
}

// 利用者に見せて終える失敗を、要対応の結果にする。
function refusal(error: CliError): Outcome {
  return {
    state: "needs",
    text: toOneLine(stripControl(error.message)),
    next: error.hint === undefined ? [] : error.hint.split("\n"),
  };
}

// 動いているかが分かっているとき以外は、整ったとは言わない。
// 動いているときは、何を使って動いているかを添える。
function runningOutcome(
  running: boolean | undefined,
  locations: Locations,
): Outcome {
  if (running === true) {
    return {
      state: "ok",
      text: "サービスは、入っていて、動いています。",
      next: [
        `データベース: ${toOneLine(locations.database)}`,
        `データのフォルダ: ${toOneLine(locations.dataDir)}`,
      ],
    };
  }
  return {
    state: "needs",
    text:
      running === false
        ? "サービスは、入っていますが、止まっています。"
        : "サービスは入っていますが、動いているかを読めませんでした。",
    next: [
      "afkctl service start で起こせます。",
      "起こしても止まるときは、afkctl service logs で、理由を確かめてください。",
    ],
  };
}

/** 入れ直すときに、入っている定義の値から変える場所とポート。変えないものは undefined。 */
type Requested = {
  readonly database: string | undefined;
  readonly dataDir: string | undefined;
  readonly port: number | undefined;
};

const NOTHING_REQUESTED: Requested = {
  database: undefined,
  dataDir: undefined,
  port: undefined,
};

// 入っている定義が使う場所とポート。相対パスは、定義の作業のフォルダを基準に読む。
function installedLocations(
  host: ServiceHost,
  installed: InstalledService,
): Locations {
  return locationsOf(
    installed.environment,
    installed.workingDirectory,
    host.home,
  );
}

/**
 * 入っているサービスを入れ直すコマンドを、入っている定義の値から作る。
 *
 * 場所とポートは、既定と同じでも、いつも全部を書く。
 * 省くと、貼ったシェルの環境変数(`XDG_DATA_HOME` など)で、場所が変わってしまうことがある。
 * 素の `service install` は、場所を既定に戻してしまうので、案内に使わない。
 *
 * @param requested 入っている値の代わりに使う、指定された値。
 */
function reinstallCommand(
  host: ServiceHost,
  installed: InstalledService,
  requested: Requested,
): string {
  const actual = installedLocations(host, installed);
  return [
    shellWord(launcherPath(host)),
    "service",
    "install",
    "--database",
    shellWord(requested.database ?? actual.database),
    "--data-dir",
    shellWord(requested.dataDir ?? actual.dataDir),
    "--port",
    String(requested.port ?? actual.port),
  ].join(" ");
}

// 指定されたオプションだけを、絶対パスと数にして返す。指定のないものは undefined。
function requestedOf(host: ServiceHost, flags: InstallFlags): Requested {
  const plan = planEnvironment(host.env, flags);
  const places = locationsOf(plan.environment, host.root, host.home);
  return {
    database: flags.database === undefined ? undefined : places.database,
    dataDir: flags.dataDir === undefined ? undefined : places.dataDir,
    port: flags.port === undefined ? undefined : places.port,
  };
}

// 指定と、入っている定義の違いを、オプションごとの1行にする。
function requestedDifferences(
  requested: Requested,
  actual: Locations,
): string[] {
  const rows: readonly (readonly [string, string, string | undefined])[] = [
    ["--database", actual.database, requested.database],
    ["--data-dir", actual.dataDir, requested.dataDir],
    ["--port", String(actual.port), requested.port?.toString()],
  ];
  return rows.flatMap(([name, installed, wanted]) =>
    wanted === undefined || wanted === installed
      ? []
      : [
          `${name}: 入っているのは ${toOneLine(installed)}、指定は ${toOneLine(wanted)}`,
        ],
  );
}

/**
 * 入っていて、読める定義を、今のチェックアウトと指定に照らして確かめる。何も書かない。
 *
 * 見るのは、次の4つだけである。PATH や LANG など、環境変数の違いは、問わない。
 *
 * - 作業のフォルダが、このチェックアウトか
 * - 指定された場所とポートが、入っている定義と同じか
 * - 定義が指す Bun があり、このチェックアウトの Bun と同じか
 * - 読み込まれて、動いているか
 *
 * 入れ直す案内は、入っている定義の場所とポートを写したコマンドにする。
 */
async function checkInstalled(
  host: ServiceHost,
  installed: InstalledService,
  flags: InstallFlags,
  loaded: { readonly loaded: boolean; readonly running?: boolean | undefined },
): Promise<Outcome> {
  const actual = installedLocations(host, installed);
  const requested = requestedOf(host, flags);
  const again = (asked: Requested = NOTHING_REQUESTED) =>
    reinstallCommand(host, installed, asked);
  if (installed.workingDirectory !== host.root) {
    return {
      state: "needs",
      text: `サービスは、別のチェックアウトを指しています: ${toOneLine(installed.workingDirectory)}`,
      next: [
        "書き替えません。",
        "このチェックアウトに移すときは、次を実行してください。",
        "場所とポートは、入っているサービスと同じものを、全部付けてあります。",
        again(),
      ],
    };
  }
  const differences = requestedDifferences(requested, actual);
  if (differences.length > 0) {
    return {
      state: "needs",
      text: "入っているサービスの場所かポートが、指定と違います。",
      next: [
        ...differences,
        "書き替えません。",
        "指定どおりに入れ直すときは、次を実行してください。",
        again(requested),
      ],
    };
  }
  const bun = installed.programArguments[0];
  if (bun !== undefined && !(await host.files.isExecutable(bun))) {
    return {
      state: "needs",
      text: `サービスが使う Bun が、見つかりません: ${toOneLine(bun)}`,
      next: [
        "書き替えません。",
        "入れ直すときは、次を実行してください。",
        "場所とポートは、入っているサービスと同じものを、全部付けてあります。",
        again(),
      ],
    };
  }
  const pinned = await host.resolveBun(host.root);
  if (bun !== undefined && pinned !== undefined && pinned !== bun) {
    return {
      state: "needs",
      text: "サービスが使う Bun が、このチェックアウトの Bun と違います。",
      next: [
        `入っているサービス: ${toOneLine(bun)}`,
        `このチェックアウト: ${toOneLine(pinned)}`,
        "書き替えません。",
        "入れ直すときは、次を実行してください。",
        "場所とポートは、入っているサービスと同じものを、全部付けてあります。",
        again(),
      ],
    };
  }
  return loaded.loaded
    ? runningOutcome(loaded.running, actual)
    : {
        state: "needs",
        text: "サービスの定義はありますが、読み込まれていません。",
        next: ["afkctl service start で起こせます。"],
      };
}

/**
 * サービスを確かめる。`check` でなく、まだ入っていなければ、入れる。
 *
 * 入れるのは `afkctl service install` と同じ処理である。
 * 入っていて読めるときは、書き直さず、`checkInstalled` の4つだけを確かめる。
 * 動いているサーバーを、起こし直さない。
 * macOS でなければ、対象外として、`bun start` を案内する。
 *
 * @param deps 環境と、出力の先。
 * @param options オプション。
 * @param report 結果を書く先。
 * @throws {CliError} 使い方の誤りと、確かめの失敗でない失敗のとき。
 */
export async function checkService(
  deps: ServiceDeps,
  options: ServiceStepOptions,
  rawReport: Reporter,
): Promise<void> {
  const { host, say } = deps;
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
  const backend = host.backend;
  if (backend === undefined) {
    report.outcome({
      state: "skipped",
      text: "サービスは、macOS だけが対象です。この環境では、入れません。",
      next: ["サーバーは、リポジトリで bun start を実行して起動してください。"],
    });
    return;
  }
  const previous = options.definition;
  if (previous.kind === "failed") {
    report.outcome({
      state: "needs",
      text: `サービスの定義を読めませんでした: ${previous.message}`,
      next: [
        `定義のファイル: ${toOneLine(backend.unitPath)}`,
        "権限と、ファイルの中身を確かめてください。",
        "確かめるまで、入れず、書き替えません。",
      ],
    });
    return;
  }
  try {
    const state = await backend.inspect();
    if (previous.kind === "ok") {
      report.outcome(
        await checkInstalled(host, previous.installed, options.flags, state),
      );
      return;
    }
    if (previous.kind === "missing" && !state.loaded) {
      // 入れられない理由(足りない道具、ほかのサーバーが使っているポートや DB)は、`--check` でも伝える。
      const prepared = await prepareInstall(
        { host, say: SILENT },
        options.flags,
      );
      if (options.check) {
        await refuseInstallBlockers(
          host,
          SILENT,
          previous,
          state,
          locationsOf(prepared.plan.environment, host.root, host.home),
          false,
        );
        report.outcome({
          state: "needs",
          text: "サービスが、入っていません。",
          next: [`${shellWord(launcherPath(host))} setup で入れます。`],
        });
        return;
      }
      report.line(
        "  サービスを入れます（afkctl service install と同じ処理です）。",
      );
      const installed = await installService(
        { host, say: indented(host, say) },
        // 入れるのは、読み込まれていないときだけである。進行中の実行を止めることは、ない。
        // 「入っていない」と見てから鍵を取るまでの間に、ほかの操作が入れたものは、書き直さない。
        { flags: options.flags, now: false, onlyIfMissing: true },
      );
      if (installed.kind === "kept") {
        report.outcome(
          installed.previous.kind === "ok"
            ? await checkInstalled(
                host,
                installed.previous.installed,
                options.flags,
                installed.state,
              )
            : unusable(installed.previous, host, backend.unitPath),
        );
        return;
      }
      const after = await backend.inspect();
      report.outcome(
        after.loaded && after.running === true
          ? { state: "done", text: "サービスを入れて、起こしました。" }
          : {
              state: "needs",
              text: "サービスを入れましたが、動いていることを確かめられません。",
              next: [
                "afkctl service logs で、起動のようすを確かめてください。",
              ],
            },
      );
      return;
    }
    report.outcome(unusable(previous, host, backend.unitPath));
  } catch (error) {
    if (error instanceof CliError) {
      report.outcome(refusal(error));
      return;
    }
    throw error;
  }
}

// 場所を読み取れないサービスを入れ直すコマンドの形。値は、利用者が埋める。
function placeholderCommand(host: ServiceHost): string {
  return `${shellWord(launcherPath(host))} service install --database <パス> --data-dir <パス> --port <ポート>`;
}

// 読めない定義と、定義のない読み込みは、黙って書き替えない。
// 元の場所とポートが分からないので、素の `service install` は示さない。入れ直すと、場所が既定に戻る。
function unusable(
  previous: Exclude<Definition, { readonly kind: "ok" }>,
  host: ServiceHost,
  unitPath: string,
): Outcome {
  if (previous.kind === "unreadable") {
    return {
      state: "needs",
      text: "入っているサービスの定義を読めません。",
      next: [
        "書き替えません。",
        `定義のファイル: ${toOneLine(unitPath)}`,
        "このファイルから、データベース、データのフォルダ、ポートを読み取ってください。",
        "入れ直すときは、それを --database、--data-dir、--port として渡します。",
        "渡さないと、場所が既定に戻ります。",
        placeholderCommand(host),
      ],
    };
  }
  return {
    state: "needs",
    text: "launchd には読み込まれていますが、定義のファイルがありません。",
    next: [
      "書き替えません。",
      "元の場所とポートは、読み取れません。",
      "afkctl service uninstall で外します。",
      "入れ直すときは、場所とポートを自分で決めて、渡してください。",
      "渡さないと、場所が既定になります。",
      placeholderCommand(host),
    ],
  };
}

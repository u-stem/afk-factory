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
  REINSTALL_NOTE,
  type Say,
  type ServiceDeps,
  SILENT_SAY,
} from "@/cli/service/service";
import type { NextLine, Outcome } from "@/cli/setup/outcome";
import { launcherPath } from "@/cli/setup/path-link";
import { COMMAND_NAME } from "@/shared/app-name";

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

// 項目の名前。
const LABEL = "サービス";

/**
 * 文の中の、素の `afktory service` と `afktory setup` を、このチェックアウトの `bin/afktory` のパスに替える。
 *
 * セットアップの出力が勧めるコマンドは、貼ればそのまま動くものにする。
 * 1つ目の確かめで PATH に置けていなければ、素の `afktory` は見つからない。
 * すでに、パスの付いたものと、引用符で囲んだものは、替えない。
 *
 * @param host 環境。
 * @param text 替える文。
 */
function qualify(host: ServiceHost, text: string): string {
  return text.replaceAll(
    new RegExp(
      String.raw`(?<![\w/'-])${COMMAND_NAME} (?=service\b|setup\b)`,
      "g",
    ),
    `${shellWord(launcherPath(host))} `,
  );
}

/**
 * 結果の中の、勧めるコマンドを、パス付きにする。
 *
 * @param host 環境。
 * @param outcome 結果。
 */
export function qualifiedOutcome(host: ServiceHost, outcome: Outcome): Outcome {
  const qualifyLine = (line: NextLine): NextLine => {
    if (typeof line === "string") return qualify(host, line);
    return "command" in line ? { command: qualify(host, line.command) } : line;
  };
  return {
    ...outcome,
    text: qualify(host, outcome.text),
    ...(outcome.next === undefined
      ? {}
      : { next: outcome.next.map(qualifyLine) }),
  };
}

// 入れる操作の助言を、項目の行の下に置く行にする。コマンドを含む助言は、コマンドを別の行にする。
function noteLines(text: string): NextLine[] {
  const { before, command, after } = REINSTALL_NOTE;
  return text === `${before}${command}${after}`
    ? [`${before}次を、もう一度実行してください。`, { command }]
    : [text];
}

// サービスを入れる操作が書く文を、捨てる。結果は、項目の1行が伝える。
// 助言は、集めて、項目の行の下に添える。待つ間の1行は、残さずに、消す。
function quiet(say: Say, notes: NextLine[]): Say {
  return {
    ...SILENT_SAY,
    note: (text) => notes.push(...noteLines(stripControl(text))),
    step: (doing) => {
      const step = say.step(doing);
      return {
        done: () => step.clear(),
        fail: () => step.clear(),
        clear: step.clear,
      };
    },
    style: say.style,
    width: say.width,
  };
}

// 利用者に見せて終える失敗を、要対応の結果にする。
function refusal(error: CliError): Outcome {
  return {
    state: "needs",
    label: LABEL,
    text: toOneLine(stripControl(error.message)),
    next: error.hint === undefined ? [] : error.hint.split("\n"),
  };
}

// 使っている場所の行。
function placeLines(locations: Locations): NextLine[] {
  return [
    { label: "データベース", path: toOneLine(locations.database) },
    { label: "データのフォルダ", path: toOneLine(locations.dataDir) },
  ];
}

// 動いているかが分かっているとき以外は、整ったとは言わない。
// 動いているときは、場所を指定したときだけ、何を使って動いているかを添える。
function runningOutcome(
  running: boolean | undefined,
  locations: Locations,
  showPlaces: boolean,
): Outcome {
  if (running === true) {
    return {
      state: "ok",
      label: LABEL,
      text: "動いています",
      ...(showPlaces ? { next: placeLines(locations) } : {}),
    };
  }
  return {
    state: "needs",
    label: LABEL,
    text:
      running === false
        ? "入っていますが、止まっています"
        : "入っていますが、動いているかを読めませんでした",
    next: [
      "起こすには、次を実行してください。",
      { command: `${COMMAND_NAME} service start` },
      "起動しても止まるときは、次で理由を確認してください。",
      { command: `${COMMAND_NAME} service logs` },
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
  const again = (asked: Requested = NOTHING_REQUESTED) => ({
    command: reinstallCommand(host, installed, asked),
  });
  const sameForAll =
    "場所とポートは、入っているサービスと同じものを、全部付けてあります。";
  if (installed.workingDirectory !== host.root) {
    return {
      state: "needs",
      label: LABEL,
      text: "別のチェックアウトを指しています",
      sub: toOneLine(installed.workingDirectory),
      next: [
        "書き替えません。",
        "このチェックアウトに移すときは、次を実行してください。",
        sameForAll,
        again(),
      ],
    };
  }
  const differences = requestedDifferences(requested, actual);
  if (differences.length > 0) {
    return {
      state: "needs",
      label: LABEL,
      text: "場所かポートが、指定と違います",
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
      label: LABEL,
      text: "使う Bun が、見つかりません",
      sub: toOneLine(bun),
      next: [
        "書き替えません。",
        "入れ直すときは、次を実行してください。",
        sameForAll,
        again(),
      ],
    };
  }
  const pinned = await host.resolveBun(host.root);
  if (bun !== undefined && pinned !== undefined && pinned !== bun) {
    return {
      state: "needs",
      label: LABEL,
      text: "使う Bun が、このチェックアウトの Bun と違います",
      next: [
        { label: "入っているサービス", path: toOneLine(bun) },
        { label: "このチェックアウト", path: toOneLine(pinned) },
        "書き替えません。",
        "入れ直すときは、次を実行してください。",
        sameForAll,
        again(),
      ],
    };
  }
  const places =
    flags.database !== undefined ||
    flags.dataDir !== undefined ||
    flags.port !== undefined;
  return loaded.loaded
    ? runningOutcome(loaded.running, actual, places)
    : {
        state: "needs",
        label: LABEL,
        text: "定義はありますが、読み込まれていません",
        next: [
          "起こすには、次を実行してください。",
          { command: `${COMMAND_NAME} service start` },
        ],
      };
}

/**
 * サービスを確かめる。`check` でなく、まだ入っていなければ、入れる。
 *
 * 入れるのは `afktory service install` と同じ処理である。
 * 入っていて読めるときは、書き直さず、`checkInstalled` の4つだけを確かめる。
 * 動いているサーバーを、起こし直さない。
 * macOS でなければ、対象外として、`bun start` を案内する。
 *
 * 入れたときは、入れる操作の文を書かない。待つ間の1行だけを、項目の行の上に見せる。
 *
 * @param deps 環境と、出力の先。
 * @param options オプション。
 * @returns 項目の結果。勧めるコマンドは、いつも、パス付きにしてある。
 * @throws {CliError} 使い方の誤りと、確かめの失敗でない失敗のとき。
 */
export async function checkService(
  deps: ServiceDeps,
  options: ServiceStepOptions,
): Promise<Outcome> {
  return qualifiedOutcome(deps.host, await outcomeOfService(deps, options));
}

async function outcomeOfService(
  deps: ServiceDeps,
  options: ServiceStepOptions,
): Promise<Outcome> {
  const { host, say } = deps;
  const backend = host.backend;
  if (backend === undefined) {
    return {
      state: "skipped",
      label: LABEL,
      text: "macOS だけが対象です",
      next: [
        "この環境では、入れません。",
        "サーバーは、リポジトリで、次を実行して起動してください。",
        { command: "bun start" },
      ],
    };
  }
  const previous = options.definition;
  if (previous.kind === "failed") {
    return {
      state: "needs",
      label: LABEL,
      text: "定義を読めませんでした",
      next: [
        previous.message,
        { label: "定義のファイル", path: toOneLine(backend.unitPath) },
        "権限とファイルの中身を確認してください。",
        "確認できるまで、入れることも書き換えることもしません。",
      ],
    };
  }
  try {
    const state = await backend.inspect();
    if (previous.kind === "ok") {
      return await checkInstalled(
        host,
        previous.installed,
        options.flags,
        state,
      );
    }
    if (previous.kind === "missing" && !state.loaded) {
      // 入れられない理由(足りない道具、ほかのサーバーが使っているポートや DB)は、`--check` でも伝える。
      const prepared = await prepareInstall(
        { host, say: SILENT_SAY },
        options.flags,
      );
      if (options.check) {
        await refuseInstallBlockers(
          host,
          SILENT_SAY,
          previous,
          state,
          locationsOf(prepared.plan.environment, host.root, host.home),
          false,
        );
        return {
          state: "needs",
          label: LABEL,
          text: "入っていません",
          next: [
            "入れるには、次を実行してください。",
            { command: `${shellWord(launcherPath(host))} setup` },
          ],
        };
      }
      const notes: NextLine[] = [];
      const installed = await installService(
        { host, say: quiet(say, notes) },
        // 入れるのは、読み込まれていないときだけである。進行中の実行を止めることは、ない。
        // 「入っていない」と見てから鍵を取るまでの間に、ほかの操作が入れたものは、書き直さない。
        { flags: options.flags, now: false, onlyIfMissing: true },
      );
      if (installed.kind === "kept") {
        return installed.previous.kind === "ok"
          ? await checkInstalled(
              host,
              installed.previous.installed,
              options.flags,
              installed.state,
            )
          : unusable(installed.previous, host, backend.unitPath);
      }
      const after = await backend.inspect();
      const running = after.loaded && after.running === true;
      // 入れる操作の文は、書かない。ほかの場所は、`service status` が見せる。
      const where: NextLine[] = [
        "定義、ログ、Bun の場所は、次で見られます。",
        { command: `${COMMAND_NAME} service status` },
      ];
      if (!running) {
        return {
          state: "needs",
          label: LABEL,
          text: "入れましたが、動いていることを確認できません",
          next: [
            "起動の状況を次で確認してください。",
            { command: `${COMMAND_NAME} service logs` },
            ...where,
            ...notes,
          ],
        };
      }
      const places = placeLines(
        locationsOf(prepared.plan.environment, host.root, host.home),
      );
      // 動いてはいるが、サーバーが答えていない。手が要る項目には数えない(入れる操作と同じ)。
      return installed.answered
        ? {
            state: "done",
            label: LABEL,
            text: "入れて、起こしました",
            next: [...places, ...where, ...notes],
          }
        : {
            state: "unconfirmed",
            label: LABEL,
            text: "入れましたが、サーバーがまだ答えていません",
            next: [
              "起動が終わったかを次で確認してください。",
              { command: `${COMMAND_NAME} service logs` },
              ...places,
              ...where,
              ...notes,
            ],
          };
    }
    return unusable(previous, host, backend.unitPath);
  } catch (error) {
    if (error instanceof CliError) return refusal(error);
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
      label: LABEL,
      text: "入っている定義を読めません",
      next: [
        "書き替えません。",
        { label: "定義のファイル", path: toOneLine(unitPath) },
        "このファイルから、データベース、データのフォルダ、ポートを読み取ってください。",
        "入れ直すときは、それを --database、--data-dir、--port として渡します。",
        "渡さないと、場所が既定に戻ります。",
        { command: placeholderCommand(host) },
      ],
    };
  }
  return {
    state: "needs",
    label: LABEL,
    text: "launchd には読み込まれていますが、定義のファイルがありません",
    next: [
      "書き替えません。",
      "元の場所とポートは、読み取れません。",
      "外すには、次を実行してください。",
      { command: `${COMMAND_NAME} service uninstall` },
      "入れ直すときは、場所とポートを自分で決めて、渡してください。",
      "渡さないと、場所が既定になります。",
      { command: placeholderCommand(host) },
    ],
  };
}

import {
  type Choice,
  type CommandSpec,
  flagOption,
  type ParsedArgs,
  stringOption,
  takeOne,
} from "@/cli/command";
import { advise, type Context, printJson, println } from "@/cli/context";
import { ReportedFailure, usageError } from "@/cli/errors";
import { commandText } from "@/cli/lib/message";
import { homeRelative } from "@/cli/lib/place";
import { withMark } from "@/cli/lib/style";
import { excerpt } from "@/cli/lib/text";
import {
  installService,
  restartService,
  type Say,
  serviceStatus,
  showLogs,
  startService,
  statusLines,
  stopService,
  uninstallService,
} from "@/cli/service/service";
import { statusScene } from "@/cli/service/status-scene";
import { pathHint } from "@/cli/setup/path-link";
import { COMMAND_NAME } from "@/shared/app-name";

// 操作の名前。ヘルプと補完に出す順である。
const OPERATIONS = [
  "install",
  "uninstall",
  "start",
  "stop",
  "restart",
  "status",
  "logs",
] as const;

type Operation = (typeof OPERATIONS)[number];

// 操作の説明。ヘルプと補完が出す。
const OPERATION_NOTES: Readonly<Record<Operation, string>> = {
  install: "サービスを入れて、起こす。入っていれば、定義を書き直す",
  uninstall: "サービスと通知のアプリを外す。ログとデータは残す",
  start: "止まっているサービスを起こす",
  stop: "サービスを止める。start するまで止まったままにする",
  restart: "サービスを起こし直す",
  status: "サービスの状態を見る。動いていなければ、終了コード 1",
  logs: "サーバーのログの末尾を表示する",
};

function operationOf(text: string): Operation | undefined {
  return OPERATIONS.find((operation) => operation === text);
}

const OPERATION_CHOICES: readonly Choice[] = OPERATIONS.map((value) => ({
  value,
  note: OPERATION_NOTES[value],
}));

// 操作ごとに、使えるオプション。ほかの操作のオプションは、黙って捨てず、使い方の誤りにする。
const OPTIONS_OF: Readonly<Record<Operation, readonly string[]>> = {
  install: ["database", "data-dir", "port", "now"],
  uninstall: ["now"],
  start: [],
  stop: ["now"],
  restart: ["now"],
  status: ["json"],
  logs: ["lines", "follow"],
};

const DEFAULT_LINES = 100;
const MAX_LINES = 10_000;

// ログを出す行数。1から上限までの整数だけを受ける。
function readLines(text: string | undefined): number {
  if (text === undefined) return DEFAULT_LINES;
  if (!/^[1-9][0-9]{0,4}$/.test(text) || Number(text) > MAX_LINES) {
    throw usageError(
      `--lines は 1 から ${MAX_LINES} の整数で指定してください: ${excerpt(text)}`,
    );
  }
  return Number(text);
}

function rejectUnusableOptions(args: ParsedArgs, operation: Operation): void {
  const usable = OPTIONS_OF[operation];
  // 解いた値には、書かれたオプションだけがある。
  for (const name of Object.keys(args.values)) {
    if (!usable.includes(name)) {
      throw usageError(`--${name} は、${operation} では使えません。`);
    }
  }
}

// 端末に出す場面の字下げ。印が、この桁に入る。パイプには付けない。
const SCENE_INDENT = "  ";

/**
 * コマンドの出力先を、サービスの操作が書く先(`Say`)にする。
 *
 * 標準出力が端末なら、行に場面の字下げと印を付け、文の中の `afktory …` のコマンドを水色にして、パスを `~/…` に短くする。
 * 端末でなければ、今までの文をそのまま書く。
 *
 * @param context 呼び出しの文脈。
 * @param scene 場面の字下げを付けるか。JSON と、裏で始める更新の出力は、変えないので付けない。
 */
export function sayOn(context: Context, scene = true): Say {
  const { style } = context;
  const indent = scene && style.marked ? SCENE_INDENT : "";
  const { home } = context.io.service;
  const painted = (text: string) => commandText(style, text);
  return {
    line: (text) => println(context, `${indent}${painted(text)}`),
    raw: (text) => context.io.out(text),
    note: (text) => advise(context, text),
    mark: (kind, text) =>
      println(context, `${indent}${withMark(style, kind, painted(text))}`),
    detail: (text) =>
      println(context, style.marked ? `${indent}  ${painted(text)}` : text),
    plain: (text) => {
      if (!style.marked) println(context, text);
    },
    blank: () => {
      if (style.marked) println(context, "");
    },
    style,
    width: context.width,
    title: (text) => {
      if (style.marked) println(context, `${indent}${style.bold(text)}`);
    },
    conclude: (text, plain, took) => {
      if (!style.marked) {
        println(context, plain);
        return;
      }
      println(context, "");
      const time = took === undefined ? "" : `  ${style.dim(took)}`;
      println(context, `${indent}${style.bold(text)}${time}`);
    },
    step: (doing, options) =>
      context.screen.step(doing, { ...options, indent }),
    place: (path) => (style.marked ? homeRelative(path, home) : path),
  };
}

async function run(args: ParsedArgs, context: Context): Promise<void> {
  const word = takeOne(serviceCommand, args.positionals);
  const operation = operationOf(word);
  if (operation === undefined) {
    throw usageError(
      `知らない操作です: ${excerpt(word)}`,
      `使えるのは、${OPERATIONS.join("、")} です。`,
    );
  }
  rejectUnusableOptions(args, operation);
  const deps = { host: context.io.service, say: sayOn(context) };
  const now = flagOption(args, "now");
  switch (operation) {
    case "install": {
      await installService(deps, {
        flags: {
          database: stringOption(args, "database"),
          dataDir: stringOption(args, "data-dir"),
          port: stringOption(args, "port"),
        },
        now,
      });
      // 入れた後で、CLI が PATH から呼べなければ、初めての準備の入口を教える。
      const hint = await pathHint(context.io.service);
      if (hint !== undefined) advise(context, hint);
      return;
    }
    case "uninstall":
      return uninstallService(deps, { now });
    case "start":
      return startService(deps);
    case "stop":
      return stopService(deps, { now });
    case "restart":
      return restartService(deps, { now });
    case "logs":
      return showLogs(deps, {
        lines: readLines(stringOption(args, "lines")),
        follow: flagOption(args, "follow"),
      });
    case "status": {
      const report = await serviceStatus(context.io.service);
      const say = sayOn(context);
      if (context.json) printJson(context, report);
      else {
        const lines = context.style.marked
          ? statusScene(report, {
              style: context.style,
              width: context.width,
              place: say.place,
            })
          : statusLines(report);
        for (const line of lines) println(context, line);
      }
      if (!report.installed && report.loaded !== true) {
        advise(context, `${COMMAND_NAME} service install で、入れられます。`);
      }
      // 動いていなければ、終了コード 1 にする。結果は、もう書いた。
      if (report.running !== true) throw new ReportedFailure();
    }
  }
}

export const serviceCommand: CommandSpec = {
  name: "service",
  group: "ファクトリー",
  summary: "サーバーを、サービスとして動かす（macOS）",
  offline: true,
  positionals: [
    {
      name: OPERATIONS.join("|"),
      candidates: OPERATION_CHOICES,
    },
  ],
  options: {
    database: {
      type: "string",
      value: "パス",
      description: "install: DB の絶対パス（--data-dir と一緒に）",
      candidates: "file",
    },
    "data-dir": {
      type: "string",
      value: "パス",
      description: "install: フォルダの絶対パス（--database と一緒に）",
      candidates: "file",
    },
    port: {
      type: "string",
      value: "ポート",
      description: "install: 待ち受けるポート（初めて入れるときは 23500）",
    },
    now: {
      type: "boolean",
      description: "実行が進行中でも進める（stop、restart など）",
    },
    lines: {
      type: "string",
      short: "n",
      value: "行数",
      numeric: true,
      description: "logs: 末尾から表示する行数（既定は 100）",
    },
    follow: {
      type: "boolean",
      short: "f",
      description: "logs: 追加された行を表示し続ける（Ctrl-C で止める）",
    },
    json: {
      type: "boolean",
      description: "status: 状態を JSON で出力する",
    },
  },
  examples: [
    [
      `${COMMAND_NAME} service install`,
      "サーバーをサービスとして入れて、起こす",
    ],
    [
      `${COMMAND_NAME} service install --database /abs/a.db --data-dir /abs/data --port 23999`,
      "場所とポートを決めて入れる。試験用で、DB とフォルダは一緒に指定する",
    ],
    [
      `${COMMAND_NAME} service status`,
      "動いているか、どこを使っているかを見る",
    ],
    [`${COMMAND_NAME} service logs -n 50`, "ログの末尾の50行を表示する"],
    [`${COMMAND_NAME} service logs -f`, "ログを表示し続ける。Ctrl-C で止める"],
    [`${COMMAND_NAME} service restart --now`, "実行が進行中でも、起こし直す"],
    [
      `${COMMAND_NAME} service uninstall`,
      "サービスと通知のアプリを外す。ログとデータは残る",
    ],
    [
      `${COMMAND_NAME} service stop`,
      "止める。start するまで、ログインしても止まったまま",
    ],
  ],
  run,
};

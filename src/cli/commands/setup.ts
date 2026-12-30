import {
  type CommandSpec,
  flagOption,
  type ParsedArgs,
  stringOption,
} from "@/cli/command";
import { sayOn } from "@/cli/commands/service";
import type { Context } from "@/cli/context";
import { ReportedFailure } from "@/cli/errors";
import { runSetup } from "@/cli/setup/setup";
import { COMMAND_NAME } from "@/shared/app-name";

async function run(args: ParsedArgs, context: Context): Promise<void> {
  const { needs } = await runSetup(
    { host: context.io.service, say: sayOn(context) },
    {
      flags: {
        database: stringOption(args, "database"),
        dataDir: stringOption(args, "data-dir"),
        port: stringOption(args, "port"),
      },
      check: flagOption(args, "check"),
      // 聞けるのは、入力も出力も端末のときだけである。
      prompt:
        context.io.inIsTty && context.io.outIsTty
          ? { readLine: context.io.readLine }
          : undefined,
      openScreen: context.io.openUrl,
    },
  );
  // 結果は、もう書いた。手の要る項目があれば、終了コードだけを 1 にする。
  if (needs > 0) throw new ReportedFailure();
}

export const setupCommand: CommandSpec = {
  name: "setup",
  group: "ファクトリー",
  summary: "初めての準備をする（ログイン、サービスなど）",
  offline: true,
  positionals: [],
  options: {
    check: {
      type: "boolean",
      description: "何も変えず、準備ができているかだけを確認する",
    },
    database: {
      type: "string",
      value: "パス",
      description: "サービス: DB の絶対パス（--data-dir と一緒に）",
      candidates: "file",
    },
    "data-dir": {
      type: "string",
      value: "パス",
      description: "サービス: フォルダの絶対パス（--database と一緒に）",
      candidates: "file",
    },
    port: {
      type: "string",
      value: "ポート",
      description: "サービス: サーバーが待ち受けるポート（既定は 23500）",
    },
  },
  examples: [
    [
      `${COMMAND_NAME} setup`,
      "PATH、ログイン、サービス、通知、デバイス、Docker を順に確認して設定する",
    ],
    [
      `${COMMAND_NAME} setup --check`,
      "何も変えず、準備ができているかだけを確認する",
    ],
    [
      `${COMMAND_NAME} setup --database /abs/a.db --data-dir /abs/data --port 23999`,
      "場所とポートを決めて入れる。DB とフォルダは一緒に指定する",
    ],
  ],
  run,
};

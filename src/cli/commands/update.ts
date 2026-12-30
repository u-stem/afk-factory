import { isAbsolute } from "node:path";

import {
  type CommandSpec,
  flagOption,
  type ParsedArgs,
  stringOption,
} from "@/cli/command";
import { sayOn } from "@/cli/commands/service";
import type { Context } from "@/cli/context";
import { usageError } from "@/cli/errors";
import { excerpt } from "@/cli/lib/text";
import { updateService } from "@/cli/service/update";
import { startBackgroundUpdate } from "@/cli/service/update-background";
import { COMMAND_NAME } from "@/shared/app-name";

// pid の形。先頭が 0 でない、10桁までの10進数。
const PID = /^[1-9]\d{0,9}$/;

// `--server-pid` を数にする。付いていなければ undefined。
function serverPidOf(args: ParsedArgs): number | undefined {
  const value = stringOption(args, "server-pid");
  if (value === undefined) return undefined;
  if (!PID.test(value)) {
    throw usageError(
      `--server-pid は正の整数で指定してください: ${excerpt(value)}`,
    );
  }
  return Number(value);
}

// `--report` を絶対パスにする。付いていなければ undefined。
// 更新の job は、サービスとは別の環境で動くので、相対パスの基準が変わる。
function reportOf(args: ParsedArgs): string | undefined {
  const value = stringOption(args, "report");
  if (value === undefined) return undefined;
  if (!isAbsolute(value)) {
    throw usageError(
      `--report は絶対パスで指定してください: ${excerpt(value)}`,
      "更新の job は、このシェルとは別の場所から動くので、相対パスの基準が変わります。",
    );
  }
  return value;
}

async function run(args: ParsedArgs, context: Context): Promise<void> {
  const check = flagOption(args, "check");
  const json = flagOption(args, "json");
  const background = flagOption(args, "background");
  const now = flagOption(args, "now");
  const serverPid = serverPidOf(args);
  const report = reportOf(args);
  if (json && !check) {
    throw usageError("--json は、--check と一緒に指定してください。");
  }
  if (serverPid !== undefined && !json && !background) {
    throw usageError(
      "--server-pid は、--json か --background と一緒に指定してください。",
    );
  }
  if (background && (check || now)) {
    throw usageError("--background は、--check や --now とは使えません。");
  }
  if (report !== undefined && check) {
    throw usageError("--report は、--check とは使えません。");
  }
  if (report !== undefined && background) {
    throw usageError(
      "--report は、--background とは使えません。",
      `--background は、いつも既定の場所に記録します。${COMMAND_NAME} service status が、そこを読みます。`,
    );
  }
  // JSON と、裏で始める更新の出力は、端末でも、字下げも印も付けない。
  const deps = {
    host: context.io.service,
    say: sayOn(context, !json && !background),
  };
  if (background) {
    await startBackgroundUpdate(deps, { serverPid });
    return;
  }
  await updateService(deps, { check, now, json, serverPid, report });
}

export const updateCommand: CommandSpec = {
  name: "update",
  group: "ファクトリー",
  summary: "サービスを、最新のリリースに更新する（macOS）",
  offline: true,
  positionals: [],
  options: {
    check: {
      type: "boolean",
      description: "何も変えず、バージョンを比べるだけ",
    },
    now: {
      type: "boolean",
      description: "実行が進行中でも、止めて更新する",
    },
    json: {
      type: "boolean",
      description: "--check の結果を JSON の1行で出力する",
    },
    background: {
      type: "boolean",
      description: "更新を裏の job で始めて、すぐ返る",
    },
    "server-pid": {
      type: "string",
      value: "pid",
      description: "サーバーの pid でなければ何もしない",
    },
    report: {
      type: "string",
      value: "パス",
      description: "更新の経過を書くファイル（絶対パス）。job が使う",
      candidates: "file",
    },
  },
  examples: [
    [
      `${COMMAND_NAME} update --check`,
      "動いているバージョンと最新のリリースを比べる",
    ],
    [
      `${COMMAND_NAME} update --check --json`,
      "同じ結果を JSON の1行で出力する",
    ],
    [`${COMMAND_NAME} update`, "最新のリリースに更新して、起こし直す"],
    [`${COMMAND_NAME} update --now`, "実行が進行中でも、止めて更新する"],
    [`${COMMAND_NAME} update --background`, "更新を裏で始めて、すぐ返る"],
  ],
  run,
};

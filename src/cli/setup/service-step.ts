import { CliError } from "@/cli/errors";
import { shellWord } from "@/cli/lib/shell";
import { stripControl, toOneLine } from "@/cli/lib/text";
import type { InstallFlags } from "@/cli/service/definition";
import {
  installService,
  prepareInstall,
  readDefinition,
  type Say,
  type ServiceDeps,
} from "@/cli/service/service";
import type { Outcome, Reporter } from "@/cli/setup/outcome";
import { launcherPath } from "@/cli/setup/path-link";

/** サービスの確かめと設置のオプション。 */
export type ServiceStepOptions = {
  readonly flags: InstallFlags;
  /** 調べるだけにするか。 */
  readonly check: boolean;
};

// 何も書かない。入れるかどうかを決めるための確かめが、助言を2度書かないようにする。
const ignore = (): void => {};
const SILENT: Say = { line: ignore, raw: ignore, note: ignore };

// 行の頭に空白を足して書く。サービスの操作の出力を、セットアップの出力の中に収める。
function indented(say: Say): Say {
  return {
    ...say,
    line: (text) => say.line(`    ${text}`),
    note: (text) => say.note(`    ${text}`),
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
function runningOutcome(running: boolean | undefined): Outcome {
  if (running === true) {
    return { state: "ok", text: "サービスは、入っていて、動いています。" };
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

/**
 * サービスを確かめる。`check` でなく、まだ入っていなければ、入れる。
 *
 * 入れるのは `afkctl service install` と同じ処理である。
 * 入っていて、今の設定で作る定義と同じなら、何もしない。動いているサーバーを、起こし直さない。
 * 入っていて、定義が違うときは、書き直さず、`afkctl service install` を案内する。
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
  report: Reporter,
): Promise<void> {
  const { host, say } = deps;
  const backend = host.backend;
  if (backend === undefined) {
    report.outcome({
      state: "skipped",
      text: "サービスは、macOS だけが対象です。この環境では、入れません。",
      next: ["サーバーは、リポジトリで bun start を実行して起動してください。"],
    });
    return;
  }
  const install = `${shellWord(launcherPath(host))} service install`;
  try {
    const prepared = await prepareInstall({ host, say: SILENT }, options.flags);
    const previous = await readDefinition(host, backend);
    const state = await backend.inspect();
    if (previous.kind === "ok" && previous.text === prepared.text) {
      report.outcome(
        state.loaded
          ? runningOutcome(state.running)
          : {
              state: "needs",
              text: "サービスの定義はありますが、読み込まれていません。",
              next: ["afkctl service start で起こせます。"],
            },
      );
      return;
    }
    if (previous.kind === "missing" && !state.loaded) {
      if (options.check) {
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
      await installService(
        { host, say: indented(say) },
        // 入れるのは、読み込まれていないときだけである。進行中の実行を止めることは、ない。
        { flags: options.flags, now: false },
      );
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
    report.outcome(differs(previous, host.root, install));
  } catch (error) {
    if (error instanceof CliError) {
      report.outcome(refusal(error));
      return;
    }
    throw error;
  }
}

// 入っているサービスを、黙って書き替えない。違いと、入れ直す手を伝える。
function differs(
  previous: Awaited<ReturnType<typeof readDefinition>>,
  root: string,
  install: string,
): Outcome {
  if (previous.kind === "ok") {
    const moved = previous.installed.workingDirectory !== root;
    return {
      state: "needs",
      text: moved
        ? `サービスは、別のチェックアウトを指しています: ${toOneLine(previous.installed.workingDirectory)}`
        : "入っているサービスの定義が、今のシェルと設定で作る定義と違います。",
      next: [
        "書き替えません。",
        moved
          ? `このチェックアウトに移すときは、実行してください: ${install}`
          : `PATH や Bun の場所が変わったときは、入れ直してください: ${install}`,
      ],
    };
  }
  return {
    state: "needs",
    text:
      previous.kind === "unreadable"
        ? "入っているサービスの定義を読めません。"
        : "launchd には読み込まれていますが、定義のファイルがありません。",
    next: [
      "書き替えません。",
      previous.kind === "unreadable"
        ? `書き直すときは、実行してください: ${install}`
        : "afkctl service uninstall で外してから、もう一度実行してください。",
    ],
  };
}

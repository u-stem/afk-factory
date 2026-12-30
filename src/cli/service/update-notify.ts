import { toOneLine } from "@/cli/lib/text";
import type { ServiceHost } from "@/cli/service/host";
import {
  launchNotifier,
  NOTICE_TITLE,
  readNotifier,
  toolEnv,
} from "@/cli/service/notifier-app";
import type {
  UpdateOutcome,
  UpdateRecorder,
} from "@/cli/service/update-record";
import { COMMAND_NAME } from "@/shared/app-name";

/** macOS の通知を出す道具。名前ではなく、絶対パスで動かす。PATH 上の同名の実行ファイルを、動かさないため。 */
export const OSASCRIPT = "/usr/bin/osascript";

// 通知を待つ上限(ミリ秒)。通知の許可を問う窓などで、更新の終わりを引き延ばさないための短さ。
const NOTIFY_TIMEOUT_MS = 5_000;

// 題と本文は、引数として渡す。文字列をつないで、スクリプトを組み立てない。
const NOTICE_SCRIPT = [
  "on run argv",
  "display notification (item 2 of argv) with title (item 1 of argv)",
  "end run",
] as const;

// 通知する終わりの形の、本文。ほかの形は、サーバーが動いているか、更新した人が見ているので、通知しない。
function noticeOf(outcome: UpdateOutcome): string | undefined {
  switch (outcome) {
    case "left-stopped":
      return `更新に失敗し、ファクトリーが止まっています。ターミナルで ${COMMAND_NAME} service status を実行してください。`;
    case "unconfirmed":
      return `更新の後、ファクトリーが動いているか確認できません。ターミナルで ${COMMAND_NAME} service status を実行してください。`;
    default:
      return undefined;
  }
}

// 通知のアプリで出す。使ってよいアプリがなく、起こせないときは、false を返す。投げない。
// 印を読む途中の失敗も、起こせなかったものとして扱い、`osascript` に戻す。
async function showWithApp(host: ServiceHost, text: string): Promise<boolean> {
  try {
    if ((await readNotifier(host)) === undefined) return false;
    await launchNotifier(host, [NOTICE_TITLE, text], NOTIFY_TIMEOUT_MS);
    return true;
  } catch {
    return false;
  }
}

// 通知を出す。出せなくても、投げない。出せなかったことを、1行だけ伝える。
async function show(
  host: ServiceHost,
  text: string,
  note: (text: string) => void,
): Promise<void> {
  if (await showWithApp(host, text)) return;
  let reason: string | undefined;
  try {
    const result = await host.runTool(
      [
        OSASCRIPT,
        ...NOTICE_SCRIPT.flatMap((line) => ["-e", line]),
        NOTICE_TITLE,
        text,
      ],
      {
        env: toolEnv(host),
        timeoutMs: NOTIFY_TIMEOUT_MS,
      },
    );
    if (result === undefined) {
      reason = "osascript を起動できないか、時間内に終わりませんでした";
    } else if (result.code !== 0) {
      reason = `osascript の終了コードは ${result.code} です`;
    }
  } catch (error) {
    reason = toOneLine(String(error));
  }
  if (reason !== undefined) note(`通知を出せませんでした: ${reason}`);
}

/**
 * 更新が、サービスを止めたまま終わったときと、状態を確かめられないまま終わったときに、macOS の通知を出す記録の口にする。
 *
 * サーバーが止まっていると、画面は何も伝えられない。裏で動く更新の最後の手段として、通知を出す。
 * 通知を出すのは、終わりの形(`left-stopped`、`unconfirmed`)を記録に書いた後である。
 * 終わりの形は、最初の1回だけが有効で、通知もその1回だけである。
 * 通知は、使ってよい通知のアプリ(`afktory setup` が組み立てる)があれば、そのアプリで出す。AFK Factory のアイコンになる。
 * アプリがないとき、使ってよい印がないとき、アプリを起こせないときは、`osascript` で出す。スクリプトエディタのアイコンになる。
 * 通知を出せなくても、更新の終わりの形、記録、終了コードは変わらない。出せなかったことだけを、`note` に伝える。
 * SIGKILL で消された更新は、終わりの形を書けないので、通知も出せない。
 *
 * @param inner 終わりの形を書く、もとの口。
 * @param host 環境。通知のアプリと `osascript` は、`runTool` で動かす。
 * @param note 通知を出せなかったことを伝える先。
 * @returns 終わりの形を書いた後に、通知を出す口。
 */
export function notifyOnStop(
  inner: UpdateRecorder,
  host: ServiceHost,
  note: (text: string) => void,
): UpdateRecorder {
  let finished = false;
  return {
    ...inner,
    finish: async (outcome, message) => {
      if (finished) return;
      finished = true;
      await inner.finish(outcome, message);
      const text = noticeOf(outcome);
      if (text !== undefined) await show(host, text, note);
    },
  };
}

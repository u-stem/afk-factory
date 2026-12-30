import { dirname, join } from "node:path";

import { toOneLine } from "@/cli/lib/text";
import type { ServiceHost } from "@/cli/service/host";
import type { UpdateRecorder } from "@/cli/service/update-record";

// 形の版。形を変えるときに上げる。サーバーの読み方(`last-update-file.ts`)と揃える。
const LAST_UPDATE_FORMAT = 1;

/**
 * 前の更新が終わった時刻の、ファイル。サービスのデータのフォルダに置く。
 * 書くのは `afktory update`、読むのはサーバー(自動の更新の間隔)である。
 *
 * @param dataDir サービスのデータのフォルダ。
 * @returns ファイルの絶対パス。
 */
export function lastUpdatePath(dataDir: string): string {
  return join(dataDir, "last-update.json");
}

/**
 * 更新を動かし、サービスを止める段階に進んだら、その時刻を残す。
 *
 * 書くのは、次の2回である。止める段階に進まずに断られた更新は、書かない。
 * - 止める段階に入ったとき。更新が終わる前に答え始めた新しいサーバーが、古い時刻を読んで、次の更新を予約しないため。
 *   更新が強制終了されても、止めた時刻が残る
 * - 更新が終わったとき。成功でも失敗でも、上書きする
 *
 * 書けなくても、更新は止めない。書けなかったことは、1回だけ `note` で伝える。
 *
 * @param host 環境。時刻と、ファイルの入出力を持つ。
 * @param path 時刻を書くファイルの絶対パス。
 * @param note 書けなかったことを伝える先。
 * @param record 更新の経過を書く口。
 * @param update 更新の本体。渡した口に、経過を書く。
 * @throws 更新の本体が投げたもの。
 */
export async function keepingLastUpdate(
  host: ServiceHost,
  path: string,
  note: (text: string) => void,
  record: UpdateRecorder,
  update: (record: UpdateRecorder) => Promise<void>,
): Promise<void> {
  let stopping = false;
  let told = false;

  async function write(): Promise<void> {
    const at = new Date(host.now()).toISOString();
    const text = `${JSON.stringify({ format: LAST_UPDATE_FORMAT, at })}\n`;
    try {
      await host.files.makeDir(dirname(path), 0o700);
      await host.files.writeText(path, text, 0o600);
    } catch (error) {
      if (told) return;
      told = true;
      note(
        `更新の時刻を書けませんでした: ${toOneLine(path)}（${toOneLine(String(error))}）`,
      );
    }
  }

  try {
    await update({
      ...record,
      enter: async (phase) => {
        await record.enter(phase);
        if (phase !== "stop") return;
        stopping = true;
        await write();
      },
    });
  } finally {
    if (stopping) await write();
  }
}

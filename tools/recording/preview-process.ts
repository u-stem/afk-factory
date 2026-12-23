/**
 * 録画に使う見本(`tools/preview/main.ts`)を、子のプロセスで起こして止める。
 *
 * 隔離とポートの決め方は、見本の道具に任せる。
 */

import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { type PreviewScenes, readPreviewReport } from "./preview-report";

const REPO_ROOT = join(import.meta.dir, "..", "..");

/**
 * 見本が止まるのを待つ時間。過ぎたら SIGKILL で止める。
 *
 * 見本が、自分のサーバーの終わりを待つ時間(`tools/preview/main.ts` の `STOP_TIMEOUT_MS`)より、長くする。
 */
export const STOP_TIMEOUT_MS = 13_000;

/** 起こした見本。 */
export type PreviewProcess = {
  /** 画面を開けるようになるまで待つ。その前に見本が終わると、失敗する。 */
  readonly ready: Promise<PreviewScenes>;
  /** SIGTERM で止め、片づけが終わるのを待つ。 */
  readonly stop: () => Promise<void>;
};

/**
 * 見本を起こす。
 *
 * @returns 起こした見本。起動は待たないので、起動の途中でも止められる。
 */
export async function startPreview(): Promise<PreviewProcess> {
  // 見本の一時フォルダを、この中に作らせて、まとめて消す。同期の途中で止めたサーバーが、`afk-sync-*` を残すことがあるため。
  const temporary = await mkdtemp(join(tmpdir(), "afk-recording-"));
  const child = Bun.spawn([process.execPath, "tools/preview/main.ts"], {
    cwd: REPO_ROOT,
    env: { ...process.env, TMPDIR: temporary },
    stdin: "ignore",
    stdout: "pipe",
    stderr: "inherit",
  });
  const { promise, resolve, reject } = Promise.withResolvers<PreviewScenes>();
  // 待つ前に止めたときの失敗を、処理されない失敗にしない。
  promise.catch(() => {});
  void (async () => {
    const decoder = new TextDecoder();
    let output = "";
    let found = false;
    // 起動した後も、読み続けて捨てる。読まないと、パイプが詰まって見本が止まる。
    for await (const chunk of child.stdout) {
      if (found) continue;
      output += decoder.decode(chunk, { stream: true });
      const scenes = readPreviewReport(output);
      if (scenes === undefined) continue;
      found = true;
      resolve(scenes);
    }
    reject(new Error(`The preview exited before it was ready:\n${output}`));
  })().catch(reject);
  return {
    ready: promise,
    stop: async () => {
      child.kill("SIGTERM");
      const timer = setTimeout(() => child.kill("SIGKILL"), STOP_TIMEOUT_MS);
      await child.exited;
      clearTimeout(timer);
      await rm(temporary, { recursive: true, force: true });
    },
  };
}

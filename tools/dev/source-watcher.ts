/**
 * `src/` の下でファイルが増えたか減ったかを見張る。`bun dev` と `bun preview` が使う。
 *
 * 中身の変更は、Bun の HMR に任せるので、見張らない。
 */

import { watch } from "node:fs";

import { haveFilesChanged } from "./files";

// 保存の一連の書き込みをひとまとめにするための待ち時間。
const DEBOUNCE_MS = 100;

/**
 * フォルダの下にあるファイルの相対パスを集める。
 *
 * @param directory 集めるフォルダの絶対パス。
 * @returns ファイルの相対パス。フォルダは含めない。
 */
export async function scanFiles(directory: string): Promise<Set<string>> {
  const files = new Set<string>();
  for await (const path of new Bun.Glob("**/*").scan({
    cwd: directory,
    onlyFiles: true,
  })) {
    files.add(path);
  }
  return files;
}

/** ファイルの変更の知らせを受ける関数。`node:fs` の `watch` と同じく、変更のたびに `listener` を呼ぶ。 */
type Subscribe = (directory: string, listener: () => void) => SourceWatcher;

const subscribeWithFs: Subscribe = (directory, listener) => {
  const watcher = watch(directory, { recursive: true }, listener);
  return { close: () => watcher.close() };
};

/** 起動した見張り。 */
export type SourceWatcher = {
  /** 見張りをやめる。待っている確かめは、やめない。 */
  readonly close: () => void;
};

/**
 * フォルダの下でファイルが増えたか減ったときに、`onChange` を呼ぶ。
 *
 * 呼ぶのは1度に1つだけである。呼んでいる間に変更が来たら、終わってからもう一度だけ調べる。
 * `onChange` が投げたら、`onError` に渡す。見張りは続ける。
 *
 * @param options `directory` は見張るフォルダの絶対パス。`onChange` は、増減を見つけたときに呼ぶ。`onError` は、`onChange` の失敗を受ける。
 *   `subscribe` は、変更の知らせの受け方。省くと `node:fs` の `watch` を使う。テストが、知らせを自分で起こすために差し替える。
 * @returns 見張り。
 */
export async function watchSourceFiles(options: {
  readonly directory: string;
  readonly onChange: () => Promise<void>;
  readonly onError: (error: unknown) => void;
  readonly subscribe?: Subscribe;
}): Promise<SourceWatcher> {
  const { directory, onChange, onError, subscribe = subscribeWithFs } = options;
  let knownFiles = await scanFiles(directory);
  let checking = false;
  let recheck = false;

  const check = async (): Promise<void> => {
    if (checking) {
      recheck = true;
      return;
    }
    checking = true;
    try {
      do {
        recheck = false;
        const next = await scanFiles(directory);
        if (!haveFilesChanged(knownFiles, next)) continue;
        knownFiles = next;
        await onChange();
      } while (recheck);
    } catch (error) {
      onError(error);
    } finally {
      checking = false;
    }
  };

  let timer: ReturnType<typeof setTimeout> | undefined;
  const subscription = subscribe(directory, () => {
    clearTimeout(timer);
    timer = setTimeout(() => void check(), DEBOUNCE_MS);
  });
  return {
    close: () => {
      clearTimeout(timer);
      subscription.close();
    },
  };
}

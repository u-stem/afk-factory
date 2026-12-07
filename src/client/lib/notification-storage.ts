import { z } from "zod";

/** 通知の入切を、このブラウザに保存するキー。値は `on` か `off`。 */
export const NOTIFICATIONS_STORAGE_KEY = "notifications";

/** 知らせ済みの `key` を、このブラウザに保存するキー。値は `key` の JSON の配列。 */
export const HANDLED_STORAGE_KEY = "notifications-handled";

// 保存が読めなければ(プライベートモードなど)、なかったものとして扱う。
function readItem(key: string): string | null {
  try {
    return localStorage.getItem(key);
  } catch {
    return null;
  }
}

// 保存できなくても(容量の上限など)、今の画面は動くので、何もしない。
function writeItem(key: string, value: string): void {
  try {
    localStorage.setItem(key, value);
  } catch {
    // 保存できなかった分は、次に開いたときに戻る。
  }
}

function readPreference(): boolean {
  return readItem(NOTIFICATIONS_STORAGE_KEY) === "on";
}

/**
 * 通知の入切の状態を作る。設定の画面のスイッチとコマンドパレットが、同じ値を見るために使う。
 *
 * 入切は、このブラウザだけのもの。ブラウザごとに、通知の許可が別にあるため。
 * 既定は切。保存が読めなければ切。
 *
 * @returns 状態を読む関数と変える関数。どれも `this` を使わないので、取り出して渡してよい。
 *   `subscribe` は変化を知らせる相手を足し、外す関数を返す。
 *   `getSnapshot` は今の入切。
 *   `set` は入切を保存し、変わっていれば `subscribe` した相手に知らせる。
 *   `reload` は、保存した値を読み直す。ほかのタブが変えたときに使う。
 */
export function createNotificationsStore() {
  let on = readPreference();
  const listeners = new Set<() => void>();

  function update(next: boolean) {
    if (next === on) return;
    on = next;
    for (const listener of listeners) listener();
  }

  return {
    subscribe: (listener: () => void) => {
      listeners.add(listener);
      return () => {
        listeners.delete(listener);
      };
    },
    getSnapshot: () => on,
    set: (next: boolean) => {
      writeItem(NOTIFICATIONS_STORAGE_KEY, next ? "on" : "off");
      update(next);
    },
    reload: () => {
      update(readPreference());
    },
  };
}

const handledSchema = z.array(z.string());

/**
 * 保存した、知らせ済みの `key` を解釈する。
 *
 * @param raw 保存した文字列。なければ null。
 * @returns `key` の並び。なければ、壊れていれば、空。
 */
export function parseHandledKeys(raw: string | null): string[] {
  if (raw === null) return [];
  try {
    return handledSchema.parse(JSON.parse(raw));
  } catch {
    return [];
  }
}

/**
 * 知らせ済みの `key` を、保存から読む。
 *
 * @returns `key` の並び。保存が読めなければ空。
 */
export function readHandledKeys(): string[] {
  return parseHandledKeys(readItem(HANDLED_STORAGE_KEY));
}

/**
 * 知らせ済みの `key` を保存する。ほかのタブも同じ印を読む。
 *
 * @param keys 知らせ済みの `key`。
 */
export function saveHandledKeys(keys: readonly string[]): void {
  writeItem(HANDLED_STORAGE_KEY, JSON.stringify(keys));
}

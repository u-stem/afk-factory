/**
 * このブラウザが持つアクセスキー。サーバーの API に、要求ごとに添える。
 *
 * 置き場は `localStorage` で、cookie ではない。
 * cookie は、ポートを分けないので、同じ `127.0.0.1` のほかのポートの待ち受け(コンテナが公開したポートなど)にも送られ、鍵が渡る。
 * `localStorage` は、ポートまで含むオリジンごとに分かれ、要求に自動で付かない。
 *
 * 例外は、登録したデバイスだけである。ホーム画面に足すアプリへ引き継ぐ間だけ、送る先を1つに絞った cookie も持つ(`phone-handover.ts`)。
 */

/** 鍵を残す `localStorage` のキー。 */
export const ACCESS_KEY_STORAGE_KEY = "access-key";

type KeyStorage = Pick<Storage, "getItem" | "setItem" | "removeItem">;

/**
 * アクセスキーの置き場を作る。
 *
 * 保存が使えないブラウザでも投げない。鍵がないものとして扱う。
 *
 * @param storage 保存の口を返す関数。触れるだけで投げるブラウザがあるので、使うときに呼ぶ。
 */
export function createAccessKeyStore(storage: () => KeyStorage) {
  const read = (): string | null => {
    try {
      return storage().getItem(ACCESS_KEY_STORAGE_KEY);
    } catch {
      return null;
    }
  };
  return {
    /** 持っている鍵。なければ null。 */
    read,
    /** 鍵を残す。 */
    save: (key: string): void => {
      try {
        storage().setItem(ACCESS_KEY_STORAGE_KEY, key);
      } catch {
        // 残せなければ、次の要求が断られて、サインインの画面になる。
      }
    },
    /** 持っている鍵が `key` のときだけ捨てる。ほかのタブが残した新しい鍵は、捨てない。 */
    forget: (key: string): void => {
      if (read() !== key) return;
      try {
        storage().removeItem(ACCESS_KEY_STORAGE_KEY);
      } catch {
        // 捨てられなくても、サインインし直せば、上書きされる。
      }
    },
  };
}

/** このブラウザの `localStorage` の、アクセスキーの置き場。 */
export const accessKeyStore = createAccessKeyStore(() => localStorage);

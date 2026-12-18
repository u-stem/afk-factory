/** npm のレジストリの URL を、手元のものに差し替える環境変数。`bun preview` と e2e が、偽のレジストリに向けるために使う。 */
export const REGISTRY_URL_VARIABLE = "AFK_FACTORY_NPM_REGISTRY_URL";

/** `AFK_FACTORY_NPM_REGISTRY_URL` が、手元のレジストリの URL ではないときに投げる。 */
export class InvalidRegistryUrlError extends Error {
  constructor(value: string) {
    super(
      `Invalid ${REGISTRY_URL_VARIABLE} "${value}": expected http://127.0.0.1:<port>, http://localhost:<port> or http://[::1]:<port>.`,
    );
    this.name = "InvalidRegistryUrlError";
  }
}

// 手元のアドレスと、1 から 65535 のポートだけ。パスと認証の情報は持てない。
const LOOPBACK_URL =
  /^http:\/\/(?:127\.0\.0\.1|localhost|\[::1\]):([1-9]\d{0,4})\/?$/;

const MAX_PORT = 65535;

/**
 * 足した依存の確かめが問い合わせる、npm のレジストリの URL を環境変数から読む。
 *
 * 本物のファクトリーは、この変数を使わず、公開のレジストリに問い合わせる。
 * 差し替えられるのは、手元のアドレスだけである。ほかの宛先に、パッケージの名前を送る道にしないため。
 *
 * @param env 環境変数。空文字は、ないものとみなす。
 * @returns 差し替え先の URL。ないか空文字なら undefined。
 * @throws {InvalidRegistryUrlError} 手元のアドレスと、ポートの形ではないとき。
 */
export function resolveRegistryUrl(
  env: Readonly<Record<string, string | undefined>>,
): string | undefined {
  const value = env[REGISTRY_URL_VARIABLE];
  if (value === undefined || value === "") return undefined;
  const port = LOOPBACK_URL.exec(value)?.[1];
  if (port === undefined || Number(port) > MAX_PORT) {
    throw new InvalidRegistryUrlError(value);
  }
  return value;
}

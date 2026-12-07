// ループバックの名前。`AFK_FACTORY_URL` に書けるものと同じ(`client.ts` の `LOOPBACK_HOSTS`)。
const LOOPBACK_NO_PROXY = "127.0.0.1,localhost";

/**
 * ループバックへの通信を、プロキシに通さない環境変数を決める。
 *
 * `HTTP_PROXY` や `ALL_PROXY` があると、Bun の `fetch` は、ループバックの宛先も、プロキシに送る。
 * 作業項目のタイトルや説明が、プロキシに渡らないよう、ループバックを `NO_PROXY` に足す。
 * `fetch` の `proxy` の指定では、環境変数のプロキシを外せない。環境変数で外す。
 *
 * @param env 今の環境変数。
 * @returns `NO_PROXY` と `no_proxy` に設定する値。もとの値があれば、後ろにループバックを足す。
 */
export function loopbackNoProxy(
  env: Readonly<Record<string, string | undefined>>,
): Readonly<Record<"NO_PROXY" | "no_proxy", string>> {
  const bypass = (existing: string | undefined) =>
    existing === undefined || existing === ""
      ? LOOPBACK_NO_PROXY
      : `${existing},${LOOPBACK_NO_PROXY}`;
  return {
    NO_PROXY: bypass(env["NO_PROXY"]),
    no_proxy: bypass(env["no_proxy"]),
  };
}

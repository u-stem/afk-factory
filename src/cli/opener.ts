import { parseBaseUrl } from "@/cli/client";

/** ブラウザを開いた結果。 */
export type OpenResult =
  | { readonly kind: "ok" }
  | { readonly kind: "unsupported"; readonly platform: string }
  | { readonly kind: "missing"; readonly command: string }
  | { readonly kind: "failed"; readonly command: string };

// OS ごとの、URL を既定のブラウザで開くコマンド。
// macOS は、絶対パスで呼ぶ。PATH の先に、同じ名前の別のコマンドを置かれても、それを動かさないため。
// Linux の `xdg-open` は、置き場が配布によって違うので、PATH から探す。
const OPENERS: Readonly<Record<string, string>> = {
  darwin: "/usr/bin/open",
  linux: "xdg-open",
};

/**
 * 開く OS の名前から、URL を開くコマンドを決める。
 *
 * @param platform OS の名前(`process.platform`)。
 * @returns コマンド。開けない OS なら undefined。
 */
export function openerFor(platform: string): string | undefined {
  return OPENERS[platform];
}

/**
 * 開くコマンドが、失敗するなら返すまでに待つ時間(ミリ秒)。
 * `xdg-open` は、ブラウザが立ち上がる間、動き続けることがある。この間に終わらなければ、立ち上がっているとして、成功にする。
 */
export const OPEN_GRACE_MS = 1_500;

/**
 * URL を、既定のブラウザで開く。
 *
 * 開くのは、ループバックの `http` の URL だけである。呼び出し側の誤りで、別の宛先を開かないための、最後の歯止めにする。
 * URL は、シェルを通さず、1つの引数として渡す。
 *
 * コマンドは、親から切り離して動かす。ブラウザが立ち上がる間に動き続けても、終わりを待たず、強制終了もしない。
 * 待つのは、`OPEN_GRACE_MS` までである。その間に 0 以外で終われば、失敗にする。終わらないか、0 で終われば、成功にする。
 *
 * @param url 開く URL。
 * @param options OS の名前(`process.platform`)と、コマンドを探す環境変数。`commands` は OS ごとのコマンドの差し替えで、テストが使う。`graceMs` は、失敗を待つ時間。
 * @returns 開いた結果。
 * @throws {CliError} ループバックの `http` の URL でないとき(使い方の誤り)。
 */
export async function openUrl(
  url: string,
  options: {
    readonly platform: string;
    readonly env: Readonly<Record<string, string | undefined>>;
    readonly commands?: Readonly<Record<string, string>>;
    readonly graceMs?: number;
  },
): Promise<OpenResult> {
  parseBaseUrl(url);
  const command =
    options.commands?.[options.platform] ?? openerFor(options.platform);
  if (command === undefined) {
    return { kind: "unsupported", platform: options.platform };
  }
  try {
    const child = Bun.spawn([command, url], {
      env: options.env,
      stdin: "ignore",
      stdout: "ignore",
      stderr: "ignore",
      detached: true,
    });
    // 終わりを待たない。ブラウザを立ち上げて動き続けるコマンドが、こちらの終わりを引き止めないようにする。
    child.unref();
    const code = await exitWithin(
      child.exited,
      options.graceMs ?? OPEN_GRACE_MS,
    );
    return code === undefined || code === 0
      ? { kind: "ok" }
      : { kind: "failed", command };
  } catch {
    // コマンドがない(PATH にない)ときは、起動の時点で投げられる。
    return { kind: "missing", command };
  }
}

// 終了コードを、決めた時間まで待つ。間に合わなければ undefined。待ち終えたら、時計を止める(止めないと、CLI の終わりを引き止める)。
async function exitWithin(
  exited: Promise<number>,
  ms: number,
): Promise<number | undefined> {
  const timeout = Promise.withResolvers<undefined>();
  const timer = setTimeout(() => timeout.resolve(undefined), ms);
  try {
    return await Promise.race([exited, timeout.promise]);
  } finally {
    clearTimeout(timer);
  }
}

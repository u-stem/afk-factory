/**
 * 要求そのものの失敗。通信が届かなかったことと、200 と 404 以外の応答(500 など)である。
 *
 * 読み直しの失敗のうち、これだけが、最後に読めた内容を出し続ける理由になる(`createReloadSafeLoader`)。
 * 本文の読み取りの失敗や、コードの例外は、含めない。サーバーの更新で形が合わなくなったことを、前の内容で隠さないため。
 */
export class RequestFailure extends Error {
  override name = "RequestFailure";
}

/**
 * 要求を送る。通信が届かなかったときは、`RequestFailure` に替えて投げる。
 *
 * ブラウザは、通信が届かないとき `TypeError` を投げる。コードの誤りも `TypeError` になるので、型では見分けず、要求の呼び出しだけを包む。
 *
 * @param send 要求を送る関数。
 * @returns 応答。
 * @throws `RequestFailure`。通信が届かなかったとき。
 */
export async function sendRequest<T>(send: () => Promise<T>): Promise<T> {
  try {
    return await send();
  } catch (cause) {
    throw new RequestFailure("The request did not reach the server", { cause });
  }
}

/**
 * 投げられたものが、要求そのものの失敗かを決める。
 *
 * @param error 投げられたもの。
 */
export function isRequestFailure(error: unknown): boolean {
  return error instanceof RequestFailure;
}

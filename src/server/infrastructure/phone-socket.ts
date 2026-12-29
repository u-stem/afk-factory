/**
 * デバイスの入口のソケット。
 *
 * ポートではなく、持ち主だけが入れるフォルダの中のファイルで待ち受ける。
 * ポートだと、この Mac のコンテナなどからも届き、サーバーが止まっている間に、ほかのものが同じポートを取れるためである。
 * つなげるのは、同じアカウントのプログラムと、管理者の権限で動く Tailscale だけになる。
 */

import { chmodSync, lstatSync, mkdirSync, rmSync } from "node:fs";
import { connect } from "node:net";
import { dirname, join } from "node:path";

// macOS でつなげるソケットのパスの長さの上限(バイト)。`sockaddr_un` の104バイトから、終わりの印の分を引いたものである。
const PATH_LIMIT_BYTES = 103;

/**
 * ソケットの場所。
 *
 * @param dataHome `resolveDataHome` が決めた置き場の絶対パス。アクセスキーと同じ置き場である。
 * @param port サーバーが待ち受けるポート。サーバーごとに分けるために使う。
 */
export function phoneSocketPath(dataHome: string, port: number): string {
  return join(dataHome, "phone", `${port}.sock`);
}

// 誰かが待ち受けているか。強制終了されたサーバーのソケットは、ファイルだけが残り、つなぐと断られる。
function isAnswered(path: string): Promise<boolean> {
  return new Promise((resolve) => {
    const socket = connect(path);
    socket.once("connect", () => {
      socket.destroy();
      resolve(true);
    });
    socket.once("error", () => resolve(false));
  });
}

/**
 * 待ち受ける前に、フォルダを持ち主だけのものにし、前のサーバーが残したソケットを消す。
 *
 * @param path `phoneSocketPath` が決めた場所。
 * @throws {Error} 場所が長すぎて、ほかのプログラムがつなげないとき、フォルダがフォルダでないとき、場所にソケットでないものがあるとき、ほかのサーバーが待ち受けているとき。
 */
export async function preparePhoneSocket(path: string): Promise<void> {
  // Bun は長いパスでも待ち受けるので、ここで断らないと、デバイスがつなぐときまで分からない。
  if (Buffer.byteLength(path) > PATH_LIMIT_BYTES) {
    throw new Error(`The phone socket path is too long: ${path}.`);
  }
  const folder = dirname(path);
  mkdirSync(folder, { recursive: true, mode: 0o700 });
  // リンクの先のフォルダの権限を、書き換えない。
  if (!lstatSync(folder).isDirectory()) {
    throw new Error(`The phone folder is not a folder: ${folder}.`);
  }
  chmodSync(folder, 0o700);
  const found = lstatSync(path, { throwIfNoEntry: false });
  if (found === undefined) return;
  if (!found.isSocket()) {
    throw new Error(`The phone socket path is not a socket: ${path}.`);
  }
  if (await isAnswered(path)) {
    throw new Error(`Another server listens on the phone socket: ${path}.`);
  }
  rmSync(path, { force: true });
}

/**
 * 待ち受けを始めたソケットを、持ち主だけが使えるようにする。
 *
 * 作られた直後は、ほかの利用者も読める権限である。フォルダで守っているが、権限も狭める。
 *
 * @param path 待ち受けを始めたソケット。
 */
export function sealPhoneSocket(path: string): void {
  chmodSync(path, 0o600);
}

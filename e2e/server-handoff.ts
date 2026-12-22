/**
 * 隔離したサーバーの URL と、見本のパスを、`globalSetup` からテストへ渡す。
 *
 * `globalSetup` は、テストのファイルを読む前に動き、環境変数はワーカーへ引き継がれる。
 * サーバーは `globalSetup` が1つ起こして、すべてのプロジェクトとワーカーが共有する。
 * パスの一覧は、見本から導くので、テストの題を作るために、ファイルを読む時点で要る。
 */

import { z } from "zod";

import type { IsolatedServer } from "./isolated-server";

const URL_VARIABLE = "AFK_E2E_SERVER_URL";
const PATHS_VARIABLE = "AFK_E2E_SHOWCASE_PATHS";
const KEY_VARIABLE = "AFK_E2E_ACCESS_KEY";

const pathsSchema = z.array(
  z.object({ template: z.string(), path: z.string() }),
);

/** テストが見る、サーバーと見本の情報。 */
export type ServerHandoff = {
  readonly url: string;
  readonly accessKey: string;
  readonly paths: z.infer<typeof pathsSchema>;
};

/**
 * 起こしたサーバーの情報を、環境変数に書く。
 *
 * @param server 起こした隔離サーバー。
 */
export function publishServer(
  server: Pick<IsolatedServer, "url" | "accessKey" | "paths">,
): void {
  process.env[URL_VARIABLE] = server.url;
  process.env[KEY_VARIABLE] = server.accessKey;
  process.env[PATHS_VARIABLE] = JSON.stringify(server.paths);
}

/**
 * `globalSetup` が書いた、サーバーの情報を読む。
 *
 * @returns サーバーの URL とアクセスキーと、見本で開ける画面のパス。
 * @throws `globalSetup` を通らずに読んだとき。
 */
export function readServer(): ServerHandoff {
  const url = process.env[URL_VARIABLE];
  const paths = process.env[PATHS_VARIABLE];
  const accessKey = process.env[KEY_VARIABLE];
  if (url === undefined || paths === undefined || accessKey === undefined) {
    throw new Error(
      "The isolated server is not running: run the tests with `bun run e2e` so that globalSetup starts it",
    );
  }
  return { url, accessKey, paths: pathsSchema.parse(JSON.parse(paths)) };
}

/**
 * 見本のパスの置き場(例: `/items/:review`)から、開くパスを引く。
 *
 * @param template 見本のパスの置き場。`tools/showcase/paths.ts` が作る。
 * @returns ID を入れたパス。
 * @throws 見本にその置き場がないとき。見本を変えたときに、テストが何を探していたかが分かるようにする。
 */
export function showcasePath(template: string): string {
  const found = readServer().paths.find((entry) => entry.template === template);
  if (found === undefined) {
    throw new Error(`The showcase has no path for ${template}`);
  }
  return found.path;
}

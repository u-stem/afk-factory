/**
 * `bun preview` が起動したときに出す文を読む。文を作る側は `tools/preview/preview-args.ts` にある。
 */

import { isRealFactoryPort } from "@tools/dev/port";

/** 起動した見本。 */
export type PreviewScenes = {
  /** 基準の URL。末尾に `/` を付けない。 */
  readonly url: string;
  /** 置き場のパス(`/items/:review/runs`)から、見本の ID に差し替えたパスへの対応。 */
  readonly paths: ReadonlyMap<string, string>;
};

const URL_LINE = /^Serving the seeded factory at (http:\/\/127\.0\.0\.1:\d+)$/m;
const PATH_LINE = /^ {2}(\/\S*) +(\/\S*)$/gm;
const READY_LINE = /^Ready in .*\n/m;

/**
 * 見本が出した文から、URL と、開ける画面のパスを読む。
 *
 * @param output 見本が、これまでに標準出力へ出した文。
 * @returns 起動した見本。まだ出し終えていなければ undefined。
 * @throws 起動を伝える文に URL がないときと、URL が本物のファクトリーのポートを指すとき。
 */
export function readPreviewReport(output: string): PreviewScenes | undefined {
  if (!READY_LINE.test(output)) return undefined;
  const url = URL_LINE.exec(output)?.[1];
  if (url === undefined) {
    throw new Error(`The preview did not print its URL:\n${output}`);
  }
  // 見本の側も断る。ここでも、開く前に確かめる。
  if (isRealFactoryPort(Number(new URL(url).port))) {
    throw new Error(`${url} is a port of the real factory`);
  }
  const paths = new Map<string, string>();
  for (const [, template = "", path = ""] of output.matchAll(PATH_LINE)) {
    paths.set(template, path);
  }
  return { url, paths };
}

/**
 * 台本が決めたパスを、見本で開ける URL にする。
 *
 * @param scenes 起動した見本。
 * @param path 置き場のパスか、そのまま開くパス。`/` で始まる。置き場のパスにも、`?` か `#` から後ろを付けられる。
 * @returns 開く URL。
 * @throws `:` で始まる鍵を含むのに、見本の置き場のパスにないとき。
 */
export function sceneUrl(scenes: PreviewScenes, path: string): string {
  // 一覧には、問い合わせの付いた行もある。全体で探してから、問い合わせの前だけで探す。
  const whole = scenes.paths.get(path);
  if (whole !== undefined) return `${scenes.url}${whole}`;
  const end = path.search(/[?#]/);
  const template = end === -1 ? path : path.slice(0, end);
  const resolved = scenes.paths.get(template);
  if (resolved === undefined && template.includes("/:")) {
    throw new Error(`The preview has no scene ${template}`);
  }
  return `${scenes.url}${resolved ?? template}${path.slice(template.length)}`;
}

/**
 * 見本の外への要求かを答える。録画のブラウザは、見本のほかを開かない。
 *
 * @param target 要求の URL。
 * @param base 見本の基準の URL。
 */
export function isOutsidePreview(target: URL, base: string): boolean {
  // HMR の `ws:` も、見本のサーバーへの要求である。`data:` と `about:` は、ネットワークに出ない。
  return (
    /^(https?|wss?):$/.test(target.protocol) &&
    target.host !== new URL(base).host
  );
}

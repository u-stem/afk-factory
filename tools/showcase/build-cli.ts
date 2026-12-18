/**
 * 見本を作って、開ける画面のパスを JSON で出す。`bun tools/showcase/build-cli.ts <フォルダ>` で動かす。
 *
 * `bun preview` は、見本を作るときに、この道具を子のプロセスで動かす。
 * 動かし続ける親のプロセスは、`--hot` ではないので、DB の作りが変わった後に作り直すと、古い保存先のコードで書いてしまう。
 * 子のプロセスなら、いつも今のコードで作る。
 */

import { buildShowcase } from "./showcase";

const root = Bun.argv[2];
if (root === undefined) throw new Error("Usage: build-cli.ts <folder>");

const showcase = await buildShowcase(root, new Date());
console.log(JSON.stringify({ paths: showcase.paths }));

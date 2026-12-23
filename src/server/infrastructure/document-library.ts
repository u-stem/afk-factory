import { readdir } from "node:fs/promises";
import { join } from "node:path";

import type {
  DocumentLibrary,
  GuidePage,
} from "@/server/application/ports/document-library";
import { splitDocSections } from "@/server/domain/doc-sections";

const GUIDE_FOLDER = "guide";

// 節を引ける文書のフォルダ。開発の文書(`docs/development/`)と、作業用の文書(`docs/superpowers/`)は入れない。
const SECTION_FOLDERS = ["factory", "reference"] as const;

type Document = { readonly name: string; readonly markdown: string };

// フォルダの直下の、実際の Markdown のファイルを読む。リンクは辿らない。フォルダの外を読まないため。
async function readFolder(folder: string): Promise<readonly Document[]> {
  const entries = await readdir(folder, { withFileTypes: true });
  const names = entries
    .filter((entry) => entry.isFile() && entry.name.endsWith(".md"))
    .map((entry) => entry.name)
    .toSorted();
  return Promise.all(
    names.map(async (name) => ({
      name,
      markdown: await Bun.file(join(folder, name)).text(),
    })),
  );
}

// 最初に呼ばれたときに読み、答えを覚える。読めなかったときは覚えず、次に読み直す。
function once<T>(read: () => Promise<T>): () => Promise<T> {
  let known: Promise<T> | undefined;
  return () => {
    known ??= read().catch((error: unknown) => {
      known = undefined;
      throw error;
    });
    return known;
  };
}

/**
 * サーバーを動かしているチェックアウトの文書を読む `DocumentLibrary` を作る。
 *
 * 最初に使うときに読み、サーバーが動いている間は覚える。更新はサーバーを起こし直すので、版と文書は揃う。
 *
 * @param docsDir 文書のフォルダ(`docs/`)の絶対パス。
 */
export function createDocumentLibrary(docsDir: string): DocumentLibrary {
  return {
    guide: once(async (): Promise<readonly GuidePage[]> => {
      const pages = await readFolder(join(docsDir, GUIDE_FOLDER));
      return pages.map(({ name, markdown }) => ({
        name: name.slice(0, -".md".length),
        markdown,
      }));
    }),
    sections: once(async () => {
      const folders = await Promise.all(
        SECTION_FOLDERS.map(async (folder) =>
          (await readFolder(join(docsDir, folder))).flatMap(
            ({ name, markdown }) =>
              splitDocSections(`${folder}/${name}`, markdown),
          ),
        ),
      );
      return folders.flat();
    }),
  };
}

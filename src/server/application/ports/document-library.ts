import type { DocSection } from "@/server/domain/doc-sections";

/** アプリの「ドキュメント」に出すページ1つ。 */
export type GuidePage = {
  /** ページの名前。`docs/guide/` のファイルの名前から `.md` を除いたもので、画面の URL の名前と同じである。 */
  readonly name: string;
  readonly markdown: string;
};

/**
 * 動いている版の文書を読む。
 *
 * 読めるのは、使い方のページ(`docs/guide/`)と、細かい決まり(`docs/reference/` と `docs/factory/`)だけである。
 * 開発の文書と、ほかのファイルは、読む口を持たない。
 */
export interface DocumentLibrary {
  /** 使い方のページをすべて、名前の順に返す。 */
  guide(): Promise<readonly GuidePage[]>;
  /** 細かい決まりの節をすべて、文書の名前の順に返す。 */
  sections(): Promise<readonly DocSection[]>;
}

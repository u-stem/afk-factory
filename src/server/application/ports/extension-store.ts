import type { GitWorkspace } from "@/server/application/ports/git-workspace";
import type { ExpectedInit, MergedExtensions } from "@/server/domain/extension";

/**
 * 実行のために書いた拡張。
 */
export type WrittenExtensions = {
  /** 拡張を書いたフォルダの絶対パス。 */
  readonly dir: string;
  /** 書いた内容から作った、起動時の `system/init` に現れるはずの値。 */
  readonly expected: ExpectedInit;
  /** 渡した拡張の記録。書けずに捨てた skill とサブエージェントは、部品から除き、理由を `skipped` として足してある。 */
  readonly record: MergedExtensions["record"];
  /**
   * 書いた後に、フォルダの中で変わったものを探す。
   *
   * 中身、実行ビット、種類(ファイル、フォルダ、シンボリックリンクなど)、足したものと消したものを、変わったものとみなす。
   * エージェントはフォルダに書けるので、起動の間に設定(deny の規則など)を書き換えていないかを確かめるために使う。
   *
   * @returns 変わったものの、フォルダからのパス。いくつかあれば、名前の順で最初のもの。なければ undefined。
   */
  findChange(): Promise<string | undefined>;
};

/**
 * 読むだけの実行のために書いた拡張。
 *
 * 渡した拡張の記録は持たない。読むだけの実行は、ファクトリーの段だけを渡すため。
 * 変わったものも探さない。道具が `Read` だけで、エージェントはフォルダに書けないため。
 */
export type ReadOnlyExtensions = Omit<
  WrittenExtensions,
  "record" | "findChange"
>;

/** 段3の skill とサブエージェントの中身を読む、リポジトリと着手の SHA。 */
export type ExtensionSources = {
  readonly git: GitWorkspace;
  /** GitHub の `owner/name`。 */
  readonly fullName: string;
  readonly sha: string;
};

/**
 * 重ねた拡張を、エージェントに渡すファイルとして書く。
 */
export interface ExtensionStore {
  /**
   * 実行の場所の `ext/` に、拡張のファイルを書く。
   *
   * 書く前に `ext/` を空にする。前の書き込みの skill とサブエージェントが、起動時の `system/init` に紛れないようにするため。
   * 書いた設定は読み戻して検証する。エージェントは、検証を通らない設定を黙って無視するため。
   * 中身を書けない skill とサブエージェントは捨てる。`system/init` に現れず、理由の分からない食い違いになるため。
   *
   * @param runDir 実行の場所の絶対パス。
   * @param merged 重ねた拡張。
   * @param sources 段3の skill とサブエージェントの中身を読む元。
   * @returns 書いたフォルダと、起動時に現れるはずの値と、渡した拡張の記録。
   */
  write(
    runDir: string,
    merged: MergedExtensions,
    sources: ExtensionSources,
  ): Promise<WrittenExtensions>;

  /**
   * 読むだけの実行のために、実行の場所の `ext/` に、指示、設定、空の MCP の設定を書く。
   *
   * plugin のフォルダは作らない。道具は `Read` だけを期待する。
   * 書く前に `ext/` を空にし、書いた設定は読み戻して検証する。`write` と同じ理由による。
   *
   * @param runDir 実行の場所の絶対パス。
   * @param merged 重ねた拡張。ファクトリーの段だけを重ねたもの。skill、サブエージェント、MCP サーバー、allow の規則があれば、呼ぶ側の誤りとして例外を投げる。
   * @returns 書いたフォルダと、起動時に現れるはずの値。
   */
  writeReadOnly(
    runDir: string,
    merged: MergedExtensions,
  ): Promise<ReadOnlyExtensions>;
}

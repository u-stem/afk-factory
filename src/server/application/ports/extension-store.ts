import type { GitWorkspace } from "@/server/application/ports/git-workspace";
import type {
  ExpectedInit,
  ExtensionStage,
  MergedExtensions,
} from "@/server/domain/extension";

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

/** 拡張のリポジトリと、読む時点のコミット。 */
export type ExtensionSource = {
  /** GitHub の `owner/name`。 */
  readonly fullName: string;
  readonly sha: string;
};

/**
 * skill とサブエージェントの中身を読む元。段ごとに、別のリポジトリのコミットを指す。
 *
 * 本体は同梱したファイルなので、元を持たない。
 */
export type ExtensionSources = {
  readonly git: GitWorkspace;
  /** プロダクトの拡張リポジトリの、着手のときに決めたコミット。結んでいないプロダクトと、プロダクトのないタスクは null。 */
  readonly product: ExtensionSource | null;
  /** 作業するリポジトリの、着手のコミット。 */
  readonly repository: ExtensionSource;
};

/**
 * プロダクトの拡張の部品を、書けなかったことを知らせる例外。
 *
 * プロダクトの拡張は、読めない部品を捨てずに、実行を止める。リポジトリの拡張と違い、人が1人で書く場所なので、黙って抜けると、決まりが消えるため。
 */
export class ExtensionWriteError extends Error {
  /** 書けなかった部品の段。 */
  readonly stage: ExtensionStage;

  constructor(stage: ExtensionStage, detail: string) {
    super(detail);
    this.stage = stage;
  }
}

/**
 * 重ねた拡張を、エージェントに渡すファイルとして書く。
 */
export interface ExtensionStore {
  /**
   * 実行の場所の `ext/` に、拡張のファイルを書く。
   *
   * 書く前に `ext/` を空にする。前の書き込みの skill とサブエージェントが、起動時の `system/init` に紛れないようにするため。
   * 本体が同梱したシェルのファイル(`shell-env.sh`)も写す。エージェントの Bash の道具が、コマンドの前に読み込む。
   * 本体が同梱した、読む道具だけを通すフックのスクリプト(`read-guard.ts`)も写す。
   * 重ねた手法のファイル(`merged.methods`)も、`methods/` に書く。頼みの文が、当てはまるときに読ませる。
   * 書いた設定は読み戻して検証する。エージェントは、検証を通らない設定を黙って無視するため。
   * リポジトリの拡張の、中身を書けない skill とサブエージェントは捨てる。`system/init` に現れず、理由の分からない食い違いになるため。
   * プロダクトの拡張の、中身を書けない skill とサブエージェントは、捨てずに `ExtensionWriteError` を投げる。
   * プロダクトの拡張のフック(`merged.hooks`)は、`hooks/` を plugin の `hooks/` にそのまま書き出す。
   * 書き出したフォルダが、着手のコミットの木と違う(`.gitattributes` が、ファイルを落とすか、中身を変えた)ときと、
   * `hooks/hooks.json` を取り出せないときも、捨てずに `ExtensionWriteError` を投げる。
   * 書き出した skill のフォルダも、木と比べる。プロダクトの拡張のものは、違えば同じく投げる。リポジトリの拡張のものは、違えば捨てて、理由を `skipped` に足す。
   * 設定は4つ書く。`settings.json` と、それに `disableAllHooks` を足した `settings.no-hooks.json`(道具を渡さない起動が使う)と、それに道具の呼び出しを断るフックを足した `settings.deny-tools.json`(道具を使わせない起動が使う)と、それに読む道具だけを通すフックを足した `settings.read-guard.json`(動かす道具を持つ、読むだけの起動が使う)。
   *
   * @param runDir 実行の場所の絶対パス。
   * @param merged 重ねた拡張。
   * @param sources プロダクトの拡張とリポジトリの拡張の、skill とサブエージェントの中身を読む元。
   * @param signature エージェントのコミットに付けさせる署名。この実行の署名(`commitSignatureOf`)を渡す。設定の `attribution.commit` に書く。
   * @returns 書いたフォルダと、起動時に現れるはずの値と、渡した拡張の記録。
   */
  write(
    runDir: string,
    merged: MergedExtensions,
    sources: ExtensionSources,
    signature: string,
  ): Promise<WrittenExtensions>;

  /**
   * リポジトリを持たない起動のために、本体だけの拡張のファイルを、`ext/` に書く。
   *
   * 書き方と検証は `write` と同じで、本体が同梱したファイルだけを使う。skill は同梱のフォルダから写す。
   * 起動はコミットしないので、署名は受け取らず、設定には既定の行(`COMMIT_TRAILER`)を書く。
   * 元のリポジトリがないので、本体の skill 以外の部品(プロダクトとリポジトリの skill、サブエージェント、フック)を持つ拡張は、書かずに例外を投げる。
   *
   * @param runDir 場所の絶対パス。
   * @param merged 重ねた拡張。本体の段だけを重ねたもの。
   * @returns 書いたフォルダと、起動時に現れるはずの値と、渡した拡張の記録。
   */
  writeBundled(
    runDir: string,
    merged: MergedExtensions,
  ): Promise<WrittenExtensions>;
}

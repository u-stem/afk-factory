import type { CiProgress } from "@/server/domain/commit-checks";

/**
 * 開いているプルリクエストが、取り込み先のブランチと衝突しているか。
 *
 * `unknown` は、GitHub がまだ計算を終えていないか、答えが読み取れないこと。push の直後などに起きる。
 * 衝突していないという意味ではない。
 */
export type PullRequestMergeable = "mergeable" | "conflicting" | "unknown";

/**
 * 複数のプルリクエストの状態を、まとめて読んだ答え。
 *
 * `states` は、読めた番号だけを持つ。読めなかった番号は、状態が分からないものである。
 * `rateLimited` は、回数の上限に当たって、残りを問い合わせなかったこと。同じトークンで続けて問い合わせても、断られる。
 */
type PullRequestStates = {
  readonly states: ReadonlyMap<number, PullRequestStatus>;
  readonly rateLimited: boolean;
};

/**
 * プルリクエストの状態。開いているときだけ、衝突の有無と、取り込み先のブランチと、先頭のコミットを持つ。
 * マージされたときだけ、マージのコミットを持つ。
 *
 * `baseRefName` は、取り込み先のブランチの名前(`refs/heads/` を除いたもの)。
 * 読み取れないとき(なし、文字列でない、空)は null である。
 * null は、取り込み先が分からないことを表す。呼ぶ側は、既定のブランチと同じとは確かめられないものとして扱う。
 * `headSha` は、PR のブランチの先頭のコミットの SHA。読み取れないときは null で、同じく、ファクトリーが push したコミットとは確かめられないものとして扱う。
 * `approved` は、PR が承認済みか。承認済みなら true。レビューが要らないか、まだないとき(`reviewDecision` が空)と、直しの依頼と、レビュー待ちは false。読み取れないときは null。
 * `autoMerge` は、自動マージが設定されているか。設定されていれば true、なければ false、読み取れないときは null。
 * null は、承認でないとも、自動マージがないとも確かめられないものとして扱う。呼ぶ側は、人の確認なしで PR に push してよいとは言えない。
 * `mergeCommitSha` は、マージされた PR のマージのコミットの SHA。読み取れないとき(なし、文字列でない、SHA の形でない)は、持たない。持たないマージは、マージの後の監視の対象にしない。
 * `ci` は、`headSha` のコミットの CI の進み具合(`CiProgress`)。まとめて読む `states` だけが読み、読み取れないとき(先頭と違うコミットを読んだときを含む)は、持たない。
 * `ciFailed` は、`ci` を読めて、そのチェックに失敗したもの(`isFailedOutcome`)があること。取り消された実行の中の失敗は数えない。ほかのチェックが、まだ動いていることもある。
 * `ciFailedAt` は、いちばん新しい失敗に、GitHub が結果を付けた時刻。CI を流し直して、また落ちると、新しくなる。失敗がないか、読めなければ持たない。
 */
export type PullRequestStatus =
  | {
      readonly state: "open";
      readonly mergeable: PullRequestMergeable;
      readonly baseRefName: string | null;
      readonly headSha: string | null;
      readonly approved: boolean | null;
      readonly autoMerge: boolean | null;
      readonly ci?: CiProgress;
      readonly ciFailed?: true;
      readonly ciFailedAt?: Date;
    }
  | { readonly state: "merged"; readonly mergeCommitSha?: string }
  | { readonly state: "closed" };

/** 開いているプルリクエスト。 */
export type OpenPullRequest = {
  readonly ok: true;
  readonly number: number;
  readonly url: string;
};

/**
 * プルリクエストを作った結果。失敗なら、その理由を人が読める文で持つ。
 *
 * `reused` は、作れずに、既に開いていたプルリクエストを答えにしたか。
 */
type CreateResult =
  | (OpenPullRequest & { readonly reused: boolean })
  | { readonly ok: false; readonly detail: string };

/** コメントに添えるファイル。 */
export type AttachedFile = {
  /** フォルダを含まない名前。種類は、拡張子で決まる。 */
  readonly name: string;
  readonly open: () => Promise<
    Uint8Array<ArrayBuffer> | ReadableStream<Uint8Array> | undefined
  >;
};

/**
 * ブランチの公開と、プルリクエストの作成と、その状態の読み取りを行う。
 *
 * 認証は外の道具(`gh` のログイン)に任せ、ファクトリーは秘密の情報を持たない。
 * リポジトリは `owner/name`(`fullName`)で指す。
 * どれも、ネットワークを使うので、時間がかかることがある。例外は投げない。
 */
export interface PullRequestHost {
  /**
   * ファクトリー専用の複製にあるコミットを、GitHub のリポジトリのブランチとして push する。
   *
   * オブジェクトは、`fullName` から決めた複製から読む。worktree の場所は使わない。
   * worktree の `commondir` を、エージェントが書き換えて、走査していないオブジェクトを送らせないためである。
   * 送るのは渡したコミットだけで、ローカルのブランチの参照は読まない。
   * 既にある同じ名前のブランチを、強制では上書きしない。
   * 送り先は `fullName` から決め、複製の設定(origin や URL の書き換え)には左右されない。
   * 複製のフックは動かさない。
   *
   * @param input `fullName` は送り先のリポジトリ。複製もこれで決まる。
   *   `branch` は送り先に作るブランチの名前。
   *   `sha` は送るコミットの SHA。
   * @returns 成功か。失敗なら、その理由を `detail` に持つ。成功のときの `detail` は空。
   */
  push(input: {
    readonly fullName: string;
    readonly branch: string;
    readonly sha: string;
  }): Promise<{ readonly ok: boolean; readonly detail: string }>;
  /**
   * プルリクエストを作る。
   *
   * 作れなかったとき(時間切れを含む)は、`head` の開いているプルリクエストが既にないかを `findOpen` で確かめる。
   * あれば、それを作った結果として返す。作ったのに応答が届かなかった場合も、同じ答えで進められる。
   * なく、失敗が一時的(GitHub の障害、時間切れ、つながらない)なら、間を空けて作り直す。
   *
   * @param input `fullName` は作る先のリポジトリ。
   *   `head` は変更を含むブランチ、`base` は取り込む先のブランチ。`head` は先に push してあること。
   *   `sha` は `head` に push したコミット。既にあったプルリクエストを使うかの確かめに使う。
   *   `title` と `body` は、プルリクエストの題と本文。
   * @returns 作ったか、既にあったプルリクエストの番号と URL。既にあったものなら `reused` が true。
   *   どちらもなければ失敗の理由。
   */
  create(input: {
    readonly fullName: string;
    readonly head: string;
    readonly sha: string;
    readonly base: string;
    readonly title: string;
    readonly body: string;
  }): Promise<CreateResult>;
  /**
   * ブランチの開いているプルリクエストのうち、ファクトリーのものとみなせるものを探す。
   *
   * PR の作成の途中で止まった実行を再開するときに、前の流れが作り終えていないかを確かめる。
   * 使うのは、変更を含むブランチが同じリポジトリにあり、その先頭が `sha` のものだけ。
   * フォークからのプルリクエストは、同じ名前のブランチでも使わない。外の人のプルリクエストに、ファクトリーの記録を書かないため。
   *
   * @param fullName 探すリポジトリ。
   * @param head 変更を含むブランチ。
   * @param sha ファクトリーがそのブランチに push したコミット。
   * @returns 見つかったプルリクエスト。ないか、読めなければ undefined。
   */
  findOpen(
    fullName: string,
    head: string,
    sha: string,
  ): Promise<OpenPullRequest | undefined>;
  /**
   * プルリクエストの本文を読み、書き換えた本文で置き換える。
   *
   * 題は変えない。今の本文のどこを残すかは、`rewrite` が決める。
   * 読んでから書くまでの間に、人が本文を変えると、その変更は失われる。
   * 守る手段は、GitHub にない(本文の比べ書きができない)。
   *
   * @param input `fullName` はプルリクエストのあるリポジトリ、`number` はその番号。
   *   `rewrite` は、今の本文から新しい本文を作る関数。
   * @returns 置き換えたか。失敗なら、その理由を `detail` に持つ。成功のときの `detail` は空。
   *   失敗のうち `unconfirmed` が真なのは、書く gh が終わりを返さなかったとき(時間切れ、止められた、動かせなかった)である。
   *   GitHub が書いた後かもしれず、書いていないとは言えない。本文を読めなかったときと、gh が終わりを返して失敗したときは、持たない。
   */
  rewriteBody(input: {
    readonly fullName: string;
    readonly number: number;
    readonly rewrite: (body: string) => string;
  }): Promise<{
    readonly ok: boolean;
    readonly detail: string;
    readonly unconfirmed?: boolean;
  }>;
  /**
   * プルリクエストにラベルを1つ足す。ほかのラベルは、外さない。
   *
   * PR 後のレビューを、ファクトリーが自動で頼むときに使う。付けるのは、ログインしている `gh` のユーザーである。
   * 付いていれば、何も変えずに成功を返す。リポジトリにないラベルは、GitHub が作る。
   *
   * @param input `fullName` はプルリクエストのあるリポジトリ、`number` はその番号、`label` は足すラベルの名前。
   * @returns 付けたか。失敗なら、その理由を `detail` に持つ。成功のときの `detail` は空。
   */
  addLabel(input: {
    readonly fullName: string;
    readonly number: number;
    readonly label: string;
  }): Promise<{ readonly ok: boolean; readonly detail: string }>;
  /**
   * プルリクエストの会話に、画像か動画のファイルを添えたコメントを1つ書く。
   *
   * ファイルは GitHub に預け、リポジトリには入れない。預けたファイルは、消す手段がない。
   * 本文が、ファイルの名前で指す画像(`![…](<名前>)`)は、預けた先の URL に替わる。指さないファイルは、本文の末尾に付く。
   * 先に今のコメントを読み、ログインしているユーザーが書いた `marker` を含むコメントがあれば、何も書かずに成功を返す。読めなければ、二重に書かないよう、書かない。
   *
   * @param input `fullName` はプルリクエストのあるリポジトリ、`number` はその番号、`body` はコメントの全文。`marker` を含むこと。
   *   `files` は、送る順のファイル。`open` は、中身を開く関数で、開けなければ undefined を返す。1つでも開けなければ、書かない。
   * @returns すべて添えて書けたか。失敗なら、その理由を `detail` に持つ。一部のファイルだけを添えて書けたときも、失敗である。成功のときの `detail` は空。
   */
  commentWithFiles(input: {
    readonly fullName: string;
    readonly number: number;
    readonly body: string;
    readonly marker: string;
    readonly files: readonly AttachedFile[];
  }): Promise<{ readonly ok: boolean; readonly detail: string }>;
  /**
   * プルリクエストを閉じる。
   *
   * 閉じるだけである。ブランチは消さず、コメントも付けない。
   * 開いていないプルリクエストへの結果は、道具に任される。呼ぶ側は、先に `state` で開いていることを確かめる。
   *
   * @param input `fullName` はプルリクエストのあるリポジトリ、`number` はその番号。
   * @returns 閉じたか。失敗なら、その理由を `detail` に持つ。成功のときの `detail` は空。
   *   失敗のうち `unconfirmed` が真なのは、gh が終わりを返さなかったとき(時間切れ、止められた、動かせなかった)である。
   *   GitHub が閉じた後かもしれず、閉じていないとは言えない。gh が終わりを返して失敗したときは、偽である。
   */
  close(input: { readonly fullName: string; readonly number: number }): Promise<
    | { readonly ok: true; readonly detail: "" }
    | {
        readonly ok: false;
        readonly detail: string;
        readonly unconfirmed: boolean;
      }
  >;
  /**
   * プルリクエストの今の状態を読む。
   *
   * 開いているものは、取り込み先のブランチと衝突しているかと、取り込み先のブランチの名前と、先頭のコミットと、承認済みか、自動マージがあるかも読む。
   * GitHub が衝突の計算を終えていないときと、衝突の有無が読み取れないときは、`mergeable` が `unknown` になる。
   * 取り込み先の名前が読み取れないときは、`baseRefName` が null になる。先頭のコミットが読み取れないときは、`headSha` が null になる。承認と自動マージも、読み取れないときは null になる。
   * どれが読み取れなくても、状態が読めれば、状態は答える。
   *
   * @param fullName プルリクエストのあるリポジトリ。
   * @param number プルリクエストの番号。
   * @returns 状態。状態を読めなかったときは undefined。
   */
  state(
    fullName: string,
    number: number,
  ): Promise<PullRequestStatus | undefined>;
  /**
   * 1つのリポジトリの、複数のプルリクエストの今の状態を、まとめて読む。
   *
   * 1つ1つの状態は、`state` と同じ形で答える。読み取れない値の扱いも、`state` と同じである。
   * 多くの番号は、一定の数ずつ分けて問い合わせる。分けた問い合わせの1つが失敗しても、ほかは読む。
   * 読めなかった番号(引けない、問い合わせが失敗した、答えの形が読めない)は、`states` に入れない。
   * 入れない番号は、状態が分からないものとして、呼ぶ側が何も変えない。閉じたものとは扱わない。
   * 問い合わせの回数の上限に当たったときは、残りの番号を問い合わせずに、`rateLimited` を真にして返す。
   * 例外は投げない。
   *
   * @param fullName プルリクエストのあるリポジトリ。
   * @param numbers プルリクエストの番号。
   * @returns 番号から状態への写し(`states`)と、回数の上限に当たったか(`rateLimited`)。
   */
  states(
    fullName: string,
    numbers: readonly number[],
  ): Promise<PullRequestStates>;
}

/**
 * 動いているサーバーの版。起動のときに1度だけ読み、動いている間は変わらない。
 *
 * 版は、動かしているチェックアウトの git から決める(`package.json` の版は変えない)。
 * 作業ツリーに加えた、まだコミットしていない変更は、表さない。
 */
export type ServerVersion = {
  /** チェックアウトの HEAD のコミット(40桁の16進)。git のチェックアウトでないか、読めなければ null。 */
  readonly commit: string | null;
  /** HEAD のコミットを指すリリースのタグ(`vX.Y.Z`)。タグがなければ null。複数あれば、版が最大のもの。 */
  readonly tag: string | null;
};

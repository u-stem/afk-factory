/** この Mac が、外のネットワークにつながるかの確かめ。つながらずに失敗したコマンドを、本物の失敗と取り違えないために使う。 */
export interface Connectivity {
  /** 今つながるか。例外は投げない。 */
  reachable(): Promise<boolean>;
}

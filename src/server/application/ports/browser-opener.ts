/** ブラウザを開いた結果。`unsupported` は、この OS では開けないこと。 */
export type OpenOutcome = "opened" | "unsupported" | "failed";

/** この Mac の既定のブラウザを開く。 */
export interface BrowserOpener {
  /**
   * URL を開く。投げない。
   *
   * @param url 開く URL。
   */
  open(url: string): Promise<OpenOutcome>;
}

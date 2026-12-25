/** Mac が寝たかを見張る。寝た間に失敗した確かめを、本物の失敗と取り違えないために使う。 */
export interface SleepWatch {
  /** 見張りを始める。使い終えたら、`stop` を呼ぶ。 */
  start(): {
    /** 始めてから今までに、寝たか。 */
    readonly slept: () => boolean;
    readonly stop: () => void;
  };
}

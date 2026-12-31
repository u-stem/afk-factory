import type { RunOutput } from "@/server/application/run-paths";

/**
 * リポジトリのコマンドが、作業のフォルダの外に書くもの(報告、録画、画像)の、受け渡し。
 *
 * コマンドに書かせる場所と、残す場所を分ける。残す場所は、囲いの中からも VM の中からも書けない。
 */
export interface RunOutputs {
  /**
   * コマンドを流す前に呼ぶ。両方の場所にあるものを消し、書かせる場所のフォルダを作る。できなければ、例外を投げる。
   *
   * @param output 書かせる場所と、残す場所。
   */
  prepare(output: RunOutput): Promise<void>;
  /**
   * コマンドを流した後に呼ぶ。書かれたものを、残す場所へ移す。例外は投げない。
   *
   * リンクなら、リンクのまま移す。先のファイルには触れない。書かれていないか、移せなければ、残す場所には何もない。
   *
   * @param output 書かせる場所と、残す場所。
   */
  take(output: RunOutput): Promise<void>;
}

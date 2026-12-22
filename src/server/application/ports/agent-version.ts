/** 起動する前に、エージェント(claude)の版を読む。 */
export interface AgentVersionSource {
  /**
   * エージェントの版を読む。
   *
   * claude は自分で更新するので、起動の前に、そのたびに読む。
   *
   * @param cwd エージェントを起動する作業のフォルダの絶対パス。フォルダによって、使う claude が違うことがあるため。
   * @returns 版。読めないか、版の形でなければ null。
   */
  read(cwd: string): Promise<string | null>;
}

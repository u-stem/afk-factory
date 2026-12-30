import type { MockupDraft } from "@/server/domain/design-mockup";

/** エージェントに、画面のモックアップを書かせるときの、結果の形。 */
export type DesignMockupFormat = {
  /** `--json-schema` に渡す文字列。 */
  readonly jsonSchema: string;
  /** 答えの形を確かめる。合わなければ undefined。 */
  parse(value: unknown): MockupDraft | undefined;
};

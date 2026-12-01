/** 新しい ID を返す。呼ぶたびに違う値を返す。 */
export interface IdGenerator {
  generate(): string;
}

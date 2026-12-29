/** 登録するデバイス1台。鍵そのものは持たない。 */
export type NewPhone = {
  readonly id: string;
  /** デバイスの側が書いた名前。信頼しない文として扱う。 */
  readonly name: string;
  readonly keyHash: string;
  readonly registeredAt: Date;
};

/** 登録したデバイス1台。鍵のハッシュは、保存先の外に出さない。 */
export type Phone = {
  readonly id: string;
  readonly name: string;
  readonly registeredAt: Date;
  /** 最後に使った時刻。まだ使っていなければ null。 */
  readonly lastUsedAt: Date | null;
};

/** 登録したデバイスの保存先。 */
export interface PhoneStore {
  /** 1台を足す。 */
  add(phone: NewPhone): void;
  /** 登録したデバイス。新しく登録した順。 */
  list(): readonly Phone[];
  /**
   * 鍵のハッシュから、デバイスを引く。
   *
   * @returns 登録していなければ null。
   */
  findByKeyHash(keyHash: string): Pick<Phone, "id" | "lastUsedAt"> | null;
  /** 最後に使った時刻を書く。 */
  markUsed(id: string, at: Date): void;
  /**
   * 登録を消す。消した後の要求は、すぐ断られる。
   *
   * @returns 消したら true。登録していなければ false。
   */
  remove(id: string): boolean;
}

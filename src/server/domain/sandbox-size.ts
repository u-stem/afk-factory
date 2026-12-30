/** コンピューターか VM の大きさ。 */
export type MachineSize = {
  readonly cpus: number;
  readonly memoryMib: number;
};

/**
 * 実行を閉じ込める VM の、1台の大きさを決める。
 *
 * Mac の半分を、動かせる台数で分ける。残りの半分は、ファクトリー自身と、利用者の作業のために残す。
 *
 * @param mac この Mac の大きさ。
 * @param count 同時に動かせる VM の数。1以上。
 */
export function sandboxSizeOf(mac: MachineSize, count: number): MachineSize {
  return {
    cpus: Math.max(1, Math.floor(mac.cpus / 2 / count)),
    memoryMib: Math.floor(mac.memoryMib / 2 / count),
  };
}

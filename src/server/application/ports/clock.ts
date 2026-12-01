/** 今の時刻を返す。時刻の正本であり、テストでは固定の時刻を返す偽物に差し替える。 */
export interface Clock {
  now(): Date;
}

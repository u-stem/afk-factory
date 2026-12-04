/** 今の時刻を返す。時刻の SSOT であり、テストでは固定の時刻を返す偽物に差し替える。 */
export interface Clock {
  now(): Date;
}

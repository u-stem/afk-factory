/**
 * ダイアログの開閉の状態を作る。開くボタンとコマンドパレットのように、離れた部品が同じ状態を見るために使う。
 *
 * DOM に触らない。戻す先の要素は、型引数の値として受け取り、覚えて返すだけにする。
 *
 * @returns 状態を読む関数と変える関数。どれも `this` を使わないので、取り出して渡してよい。
 *   `subscribe` は変化を知らせる相手を足し、外す関数を返す。
 *   `isOpen` は開いているか。`focusRequests` は、開いたまま開くよう求められた回数。
 *   `setOpen` は開閉を変える。`active` には、そのときフォーカスのある要素を渡す。開くときに、戻す先として覚える。
 *   `takeReturnTarget` は、覚えた戻す先を返して忘れる。`discardReturnTarget` は、戻さずに忘れる。
 *   `handOff` は、ほかのダイアログに場を譲るために閉じる。戻す先は捨て、閉じ終えたときにフォーカスを戻さないと覚える。
 *   `takeHandOff` は、その覚えを返して忘れる。閉じ終えたときに、戻すかを決めるために呼ぶ。
 */
export function createDialogStore<T>() {
  let open = false;
  const listeners = new Set<() => void>();
  // 開く直前にフォーカスのあった要素。ダイアログには DialogTrigger がなく、Radix が戻す先を持たないため自分で覚える。
  let returnTarget: T | null = null;
  // 開いたまま「開く」を求められた回数。ダイアログが、パレットが閉じた後に最初の欄へ移すために数える。
  let focusRequests = 0;
  // ほかのダイアログに場を譲って閉じたか。そのときのフォーカスは、開く側のものなので、閉じ終えても戻さない。
  let handedOff = false;

  const notify = () => {
    for (const listener of listeners) listener();
  };

  return {
    subscribe: (listener: () => void) => {
      listeners.add(listener);
      return () => {
        listeners.delete(listener);
      };
    },
    isOpen: () => open,
    focusRequests: () => focusRequests,
    setOpen: (next: boolean, active: T | null) => {
      if (next === open) {
        // 開いたまま開くよう求められたときは、パレットが閉じてフォーカスを失うので、ダイアログに最初の欄へ移させる。
        if (next) {
          focusRequests += 1;
          notify();
        }
        return;
      }
      if (next) {
        // 開き直したので、閉じ終えても戻さない決めは、もう要らない。
        handedOff = false;
        // 閉じる動きの途中に開き直したときは、まだ戻していない、最初に開いた要素を残す。
        // そのときのフォーカスはダイアログの中にあり、閉じ終えると消えてしまうため。
        returnTarget ??= active;
      }
      open = next;
      notify();
    },
    takeReturnTarget: () => {
      const target = returnTarget;
      returnTarget = null;
      return target;
    },
    // 画面を移ったせいで閉じたときは戻さないが、覚えた要素は捨てる。
    // 残すと、次に開いたときに `??=` が古い要素を戻す先にしてしまうため。
    discardReturnTarget: () => {
      returnTarget = null;
      handedOff = false;
    },
    handOff: () => {
      if (!open) return;
      returnTarget = null;
      handedOff = true;
      open = false;
      notify();
    },
    takeHandOff: () => {
      const result = handedOff;
      handedOff = false;
      return result;
    },
  };
}

/** ダイアログの組に加わるもの。`createDialogStore` のストアを渡す。 */
type GroupMember = { readonly handOff: () => void };

/**
 * 同時に1つだけ開くダイアログの組を作る。ダイアログを開くときに、ほかの開いているダイアログに場を譲らせるために使う。
 *
 * モーダルが開いている間は、ほかのダイアログを開く入り口はコマンドパレットだけである。
 * パレットから開くダイアログが、開いているダイアログに重ならないようにする。
 *
 * @returns `join` は組にダイアログを加え、組から抜ける関数を返す。
 *   `handOffOthers` は、渡したダイアログのほかの全員に `handOff` を呼ぶ。閉じているダイアログでは、`handOff` は何もしない。
 */
export function createDialogGroup() {
  const members = new Set<GroupMember>();
  return {
    join: (member: GroupMember) => {
      members.add(member);
      return () => {
        members.delete(member);
      };
    },
    handOffOthers: (opening: GroupMember) => {
      for (const member of members) {
        if (member !== opening) member.handOff();
      }
    },
  };
}

import { COLOR_SWITCHING_ATTRIBUTE } from "@/client/lib/color-switch";

/** `<html>` の代わり。付いている属性と、レイアウトを強制した時点のガードの有無を覚える。 */
export type FakeRoot = {
  dataset: Record<string, string>;
  attributes: Set<string>;
  /** `getBoundingClientRect` が呼ばれた時点で、色の切り替えのガードが付いていたか。呼ばれた順。 */
  guardedAtLayout: boolean[];
  setAttribute: (name: string, value: string) => void;
  removeAttribute: (name: string) => void;
  getBoundingClientRect: () => void;
};

/**
 * テスト専用。DOM のないテストで、`document.documentElement` の代わりになる物を作って据える。
 *
 * @returns 据えた `<html>` の代わりと、`document` を元に戻す関数。
 *     `afterEach` で戻す。`document` を持たない環境で動かす前提なので、戻すとは、取り除くことである。
 */
export function installFakeDocument() {
  const attributes = new Set<string>();
  const guardedAtLayout: boolean[] = [];
  const root: FakeRoot = {
    dataset: {},
    attributes,
    guardedAtLayout,
    setAttribute: (name) => void attributes.add(name),
    removeAttribute: (name) => void attributes.delete(name),
    getBoundingClientRect: () => {
      guardedAtLayout.push(attributes.has(COLOR_SWITCHING_ATTRIBUTE));
    },
  };
  Object.defineProperty(globalThis, "document", {
    value: { documentElement: root },
    configurable: true,
  });
  return {
    root,
    restore: () => {
      Reflect.deleteProperty(globalThis, "document");
    },
  };
}

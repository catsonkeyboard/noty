import { useLayoutEffect, useRef } from "react";

/** Keep the highlighted row visible without moving keyboard focus out of the input. */
export function useSelectedRow(selected: number, items: readonly unknown[]) {
  const ref = useRef<HTMLButtonElement>(null);
  useLayoutEffect(() => {
    ref.current?.scrollIntoView({ block: "nearest", inline: "nearest" });
  }, [selected, items]);
  return ref;
}

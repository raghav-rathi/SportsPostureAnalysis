import type { MutableRefObject, Ref } from "react";

/** Assign a value to a callback ref or an object ref (forwarded refs are read-only in React's types). */
export function setRef<T>(ref: Ref<T> | undefined, value: T | null): void {
  if (typeof ref === "function") ref(value);
  else if (ref) (ref as MutableRefObject<T | null>).current = value;
}

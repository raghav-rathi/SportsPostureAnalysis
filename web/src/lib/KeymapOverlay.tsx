/**
 * The `?` overlay: lists every shortcut registered right now, grouped. Mounted once by the app shell;
 * open it with `openKeymapOverlay()` or the `?` key.
 */
import { useSyncExternalStore } from "react";
import { Dialog } from "../ui/overlay/Dialog";
import { Kbd } from "../ui/Kbd";
import { useActiveBindings, useKeymap } from "./keymap";

let open = false;
const listeners = new Set<() => void>();
const set = (v: boolean) => {
  open = v;
  listeners.forEach((l) => l());
};
export const openKeymapOverlay = () => set(true);

export function KeymapOverlay() {
  const isOpen = useSyncExternalStore(
    (cb) => {
      listeners.add(cb);
      return () => listeners.delete(cb);
    },
    () => open,
    () => false
  );
  useKeymap([{ keys: "?", run: () => set(!open), description: "Show keyboard shortcuts", group: "Anywhere" }]);
  const groups = useActiveBindings();

  return (
    <Dialog open={isOpen} onClose={() => set(false)} title="Keyboard shortcuts" description="Shortcuts work when focus is not in a text field or on a control." size="lg">
      <div className="grid gap-6 sm:grid-cols-2">
        {groups.map((g) => (
          <section key={g.group}>
            <h3 className="mb-2 text-label text-ink-3">{g.group}</h3>
            <dl className="flex flex-col">
              {g.bindings.map((b) => (
                <div key={b.description} className="flex min-h-[36px] items-center justify-between gap-4 border-b border-line-1 py-1.5">
                  <dt className="text-base text-ink-2">{b.description}</dt>
                  <dd className="flex shrink-0 items-center gap-1.5">
                    {b.keys.map((k, i) => (
                      <span key={k} className="flex items-center gap-1.5">
                        {i > 0 ? <span className="text-caption text-ink-4">or</span> : null}
                        <Kbd keys={k} />
                      </span>
                    ))}
                  </dd>
                </div>
              ))}
            </dl>
          </section>
        ))}
      </div>
    </Dialog>
  );
}

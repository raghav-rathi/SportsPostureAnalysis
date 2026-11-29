/**
 * Ghost picker for the 3D panes: another ball from the same session, or an illustrative reference model
 * (never a real player). The disclaimer shows whenever a reference model is drawn.
 */
import { Ghost } from "lucide-react";
import { useArchetypes, useLibrary } from "../../../lib/queries";
import { Button, Menu, type MenuItem } from "../../../ui";
import { useWorkbench } from "../WorkbenchContext";

export function GhostMenu() {
  const wb = useWorkbench();
  const archetypes = useArchetypes(wb.arm);
  const session = wb.detail.delivery.session_id;
  const balls = useLibrary({ session_id: session || null, limit: 12, include_samples: true }, { enabled: !!session });
  const others = (balls.data?.items ?? []).filter((b) => b.id !== wb.id && b.usable).slice(0, 8);
  const g = wb.ghost;
  const items: MenuItem[] = [
    { id: "none", label: "No ghost", checked: g.kind === "none", onSelect: () => wb.setGhost({ kind: "none" }) },
    ...(others.length ? ([{ id: "lbl-balls", type: "label", label: "Balls from this session" }] as MenuItem[]) : []),
    ...others.map((b) => ({
      id: `d-${b.id}`,
      label: b.label || "Untitled ball",
      checked: g.kind === "delivery" && g.id === b.id,
      onSelect: () => wb.setGhost({ kind: "delivery", id: b.id }),
    })),
    ...((archetypes.data?.archetypes.length ?? 0) > 0 ? ([{ id: "lbl-ref", type: "label", label: "Reference models, not real players" }] as MenuItem[]) : []),
    ...(archetypes.data?.archetypes ?? []).map((a) => ({
      id: `a-${a.id}`,
      label: a.title,
      checked: g.kind === "archetype" && g.id === a.id,
      onSelect: () => wb.setGhost({ kind: "archetype", id: a.id }),
    })),
  ];
  return (
    <div className="pointer-events-auto flex flex-col items-end gap-1.5">
      <Menu
        label="Ghost"
        items={items}
        trigger={(p) => (
          <Button {...p} size="sm" variant="secondary" icon={<Ghost size={16} strokeWidth={1.75} />} className="bg-surface-0/70 backdrop-blur-md">
            {wb.ghostData ? `Ghost: ${wb.ghostData.label}` : "Ghost"}
          </Button>
        )}
      />
      {wb.ghostData?.disclaimer ? (
        <p className="max-w-[320px] rounded-control bg-surface-0/80 px-2.5 py-1.5 text-caption text-ink-2 backdrop-blur-md">{wb.ghostData.disclaimer}</p>
      ) : null}
    </div>
  );
}

import { Share2 } from "lucide-react";
import { usePageMeta } from "../../app/pageMeta";
import { EmptyState } from "../../ui";

export default function SharePage() {
  usePageMeta({ title: "Shared ball" });
  return <EmptyState icon={<Share2 size={24} strokeWidth={1.75} />} title="Shared ball" body="A read-only view of a shared ball. This screen is not built yet." />;
}

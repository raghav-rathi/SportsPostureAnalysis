import { Compass } from "lucide-react";
import { EmptyState, LinkButton } from "../ui";
import { usePageMeta } from "./pageMeta";
import { href } from "./router";

export default function NotFoundPage() {
  usePageMeta({ title: "Page not found" });
  return (
    <EmptyState
      icon={<Compass size={24} strokeWidth={1.75} />}
      title="This page does not exist"
      body="The link may be from an older version of the studio, or the item was deleted."
      action={
        <LinkButton href={href.home()} variant="primary">
          Go to Home
        </LinkButton>
      }
    />
  );
}

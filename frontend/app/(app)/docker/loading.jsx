import { SkHeader, SkTabs } from "@/components/ui/skeleton-kit";
import { ListCardSkeleton } from "@/components/docker/list-card-skeleton";

// As the page: its tabs, then the open tab's one list.
export default function Loading() {
  return (
    <div className="space-y-6" aria-busy="true">
      <SkHeader />
      <div className="space-y-4">
        <SkTabs count={3} />
        <ListCardSkeleton rows={3} columns={3} />
      </div>
    </div>
  );
}

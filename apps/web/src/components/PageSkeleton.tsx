import { Skeleton } from '@/components/ui/skeleton';

/** Screen-reader announcement for a loading region (skeletons themselves are hidden from AT). */
export function LoadingStatus({ label = 'Loading…' }: { label?: string }) {
  return (
    <span role="status" className="sr-only">
      {label}
    </span>
  );
}

/** Placeholder for a page's content area: heading plus a few blocks. */
export function PageSkeleton() {
  return (
    <div aria-busy="true">
      <LoadingStatus />
      <div aria-hidden="true">
        <PageSkeletonBody />
      </div>
    </div>
  );
}

/** Placeholder for the whole app shell (sidebar + content) while the session loads. */
export function AppShellSkeleton() {
  return (
    <div className="flex min-h-screen" aria-busy="true">
      <LoadingStatus />
      <div aria-hidden="true" className="flex w-56 shrink-0 flex-col border-r p-4">
        <Skeleton className="mb-6 h-6 w-28" />
        <div className="flex flex-col gap-2">
          <Skeleton className="h-8 w-full" />
          <Skeleton className="h-8 w-full" />
          <Skeleton className="h-8 w-full" />
        </div>
        <div className="mt-auto flex flex-col gap-2 border-t pt-4">
          <Skeleton className="h-4 w-24" />
          <Skeleton className="h-3 w-36" />
          <Skeleton className="mt-1 h-9 w-full" />
        </div>
      </div>
      <div aria-hidden="true" className="flex-1 p-8">
        <PageSkeletonBody />
      </div>
    </div>
  );
}

function PageSkeletonBody() {
  return (
    <div className="flex flex-col gap-6">
      <Skeleton className="h-8 w-48" />
      <div className="flex flex-col gap-3">
        <Skeleton className="h-4 w-full max-w-xl" />
        <Skeleton className="h-4 w-full max-w-lg" />
        <Skeleton className="h-4 w-full max-w-md" />
      </div>
      <Skeleton className="h-40 w-full" />
    </div>
  );
}

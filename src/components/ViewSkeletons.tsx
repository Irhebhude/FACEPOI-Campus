/**
 * Facebook-style layout-matched skeleton loaders used ONLY while real data
 * or lazy-loaded route bundles are actively fetching (preventing CLS).
 */

export function FeedSkeleton({ count = 3 }: { count?: number }) {
  return (
    <div className="space-y-4" aria-busy="true" aria-label="Loading campus posts">
      {Array.from({ length: count }).map((_, idx) => (
        <div
          key={idx}
          className="fb-card rounded-2xl p-4 sm:p-5 space-y-3 animate-pulse"
        >
          <div className="flex items-center gap-3">
            <div className="w-10 h-10 rounded-full bg-slate-200 dark:bg-slate-800 shrink-0" />
            <div className="flex-1 space-y-2">
              <div className="h-3 w-36 rounded-md bg-slate-200 dark:bg-slate-800" />
              <div className="h-2.5 w-24 rounded-md bg-slate-100 dark:bg-slate-800/70" />
            </div>
          </div>
          <div className="space-y-2 pt-1">
            <div className="h-3 w-full rounded-md bg-slate-200 dark:bg-slate-800" />
            <div className="h-3 w-4/5 rounded-md bg-slate-100 dark:bg-slate-800/70" />
          </div>
          {idx === 0 && (
            <div className="h-44 w-full rounded-xl bg-slate-100 dark:bg-slate-800/60" />
          )}
          <div className="grid grid-cols-3 gap-2 pt-2 border-t border-slate-100 dark:border-slate-800">
            <div className="h-8 rounded-lg bg-slate-100 dark:bg-slate-800/70" />
            <div className="h-8 rounded-lg bg-slate-100 dark:bg-slate-800/70" />
            <div className="h-8 rounded-lg bg-slate-100 dark:bg-slate-800/70" />
          </div>
        </div>
      ))}
    </div>
  );
}

export function TabViewSkeleton({ label = 'Loading section…' }: { label?: string }) {
  return (
    <div className="space-y-4 animate-pulse" aria-busy="true" aria-label={label}>
      <div className="flex items-center justify-between gap-3">
        <div className="space-y-2">
          <div className="h-5 w-48 rounded-md bg-slate-200 dark:bg-slate-800" />
          <div className="h-3 w-64 rounded-md bg-slate-100 dark:bg-slate-800/70" />
        </div>
        <div className="h-9 w-28 rounded-xl bg-slate-200 dark:bg-slate-800" />
      </div>
      <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
        {Array.from({ length: 4 }).map((_, i) => (
          <div key={i} className="fb-card rounded-2xl p-4 space-y-3">
            <div className="h-4 w-3/4 rounded-md bg-slate-200 dark:bg-slate-800" />
            <div className="h-3 w-full rounded-md bg-slate-100 dark:bg-slate-800/70" />
            <div className="h-3 w-1/2 rounded-md bg-slate-100 dark:bg-slate-800/70" />
          </div>
        ))}
      </div>
    </div>
  );
}

export function MessagesSkeleton() {
  return (
    <div
      className="fb-card rounded-2xl overflow-hidden grid grid-cols-1 md:grid-cols-[300px_1fr] min-h-[540px] animate-pulse"
      aria-busy="true"
      aria-label="Loading messages"
    >
      <div className="border-r border-slate-100 dark:border-slate-800 p-3 space-y-3">
        <div className="h-9 w-full rounded-xl bg-slate-100 dark:bg-slate-800/80" />
        {Array.from({ length: 5 }).map((_, i) => (
          <div key={i} className="flex items-center gap-2.5 p-2">
            <div className="w-10 h-10 rounded-full bg-slate-200 dark:bg-slate-800 shrink-0" />
            <div className="flex-1 space-y-1.5">
              <div className="h-3 w-28 rounded bg-slate-200 dark:bg-slate-800" />
              <div className="h-2.5 w-40 rounded bg-slate-100 dark:bg-slate-800/70" />
            </div>
          </div>
        ))}
      </div>
      <div className="hidden md:flex flex-col justify-between p-5">
        <div className="h-10 w-48 rounded-xl bg-slate-100 dark:bg-slate-800/70" />
        <div className="space-y-3">
          <div className="h-10 w-64 rounded-2xl bg-slate-100 dark:bg-slate-800/70" />
          <div className="h-10 w-52 rounded-2xl bg-slate-200 dark:bg-slate-800 ml-auto" />
          <div className="h-10 w-72 rounded-2xl bg-slate-100 dark:bg-slate-800/70" />
        </div>
        <div className="h-11 w-full rounded-full bg-slate-100 dark:bg-slate-800/80" />
      </div>
    </div>
  );
}

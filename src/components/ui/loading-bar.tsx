/**
 * For work with no known percentage: a short bar that keeps moving across the track.
 * With reduced motion it is a still, pale, full-width bar, so it doesn't look stuck partway.
 */
export function LoadingBar({ label }: { label: string }) {
  return (
    <div role="progressbar" aria-label={label} className="h-1.5 overflow-hidden rounded-full bg-bg-subtle">
      <div className="h-full w-1/3 animate-loading-bar rounded-full bg-primary/80 motion-reduce:w-full motion-reduce:animate-none motion-reduce:opacity-50" />
    </div>
  );
}

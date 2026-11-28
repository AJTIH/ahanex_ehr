/** Indeterminate brand-colour hairline — the one motion cue on every loading.js state. */
export function LoadingBar({ className = "" }) {
  return (
    <div className={`loading-bar-track h-0.5 w-full rounded-full ${className}`}>
      <div className="loading-bar-sweep h-full w-1/3 rounded-full bg-brand" />
    </div>
  );
}

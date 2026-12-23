/**
 * Compact loader for client-side route transitions.
 *
 * The full-screen boot splash is only for the cold start (no JS yet, blank
 * screen would look like a crash). Once the shell is mounted, navigations keep
 * the header and sidebar in place and only the page area swaps, so all we need
 * is a small, branded spinner.
 */
export function RouteLoader() {
  return (
    <div className="route-loader" role="status" aria-live="polite" aria-label="Loading page">
      <div className="route-loader-ring" aria-hidden="true" />
      <span className="route-loader-text">Loading</span>
    </div>
  );
}

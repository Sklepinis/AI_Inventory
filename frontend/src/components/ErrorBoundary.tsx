import { Component, ReactNode } from "react";

/** Shows the error text instead of a blank screen and lets the user clear the cache. */
export default class ErrorBoundary extends Component<{ children: ReactNode }, { error: Error | null }> {
  state = { error: null as Error | null };
  static getDerivedStateFromError(error: Error) { return { error }; }

  async reset() {
    try {
      (await navigator.serviceWorker?.getRegistrations())?.forEach((r) => r.unregister());
      (await caches?.keys())?.forEach((k) => caches.delete(k));
    } catch { /* ignoruojama */ }
    location.reload();
  }

  render() {
    if (!this.state.error) return this.props.children;
    return (
      <div className="mx-auto max-w-xl p-8">
        <div className="card p-6">
          <h1 className="mb-2">Something went wrong</h1>
          <p className="mb-4 text-sm text-slate-500">The app failed to load. Try clearing the cache and reloading the page.</p>
          <pre className="mb-4 max-h-48 overflow-auto rounded-xl bg-slate-100 p-3 text-xs text-slate-700">
            {String(this.state.error.message)}{"\n"}{String(this.state.error.stack ?? "").split("\n").slice(0, 4).join("\n")}
          </pre>
          <button className="btn btn-primary" onClick={() => this.reset()}>Clear cache and reload</button>
        </div>
      </div>
    );
  }
}

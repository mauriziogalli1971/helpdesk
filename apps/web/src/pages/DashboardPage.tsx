import { useEffect, useState } from 'react';
import type { HealthResponse } from '@ticket/shared';

export function DashboardPage() {
  const [health, setHealth] = useState<HealthResponse | null>(null);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    let ignore = false;

    async function startFetching() {
      try {
        const res = await fetch('/api/health');
        if (!res.ok) throw new Error(`HTTP ${res.status}`);
        const json = (await res.json()) as HealthResponse;
        if (!ignore) setHealth(json);
      } catch (err: unknown) {
        if (!ignore) setError(err instanceof Error ? err.message : String(err));
      }
    }

    startFetching();

    return () => {
      ignore = true;
    };
  }, []);

  return (
    <div>
      <h1 className="mb-4 text-2xl font-semibold">Dashboard</h1>
      <div className="rounded-lg border border-slate-200 bg-white p-4 text-base">
        <span className="font-medium">API status: </span>
        {error ? (
          <span className="text-red-600">unreachable ({error})</span>
        ) : health ? (
          <span className="text-green-700">{health.status}</span>
        ) : (
          <span className="text-slate-500">checking…</span>
        )}
      </div>
    </div>
  );
}

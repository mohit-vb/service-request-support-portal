import { useEffect, useState } from "react";
import { supabase } from "@/lib/supabase";
import { Card, StatCard, Loading, ErrorState } from "./adminUi";

const STATUSES = [
  "new",
  "open",
  "in_progress",
  "waiting_for_customer",
  "waiting_for_staff",
  "resolved",
  "closed",
] as const;

const PRIORITIES = ["low", "normal", "high", "urgent"] as const;

interface OverdueResult {
  count: number | null;
  error: string | null;
}

interface Stats {
  tickets: number | null;
  statusCounts: Record<string, number>;
  priorityCounts: Record<string, number>;
  customers: number | null;
  staff: number | null;
  teams: number | null;
  overdue: number | null;
  overdueError: string | null;
  loading: boolean;
  error: string | null;
}

export default function AdminDashboard() {
  const [stats, setStats] = useState<Stats>({
    tickets: null,
    statusCounts: {},
    priorityCounts: {},
    customers: null,
    staff: null,
    teams: null,
    overdue: null,
    overdueError: null,
    loading: true,
    error: null,
  });
  const [refreshKey, setRefreshKey] = useState(0);

  useEffect(() => {
    let cancelled = false;

    async function load() {
      try {
        const nowIso = new Date().toISOString();

        const overduePromise: Promise<OverdueResult> = (async () => {
          const { count, error } = await supabase
            .from("tickets")
            .select("id", { count: "exact", head: true })
            .neq("status", "resolved")
            .neq("status", "closed")
            .lt("resolution_due_at", nowIso);
          return error
            ? { count: null, error: error.message }
            : { count: count ?? 0, error: null };
        })();

        const [
          totalTickets,
          statusCounts,
          priorityCounts,
          customers,
          staff,
          teams,
        ] = await Promise.all([
          (async () => {
            const { count, error } = await supabase
              .from("tickets")
              .select("id", { count: "exact", head: true });
            return error ? null : (count ?? 0);
          })(),
          (async () => {
            const entries = await Promise.all(
              STATUSES.map(async (status) => {
                const { count, error } = await supabase
                  .from("tickets")
                  .select("id", { count: "exact", head: true })
                  .eq("status", status);
                return [status, error ? 0 : (count ?? 0)] as const;
              }),
            );
            return Object.fromEntries(entries) as Record<string, number>;
          })(),
          (async () => {
            const entries = await Promise.all(
              PRIORITIES.map(async (priority) => {
                const { count, error } = await supabase
                  .from("tickets")
                  .select("id", { count: "exact", head: true })
                  .eq("priority", priority);
                return [priority, error ? 0 : (count ?? 0)] as const;
              }),
            );
            return Object.fromEntries(entries) as Record<string, number>;
          })(),
          (async () => {
            const { count, error } = await supabase
              .from("profiles")
              .select("id", { count: "exact", head: true })
              .eq("role", "customer");
            return error ? null : (count ?? 0);
          })(),
          (async () => {
            const { count, error } = await supabase
              .from("profiles")
              .select("id", { count: "exact", head: true })
              .eq("role", "staff");
            return error ? null : (count ?? 0);
          })(),
          (async () => {
            const { count, error } = await supabase
              .from("teams")
              .select("id", { count: "exact", head: true });
            return error ? null : (count ?? 0);
          })(),
        ]);

        const overdue = await overduePromise;

        if (cancelled) return;
        setStats({
          tickets: totalTickets,
          statusCounts,
          priorityCounts,
          customers,
          staff,
          teams,
          overdue: overdue.count,
          overdueError: overdue.error,
          loading: false,
          error: null,
        });
      } catch (err) {
        if (cancelled) return;
        setStats((prev) => ({
          ...prev,
          loading: false,
          error:
            err instanceof Error ? err.message : "Failed to load statistics.",
        }));
      }
    }

    void load();

    return () => {
      cancelled = true;
    };
  }, [refreshKey]);

  if (stats.loading) return <Loading label="Loading statistics…" />;
  if (stats.error && stats.tickets === null) {
    return <ErrorState message={stats.error} />;
  }

  const statusEntries = STATUSES.map((status) => ({
    status,
    count: stats.statusCounts[status] ?? 0,
  }));
  const priorityEntries = PRIORITIES.map((priority) => ({
    priority,
    count: stats.priorityCounts[priority] ?? 0,
  }));
  const maxStatus = Math.max(1, ...statusEntries.map((entry) => entry.count));
  const maxPriority = Math.max(
    1,
    ...priorityEntries.map((entry) => entry.count),
  );

  return (
    <div className="space-y-6">
      <div>
        <h1 className="text-2xl font-bold text-gray-900">Overview</h1>
        <p className="mt-1 text-sm text-gray-600">
          Real-time database statistics for tickets, users, and teams.
        </p>
        {stats.overdueError && (
          <p
            role="alert"
            className="mt-3 rounded-md border border-red-200 bg-red-50 p-3 text-sm text-red-800"
          >
            Could not load the overdue count: {stats.overdueError}
          </p>
        )}
      </div>

      <div className="grid grid-cols-2 gap-4 sm:grid-cols-3 lg:grid-cols-4">
        <StatCard label="Total tickets" value={stats.tickets ?? "—"} />
        <StatCard label="Total customers" value={stats.customers ?? "—"} />
        <StatCard label="Total staff" value={stats.staff ?? "—"} />
        <StatCard label="Total teams" value={stats.teams ?? "—"} />
        <StatCard label="Overdue tickets" value={stats.overdue ?? "—"} />
        {STATUSES.map((status) => (
          <StatCard
            key={status}
            label={`Tickets: ${status}`}
            value={stats.statusCounts[status] ?? 0}
          />
        ))}
      </div>

      <div className="grid grid-cols-1 gap-6 lg:grid-cols-2">
        <Card>
          <h2 className="text-base font-semibold text-gray-900">
            Tickets by status
          </h2>
          <ul className="mt-4 space-y-3">
            {statusEntries.map(({ status, count }) => (
              <li key={status}>
                <div className="flex items-center justify-between text-sm">
                  <span className="text-gray-700">{status}</span>
                  <span className="text-gray-900">{count}</span>
                </div>
                <div className="mt-1 h-2 w-full rounded-full bg-gray-100">
                  <div
                    className="h-2 rounded-full bg-blue-600"
                    style={{ width: `${(count / maxStatus) * 100}%` }}
                  />
                </div>
              </li>
            ))}
          </ul>
        </Card>

        <Card>
          <h2 className="text-base font-semibold text-gray-900">
            Tickets by priority
          </h2>
          <ul className="mt-4 space-y-3">
            {priorityEntries.map(({ priority, count }) => (
              <li key={priority}>
                <div className="flex items-center justify-between text-sm">
                  <span className="text-gray-700">{priority}</span>
                  <span className="text-gray-900">{count}</span>
                </div>
                <div className="mt-1 h-2 w-full rounded-full bg-gray-100">
                  <div
                    className="h-2 rounded-full bg-amber-500"
                    style={{ width: `${(count / maxPriority) * 100}%` }}
                  />
                </div>
              </li>
            ))}
          </ul>
        </Card>
      </div>

      <div className="flex justify-end">
        <button
          type="button"
          onClick={() => setRefreshKey((key) => key + 1)}
          className="rounded-md border border-gray-300 px-3 py-1.5 text-sm font-medium text-gray-700 hover:bg-gray-100"
        >
          Refresh
        </button>
      </div>
    </div>
  );
}

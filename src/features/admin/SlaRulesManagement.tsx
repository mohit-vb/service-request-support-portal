import { useEffect, useState, type FormEvent } from "react";
import { supabase } from "@/lib/supabase";
import { Button } from "@/components/ui/Button";
import { confirmAction } from "./adminList";
import {
  Card,
  Loading,
  ErrorState,
  EmptyState,
  ConfirmButton,
} from "./adminUi";

interface SlaRule {
  id: string;
  priority: string;
  first_response_minutes: number;
  resolution_minutes: number;
  is_active: boolean;
  created_at: string;
  updated_at: string;
}

const PRIORITIES = ["low", "normal", "high", "urgent"] as const;

function toMinutes(value: string): number | null {
  const parsed = Number(value);
  return Number.isFinite(parsed) && parsed > 0 ? Math.floor(parsed) : null;
}

export default function SlaRulesManagement() {
  const [rules, setRules] = useState<SlaRule[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [message, setMessage] = useState<string | null>(null);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);

  const [draftId, setDraftId] = useState<string | null>(null);
  const [draftFirst, setDraftFirst] = useState("");
  const [draftResolution, setDraftResolution] = useState("");
  const [draftActive, setDraftActive] = useState(true);
  const [draftError, setDraftError] = useState<string | null>(null);

  async function load() {
    setLoading(true);
    setError(null);
    try {
      const { data, error: fetchError } = await supabase
        .from("sla_rules")
        .select(
          "id, priority, first_response_minutes, resolution_minutes, is_active, created_at, updated_at",
        )
        .order("priority")
        .limit(200);
      if (fetchError) setError(fetchError.message);
      else setRules((data ?? []) as SlaRule[]);
    } catch (err) {
      setError(
        err instanceof Error ? err.message : "Failed to load SLA rules.",
      );
    } finally {
      setLoading(false);
    }
  }

  useEffect(() => {
    let active = true;
    (async () => {
      setLoading(true);
      setError(null);
      try {
        const { data, error: fetchError } = await supabase
          .from("sla_rules")
          .select(
            "id, priority, first_response_minutes, resolution_minutes, is_active, created_at, updated_at",
          )
          .order("priority")
          .limit(200);
        if (!active) return;
        if (fetchError) setError(fetchError.message);
        else setRules((data ?? []) as SlaRule[]);
      } catch (err) {
        if (active)
          setError(
            err instanceof Error ? err.message : "Failed to load SLA rules.",
          );
      } finally {
        if (active) setLoading(false);
      }
    })();
    return () => {
      active = false;
    };
  }, []);

  function startEdit(rule: SlaRule) {
    setDraftId(rule.id);
    setDraftFirst(String(rule.first_response_minutes));
    setDraftResolution(String(rule.resolution_minutes));
    setDraftActive(rule.is_active);
    setDraftError(null);
  }

  function cancelEdit() {
    setDraftId(null);
    setDraftFirst("");
    setDraftResolution("");
    setDraftActive(true);
    setDraftError(null);
  }

  async function handleSave(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!draftId) return;
    const first = toMinutes(draftFirst);
    const resolution = toMinutes(draftResolution);
    if (first === null || resolution === null) {
      setDraftError("Both values must be positive numbers (minutes).");
      return;
    }
    setDraftError(null);
    const { error: updateError } = await supabase
      .from("sla_rules")
      .update({
        first_response_minutes: first,
        resolution_minutes: resolution,
        is_active: draftActive,
      })
      .eq("id", draftId);
    if (updateError) return setErrorMsg(updateError.message);
    setMessage("SLA rule updated.");
    setErrorMsg(null);
    cancelEdit();
    await load();
  }

  async function handleDelete(rule: SlaRule) {
    if (!confirmAction(`Delete SLA rule for priority "${rule.priority}"?`))
      return;
    const { error } = await supabase
      .from("sla_rules")
      .delete()
      .eq("id", rule.id);
    if (error) return setErrorMsg(error.message);
    setMessage("SLA rule deleted.");
    setErrorMsg(null);
    if (draftId === rule.id) cancelEdit();
    await load();
  }

  if (loading) return <Loading label="Loading SLA rules…" />;
  if (error) return <ErrorState message={error} />;
  if (rules.length === 0) {
    return <EmptyState message="No SLA rules configured yet." />;
  }

  return (
    <div className="space-y-6">
      <Card>
        <h2 className="text-base font-semibold text-gray-900">SLA rules</h2>
        <p className="mt-1 text-sm text-gray-500">
          {rules.length} rule{rules.length === 1 ? "" : "s"} loaded. Priorities:
          {PRIORITIES.join(", ")}.
        </p>

        {draftId && (
          <form
            onSubmit={handleSave}
            className="mt-4 grid grid-cols-1 gap-3 sm:grid-cols-5"
          >
            <p className="text-sm font-medium text-gray-900 sm:col-span-1">
              Editing:{" "}
              {rules.find((rule) => rule.id === draftId)?.priority ?? "unknown"}
            </p>
            <label className="block text-sm">
              <span className="font-medium text-gray-700">
                First response (min) *
              </span>
              <input
                value={draftFirst}
                onChange={(event) => setDraftFirst(event.target.value)}
                inputMode="numeric"
                required
                className="mt-1 block w-full rounded-md border border-gray-300 px-3 py-2 text-gray-900"
              />
            </label>
            <label className="block text-sm">
              <span className="font-medium text-gray-700">
                Resolution (min) *
              </span>
              <input
                value={draftResolution}
                onChange={(event) => setDraftResolution(event.target.value)}
                inputMode="numeric"
                required
                className="mt-1 block w-full rounded-md border border-gray-300 px-3 py-2 text-gray-900"
              />
            </label>
            <label className="flex items-center gap-2 text-sm sm:col-span-1">
              <input
                type="checkbox"
                checked={draftActive}
                onChange={(event) => setDraftActive(event.target.checked)}
                className="mt-4 h-4 w-4 rounded border-gray-300"
              />
              Active
            </label>
            <div className="flex items-center gap-2 sm:col-span-2">
              <Button type="submit" className="py-1 px-3">
                Save
              </Button>
              <Button variant="outline" type="button" onClick={cancelEdit}>
                Cancel
              </Button>
            </div>
          </form>
        )}
        {draftError && (
          <p role="alert" className="mt-2 text-sm text-red-600">
            {draftError}
          </p>
        )}
        {message && (
          <p role="status" className="mt-2 text-sm text-green-700">
            {message}
          </p>
        )}
        {errorMsg && (
          <p role="alert" className="mt-2 text-sm text-red-600">
            {errorMsg}
          </p>
        )}
      </Card>

      <Card>
        <ul className="mt-3 divide-y divide-gray-200">
          {rules.map((rule) => (
            <li key={rule.id} className="py-3">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div>
                  <p className="font-medium text-gray-900">
                    {rule.priority}{" "}
                    <span
                      className={
                        rule.is_active ? "text-green-700" : "text-gray-500"
                      }
                    >
                      ({rule.is_active ? "active" : "inactive"})
                    </span>
                  </p>
                  <p className="text-sm text-gray-500">
                    First response: {rule.first_response_minutes}m · Resolution:{" "}
                    {rule.resolution_minutes}m
                  </p>
                </div>
                <div className="flex flex-wrap items-center gap-2">
                  <Button
                    variant="outline"
                    className="py-1 px-3"
                    onClick={() => startEdit(rule)}
                  >
                    Edit
                  </Button>
                  <ConfirmButton
                    destructive
                    onClick={() => void handleDelete(rule)}
                  >
                    Delete
                  </ConfirmButton>
                </div>
              </div>
            </li>
          ))}
        </ul>
      </Card>
    </div>
  );
}

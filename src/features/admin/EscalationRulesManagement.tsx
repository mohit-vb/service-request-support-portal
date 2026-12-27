import { useEffect, useState, type FormEvent } from "react";
import { supabase } from "@/lib/supabase";
import { Button } from "@/components/ui/Button";
import { confirmAction } from "./adminList";
import { Card, Loading, ErrorState, ConfirmButton } from "./adminUi";

interface EscalationRule {
  id: string;
  name: string;
  priority: string | null;
  minutes_before_escalation: number;
  escalate_to_team_id: string | null;
  is_active: boolean;
  created_at: string;
  updated_at: string;
}

interface Team {
  id: string;
  name: string;
}

const PRIORITIES = ["low", "normal", "high", "urgent"] as const;

export default function EscalationRulesManagement() {
  const [rules, setRules] = useState<EscalationRule[]>([]);
  const [teams, setTeams] = useState<Team[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [message, setMessage] = useState<string | null>(null);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);

  const emptyDraft = () => ({
    name: "",
    priority: "normal",
    minutesBeforeEscalation: "",
    targetTeamId: "",
    isActive: true,
  });
  const [draft, setDraft] = useState(emptyDraft);
  const [draftError, setDraftError] = useState<string | null>(null);
  const [editingId, setEditingId] = useState<string | null>(null);

  async function load() {
    setLoading(true);
    setError(null);
    try {
      const [rulesRes, teamsRes] = await Promise.all([
        supabase
          .from("escalation_rules")
          .select(
            "id, name, priority, minutes_before_escalation, escalate_to_team_id, is_active, created_at, updated_at",
          )
          .order("priority", { ascending: true, nullsFirst: false })
          .limit(200),
        supabase.from("teams").select("id, name").order("name").limit(200),
      ]);
      if (rulesRes.error) setError(rulesRes.error.message);
      if (teamsRes.error) setError(teamsRes.error.message);
      setRules((rulesRes.data ?? []) as EscalationRule[]);
      setTeams((teamsRes.data ?? []) as Team[]);
    } catch (err) {
      setError(
        err instanceof Error ? err.message : "Failed to load escalation rules.",
      );
    } finally {
      setLoading(false);
    }
  }

  useEffect(() => {
    void (async () => {
      await load();
    })();
  }, []);

  function refreshMessage(text: string) {
    setMessage(text);
    setErrorMsg(null);
  }
  function refreshError(text: string) {
    setErrorMsg(text);
    setMessage(null);
  }

  function startEdit(rule: EscalationRule) {
    setEditingId(rule.id);
    setDraft({
      name: rule.name,
      priority: rule.priority ?? "normal",
      minutesBeforeEscalation: String(rule.minutes_before_escalation),
      targetTeamId: rule.escalate_to_team_id ?? "",
      isActive: rule.is_active,
    });
    setDraftError(null);
  }

  function cancelEdit() {
    setEditingId(null);
    setDraft(emptyDraft());
    setDraftError(null);
  }

  async function handleSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!draft.name.trim()) {
      setDraftError("Rule name is required.");
      return;
    }
    const minutes = Number(draft.minutesBeforeEscalation);
    if (!Number.isFinite(minutes) || minutes <= 0) {
      setDraftError("Minutes before escalation must be a positive number.");
      return;
    }
    const payload = {
      name: draft.name.trim(),
      priority: draft.priority,
      minutes_before_escalation: Math.floor(minutes),
      escalate_to_team_id: draft.targetTeamId || null,
      is_active: draft.isActive,
    };
    const { error } = editingId
      ? await supabase
          .from("escalation_rules")
          .update(payload)
          .eq("id", editingId)
      : await supabase.from("escalation_rules").insert(payload);
    if (error) return refreshError(error.message);
    refreshMessage(
      editingId ? "Escalation rule updated." : "Escalation rule created.",
    );
    cancelEdit();
    await load();
  }

  async function handleToggle(rule: EscalationRule) {
    const { error } = await supabase
      .from("escalation_rules")
      .update({ is_active: !rule.is_active })
      .eq("id", rule.id);
    if (error) return refreshError(error.message);
    refreshMessage(
      `${rule.name} ${rule.is_active ? "deactivated" : "activated"}.`,
    );
    await load();
  }

  async function handleDelete(rule: EscalationRule) {
    if (!confirmAction(`Delete escalation rule "${rule.name}"?`)) return;
    const { error } = await supabase
      .from("escalation_rules")
      .delete()
      .eq("id", rule.id);
    if (error) return refreshError(error.message);
    refreshMessage("Escalation rule deleted.");
    if (editingId === rule.id) cancelEdit();
    await load();
  }

  const teamName = (id: string | null) =>
    id
      ? (teams.find((team) => team.id === id)?.name ?? "Unknown team")
      : "Unassigned";

  if (loading) return <Loading label="Loading escalation rules…" />;
  if (error) return <ErrorState message={error} />;

  return (
    <div className="space-y-6">
      <Card>
        <h2 className="text-base font-semibold text-gray-900">
          {editingId ? "Edit escalation rule" : "Create escalation rule"}
        </h2>
        <form
          onSubmit={handleSubmit}
          className="mt-3 grid grid-cols-1 gap-3 sm:grid-cols-6"
        >
          <label className="block text-sm sm:col-span-2">
            <span className="font-medium text-gray-700">Rule name *</span>
            <input
              value={draft.name}
              onChange={(event) =>
                setDraft((prev) => ({ ...prev, name: event.target.value }))
              }
              required
              className="mt-1 block w-full rounded-md border border-gray-300 px-3 py-2 text-gray-900"
            />
          </label>
          <label className="block text-sm">
            <span className="font-medium text-gray-700">Priority *</span>
            <select
              value={draft.priority}
              onChange={(event) =>
                setDraft((prev) => ({ ...prev, priority: event.target.value }))
              }
              required
              className="mt-1 block w-full rounded-md border border-gray-300 px-3 py-2 text-gray-900"
            >
              {PRIORITIES.map((priority) => (
                <option key={priority} value={priority}>
                  {priority}
                </option>
              ))}
            </select>
          </label>
          <label className="block text-sm">
            <span className="font-medium text-gray-700">
              Minutes before escalation *
            </span>
            <input
              value={draft.minutesBeforeEscalation}
              onChange={(event) =>
                setDraft((prev) => ({
                  ...prev,
                  minutesBeforeEscalation: event.target.value,
                }))
              }
              inputMode="numeric"
              required
              className="mt-1 block w-full rounded-md border border-gray-300 px-3 py-2 text-gray-900"
            />
          </label>
          <label className="block text-sm sm:col-span-2">
            <span className="font-medium text-gray-700">Target team</span>
            <select
              value={draft.targetTeamId}
              onChange={(event) =>
                setDraft((prev) => ({
                  ...prev,
                  targetTeamId: event.target.value,
                }))
              }
              className="mt-1 block w-full rounded-md border border-gray-300 px-3 py-2 text-gray-900"
            >
              <option value="">Unassigned</option>
              {teams.map((team) => (
                <option key={team.id} value={team.id}>
                  {team.name}
                </option>
              ))}
            </select>
          </label>
          <label className="flex items-center gap-2 text-sm sm:col-span-2">
            <input
              type="checkbox"
              checked={draft.isActive}
              onChange={(event) =>
                setDraft((prev) => ({
                  ...prev,
                  isActive: event.target.checked,
                }))
              }
              className="mt-4 h-4 w-4 rounded border-gray-300"
            />
            Active
          </label>
          <div className="flex items-center gap-2 sm:col-span-6">
            <Button type="submit" className="py-2 px-4">
              {editingId ? "Save changes" : "Create rule"}
            </Button>
            {editingId && (
              <Button variant="outline" type="button" onClick={cancelEdit}>
                Cancel
              </Button>
            )}
          </div>
        </form>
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
        <h2 className="text-base font-semibold text-gray-900">
          Escalation rules
        </h2>
        {rules.length === 0 ? (
          <p className="mt-2 text-sm text-gray-500">No escalation rules yet.</p>
        ) : (
          <ul className="mt-3 divide-y divide-gray-200">
            {rules.map((rule) => (
              <li key={rule.id} className="py-3">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div>
                    <p className="font-medium text-gray-900">
                      {rule.name}{" "}
                      <span
                        className={
                          rule.is_active ? "text-green-700" : "text-gray-500"
                        }
                      >
                        ({rule.is_active ? "active" : "inactive"})
                      </span>
                    </p>
                    <p className="text-sm text-gray-500">
                      Priority: {rule.priority ?? "unassigned"} · Escalate after{" "}
                      {rule.minutes_before_escalation}m · Target:{" "}
                      {teamName(rule.escalate_to_team_id)}
                    </p>
                  </div>
                  <div className="flex flex-wrap items-center gap-2">
                    <Button
                      variant="outline"
                      className="py-1 px-3"
                      onClick={() => void handleToggle(rule)}
                    >
                      {rule.is_active ? "Deactivate" : "Activate"}
                    </Button>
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
        )}
      </Card>
    </div>
  );
}

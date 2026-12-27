import { useEffect, useState, type FormEvent } from "react";
import { supabase } from "@/lib/supabase";
import type { Profile } from "@/types";
import { Button } from "@/components/ui/Button";
import { confirmAction } from "./adminList";
import {
  Card,
  Loading,
  ErrorState,
  EmptyState,
  ConfirmButton,
} from "./adminUi";

interface Team {
  id: string;
  name: string;
  description: string | null;
  created_at: string;
}

interface Member {
  id: string;
  team_id: string;
  user_id: string;
  created_at: string;
}

const PAGE_SIZE = 200;

export default function TeamsManagement() {
  const [teams, setTeams] = useState<Team[]>([]);
  const [members, setMembers] = useState<Member[]>([]);
  const [staffUsers, setStaffUsers] = useState<Profile[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [message, setMessage] = useState<string | null>(null);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);

  const [newName, setNewName] = useState("");
  const [newDescription, setNewDescription] = useState("");
  const [editingId, setEditingId] = useState<string | null>(null);
  const [editName, setEditName] = useState("");
  const [editDescription, setEditDescription] = useState("");

  const [addTeamUserId, setAddTeamUserId] = useState("");
  const [addTeamId, setAddTeamId] = useState("");

  useEffect(() => {
    let active = true;
    (async () => {
      setLoading(true);
      setError(null);
      try {
        const [teamsRes, membersRes, usersRes] = await Promise.all([
          supabase
            .from("teams")
            .select("id, name, description, created_at")
            .order("name")
            .limit(PAGE_SIZE),
          supabase
            .from("team_members")
            .select("id, team_id, user_id, created_at")
            .limit(PAGE_SIZE),
          supabase
            .from("profiles")
            .select("id, full_name, email, role")
            .order("created_at", { ascending: false })
            .limit(PAGE_SIZE),
        ]);
        if (!active) return;
        setTeams((teamsRes.data ?? []) as Team[]);
        setMembers((membersRes.data ?? []) as Member[]);
        setStaffUsers(
          (usersRes.data ?? []).filter(
            (u) => u.role === "staff" || u.role === "admin",
          ) as Profile[],
        );
        setError(
          teamsRes.error?.message ??
            membersRes.error?.message ??
            usersRes.error?.message ??
            null,
        );
      } catch (err) {
        if (active)
          setError(
            err instanceof Error ? err.message : "Failed to load teams.",
          );
      } finally {
        if (active) setLoading(false);
      }
    })();
    return () => {
      active = false;
    };
  }, []);

  const memberCounts = members.reduce<Record<string, number>>((acc, member) => {
    acc[member.team_id] = (acc[member.team_id] ?? 0) + 1;
    return acc;
  }, {});

  function refreshMessage(text: string) {
    setMessage(text);
    setErrorMsg(null);
  }
  function refreshError(text: string) {
    setErrorMsg(text);
    setMessage(null);
  }

  async function handleCreateTeam(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!newName.trim()) {
      refreshError("Team name is required.");
      return;
    }
    const { error } = await supabase.from("teams").insert({
      name: newName.trim(),
      description: newDescription.trim() || null,
    });
    if (error) return refreshError(error.message);
    setNewName("");
    setNewDescription("");
    refreshMessage("Team created.");
    await loadAll();
  }

  async function loadAll() {
    const [teamsRes, membersRes] = await Promise.all([
      supabase
        .from("teams")
        .select("id, name, description, created_at")
        .order("name")
        .limit(PAGE_SIZE),
      supabase
        .from("team_members")
        .select("id, team_id, user_id, created_at")
        .limit(PAGE_SIZE),
    ]);
    setTeams((teamsRes.data ?? []) as Team[]);
    setMembers((membersRes.data ?? []) as Member[]);
  }

  function startEdit(team: Team) {
    setEditingId(team.id);
    setEditName(team.name);
    setEditDescription(team.description ?? "");
  }

  async function handleUpdateTeam() {
    if (!editingId) return;
    if (!editName.trim()) {
      refreshError("Team name is required.");
      return;
    }
    const { error } = await supabase
      .from("teams")
      .update({
        name: editName.trim(),
        description: editDescription.trim() || null,
      })
      .eq("id", editingId);
    if (error) return refreshError(error.message);
    setEditingId(null);
    setEditName("");
    setEditDescription("");
    refreshMessage("Team updated.");
    await loadAll();
  }

  async function handleDeleteTeam(team: Team) {
    if (!confirmAction(`Delete team "${team.name}"? This cannot be undone.`))
      return;
    const { error } = await supabase.from("teams").delete().eq("id", team.id);
    if (error) return refreshError(error.message);
    refreshMessage("Team deleted.");
    await loadAll();
  }

  async function handleAddMember(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!addTeamId || !addTeamUserId) {
      refreshError("Select both a team and a staff member.");
      return;
    }
    const user = staffUsers.find((u) => u.id === addTeamUserId);
    if (!user) {
      refreshError("Selected user not found.");
      return;
    }
    if (user.role === "customer") {
      refreshError("Customers cannot be added to staff teams.");
      return;
    }
    const { error } = await supabase
      .from("team_members")
      .insert({ team_id: addTeamId, user_id: addTeamUserId });
    if (error) return refreshError(error.message);
    setAddTeamUserId("");
    setAddTeamId("");
    refreshMessage("Member added.");
    await loadAll();
  }

  if (loading) return <Loading label="Loading teams…" />;
  if (error) return <ErrorState message={error} />;
  if (teams.length === 0) {
    return <EmptyState message="No teams yet. Create your first team above." />;
  }

  return (
    <div className="space-y-6">
      <Card>
        <h2 className="text-base font-semibold text-gray-900">Create team</h2>
        <form
          onSubmit={handleCreateTeam}
          className="mt-3 grid grid-cols-1 gap-3 sm:grid-cols-2"
        >
          <label className="block text-sm">
            <span className="font-medium text-gray-700">Name *</span>
            <input
              value={newName}
              onChange={(event) => setNewName(event.target.value)}
              required
              className="mt-1 block w-full rounded-md border border-gray-300 px-3 py-2 text-gray-900"
            />
          </label>
          <label className="block text-sm">
            <span className="font-medium text-gray-700">Description</span>
            <input
              value={newDescription}
              onChange={(event) => setNewDescription(event.target.value)}
              className="mt-1 block w-full rounded-md border border-gray-300 px-3 py-2 text-gray-900"
            />
          </label>
          <div className="sm:col-span-2">
            <Button type="submit" className="py-2 px-4">
              Create team
            </Button>
          </div>
        </form>
        {message && (
          <p role="status" className="mt-3 text-sm text-green-700">
            {message}
          </p>
        )}
        {errorMsg && (
          <p role="alert" className="mt-3 text-sm text-red-600">
            {errorMsg}
          </p>
        )}
      </Card>

      <Card>
        <h2 className="text-base font-semibold text-gray-900">
          Add member to team
        </h2>
        <form
          onSubmit={handleAddMember}
          className="mt-3 grid grid-cols-1 gap-3 sm:grid-cols-2"
        >
          <label className="block text-sm">
            <span className="font-medium text-gray-700">Team</span>
            <select
              value={addTeamId}
              onChange={(event) => setAddTeamId(event.target.value)}
              required
              className="mt-1 block w-full rounded-md border border-gray-300 px-3 py-2 text-gray-900"
            >
              <option value="">Select team</option>
              {teams.map((team) => (
                <option key={team.id} value={team.id}>
                  {team.name}
                </option>
              ))}
            </select>
          </label>
          <label className="block text-sm">
            <span className="font-medium text-gray-700">Staff member</span>
            <select
              value={addTeamUserId}
              onChange={(event) => setAddTeamUserId(event.target.value)}
              required
              className="mt-1 block w-full rounded-md border border-gray-300 px-3 py-2 text-gray-900"
            >
              <option value="">Select staff member</option>
              {staffUsers.map((user) => (
                <option key={user.id} value={user.id}>
                  {user.full_name || user.email || user.id}
                </option>
              ))}
            </select>
          </label>
          <div className="sm:col-span-2">
            <Button type="submit" className="py-2 px-4">
              Add member
            </Button>
          </div>
        </form>
        {message && (
          <p role="status" className="mt-3 text-sm text-green-700">
            {message}
          </p>
        )}
        {errorMsg && (
          <p role="alert" className="mt-3 text-sm text-red-600">
            {errorMsg}
          </p>
        )}
      </Card>

      <Card>
        <h2 className="text-base font-semibold text-gray-900">Teams</h2>
        <p className="mt-1 text-sm text-gray-500">
          Teams have no active flag in the schema; activate/deactivate is not
          supported. Categories and SLA/escalation rules do support activation.
        </p>
        <ul className="mt-3 divide-y divide-gray-200">
          {teams.map((team) => (
            <li key={team.id} className="py-3">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div>
                  <p className="font-medium text-gray-900">{team.name}</p>
                  <p className="text-sm text-gray-500">
                    {memberCounts[team.id] ?? 0} member
                    {(memberCounts[team.id] ?? 0) === 1 ? "" : "s"}
                    {team.description ? ` · ${team.description}` : ""}
                  </p>
                </div>
                <div className="flex flex-wrap items-center gap-2">
                  <Button
                    variant="outline"
                    className="py-1 px-3"
                    onClick={() => startEdit(team)}
                  >
                    Edit
                  </Button>
                  <ConfirmButton
                    destructive
                    onClick={() => void handleDeleteTeam(team)}
                  >
                    Delete
                  </ConfirmButton>
                </div>
              </div>
              {editingId === team.id && (
                <form
                  onSubmit={(event) => {
                    event.preventDefault();
                    void handleUpdateTeam();
                  }}
                  className="mt-3 grid grid-cols-1 gap-2 sm:grid-cols-2"
                >
                  <input
                    value={editName}
                    onChange={(event) => setEditName(event.target.value)}
                    required
                    placeholder="Team name"
                    className="rounded-md border border-gray-300 px-3 py-2 text-sm"
                  />
                  <input
                    value={editDescription}
                    onChange={(event) => setEditDescription(event.target.value)}
                    placeholder="Description"
                    className="rounded-md border border-gray-300 px-3 py-2 text-sm"
                  />
                  <div className="flex gap-2 sm:col-span-2">
                    <Button type="submit">Save</Button>
                    <Button
                      variant="outline"
                      onClick={() => setEditingId(null)}
                    >
                      Cancel
                    </Button>
                  </div>
                </form>
              )}
            </li>
          ))}
        </ul>
      </Card>
    </div>
  );
}

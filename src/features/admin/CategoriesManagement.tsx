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

interface Category {
  id: string;
  name: string;
  description: string | null;
  is_active: boolean;
  created_at: string;
}

const PAGE_SIZE = 200;

export default function CategoriesManagement() {
  const [categories, setCategories] = useState<Category[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [message, setMessage] = useState<string | null>(null);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);

  const [name, setName] = useState("");
  const [description, setDescription] = useState("");
  const [isActive, setIsActive] = useState(true);

  const [editingId, setEditingId] = useState<string | null>(null);
  const [editName, setEditName] = useState("");
  const [editDescription, setEditDescription] = useState("");
  const [editActive, setEditActive] = useState(true);

  async function load() {
    setLoading(true);
    setError(null);
    try {
      const { data, error: fetchError } = await supabase
        .from("categories")
        .select("id, name, description, is_active, created_at")
        .order("name")
        .limit(PAGE_SIZE);
      if (fetchError) setError(fetchError.message);
      else setCategories((data ?? []) as Category[]);
    } catch (err) {
      setError(
        err instanceof Error ? err.message : "Failed to load categories.",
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
          .from("categories")
          .select("id, name, description, is_active, created_at")
          .order("name")
          .limit(PAGE_SIZE);
        if (!active) return;
        if (fetchError) setError(fetchError.message);
        else setCategories((data ?? []) as Category[]);
      } catch (err) {
        if (active)
          setError(
            err instanceof Error ? err.message : "Failed to load categories.",
          );
      } finally {
        if (active) setLoading(false);
      }
    })();
    return () => {
      active = false;
    };
  }, []);

  function refreshMessage(text: string) {
    setMessage(text);
    setErrorMsg(null);
  }
  function refreshError(text: string) {
    setErrorMsg(text);
    setMessage(null);
  }

  async function handleCreate(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!name.trim()) {
      refreshError("Category name is required.");
      return;
    }
    const { error: insertError } = await supabase.from("categories").insert({
      name: name.trim(),
      description: description.trim() || null,
      is_active: isActive,
    });
    if (insertError) {
      if (insertError.code === "23505") {
        return refreshError("A category with that name already exists.");
      }
      return refreshError(insertError.message);
    }
    setName("");
    setDescription("");
    setIsActive(true);
    refreshMessage("Category created.");
    await load();
  }

  function startEdit(category: Category) {
    setEditingId(category.id);
    setEditName(category.name);
    setEditDescription(category.description ?? "");
    setEditActive(category.is_active);
  }

  async function handleUpdate(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!editingId) return;
    if (!editName.trim()) {
      refreshError("Category name is required.");
      return;
    }
    const { error: updateError } = await supabase
      .from("categories")
      .update({
        name: editName.trim(),
        description: editDescription.trim() || null,
        is_active: editActive,
      })
      .eq("id", editingId);
    if (updateError) {
      if (updateError.code === "23505") {
        return refreshError("Another category already has that name.");
      }
      return refreshError(updateError.message);
    }
    setEditingId(null);
    setEditName("");
    setEditDescription("");
    setEditActive(true);
    refreshMessage("Category updated.");
    await load();
  }

  async function handleToggleActive(category: Category) {
    const { error } = await supabase
      .from("categories")
      .update({ is_active: !category.is_active })
      .eq("id", category.id);
    if (error) return refreshError(error.message);
    refreshMessage(
      `${category.name} ${category.is_active ? "deactivated" : "activated"}.`,
    );
    await load();
  }

  async function handleDelete(category: Category) {
    if (!confirmAction(`Delete category "${category.name}"?`)) return;
    const { error } = await supabase
      .from("categories")
      .delete()
      .eq("id", category.id);
    if (error) {
      return refreshError(
        `Could not delete category: ${error.message} (it may still be referenced by tickets).`,
      );
    }
    refreshMessage("Category deleted.");
    await load();
  }

  if (loading) return <Loading label="Loading categories…" />;
  if (error) return <ErrorState message={error} />;
  if (categories.length === 0) {
    return (
      <EmptyState message="No categories yet. Create your first category above." />
    );
  }

  return (
    <div className="space-y-6">
      <Card>
        <h2 className="text-base font-semibold text-gray-900">
          Create category
        </h2>
        <form
          onSubmit={handleCreate}
          className="mt-3 grid grid-cols-1 gap-3 sm:grid-cols-2"
        >
          <label className="block text-sm">
            <span className="font-medium text-gray-700">Name *</span>
            <input
              value={name}
              onChange={(event) => setName(event.target.value)}
              required
              className="mt-1 block w-full rounded-md border border-gray-300 px-3 py-2 text-gray-900"
            />
          </label>
          <label className="block text-sm">
            <span className="font-medium text-gray-700">Description</span>
            <input
              value={description}
              onChange={(event) => setDescription(event.target.value)}
              className="mt-1 block w-full rounded-md border border-gray-300 px-3 py-2 text-gray-900"
            />
          </label>
          <label className="flex items-center gap-2 text-sm sm:col-span-2">
            <input
              type="checkbox"
              checked={isActive}
              onChange={(event) => setIsActive(event.target.checked)}
              className="h-4 w-4 rounded border-gray-300"
            />
            <span>Active</span>
          </label>
          <div className="sm:col-span-2">
            <Button type="submit" className="py-2 px-3">
              Create category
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
        <h2 className="text-base font-semibold text-gray-900">Categories</h2>
        <ul className="mt-3 divide-y divide-gray-200">
          {categories.map((category) => (
            <li key={category.id} className="py-3">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div>
                  <p className="font-medium text-gray-900">
                    {category.name}{" "}
                    <span
                      className={
                        category.is_active ? "text-green-700" : "text-gray-500"
                      }
                    >
                      ({category.is_active ? "active" : "inactive"})
                    </span>
                  </p>
                  {category.description && (
                    <p className="text-sm text-gray-500">
                      {category.description}
                    </p>
                  )}
                </div>
                <div className="flex flex-wrap items-center gap-2">
                  <Button
                    variant="outline"
                    className="py-1 px-3"
                    onClick={() => void handleToggleActive(category)}
                  >
                    {category.is_active ? "Deactivate" : "Activate"}
                  </Button>
                  <Button
                    variant="outline"
                    className="py-1 px-3"
                    onClick={() => startEdit(category)}
                  >
                    Edit
                  </Button>
                  <ConfirmButton
                    destructive
                    onClick={() => void handleDelete(category)}
                  >
                    Delete
                  </ConfirmButton>
                </div>
              </div>
              {editingId === category.id && (
                <form
                  onSubmit={handleUpdate}
                  className="mt-3 grid grid-cols-1 gap-2 sm:grid-cols-2"
                >
                  <input
                    value={editName}
                    onChange={(event) => setEditName(event.target.value)}
                    required
                    placeholder="Name"
                    className="rounded-md border border-gray-300 px-3 py-2 text-sm"
                  />
                  <input
                    value={editDescription}
                    onChange={(event) => setEditDescription(event.target.value)}
                    placeholder="Description"
                    className="rounded-md border border-gray-300 px-3 py-2 text-sm"
                  />
                  <label className="flex items-center gap-2 text-sm sm:col-span-2">
                    <input
                      type="checkbox"
                      checked={editActive}
                      onChange={(event) => setEditActive(event.target.checked)}
                      className="h-4 w-4 rounded border-gray-300"
                    />
                    Active
                  </label>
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

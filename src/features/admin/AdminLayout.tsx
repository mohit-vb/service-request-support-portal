import { NavLink, Outlet } from "react-router";

const sections = [
  { to: "/admin", label: "Overview", end: true },
  { to: "/admin/users", label: "Users" },
  { to: "/admin/teams", label: "Teams" },
  { to: "/admin/categories", label: "Categories" },
  { to: "/admin/sla", label: "SLA Rules" },
  { to: "/admin/escalation", label: "Escalation Rules" },
  { to: "/admin/reports", label: "Reports" },
];

export default function AdminLayout() {
  return (
    <div className="space-y-6">
      <div>
        <h1 className="text-2xl font-bold text-gray-900">Admin Workspace</h1>
        <p className="mt-1 text-sm text-gray-600">
          Manage users, teams, categories, SLA and escalation rules, and review
          reports.
        </p>
      </div>

      <nav className="flex flex-wrap gap-1 border-b border-gray-200">
        {sections.map((section) => (
          <NavLink
            key={section.to}
            to={section.to}
            end={section.end}
            className={({ isActive }) =>
              `border-b-2 px-3 py-2 text-sm font-medium ${
                isActive
                  ? "border-blue-600 text-blue-700"
                  : "border-transparent text-gray-600 hover:text-gray-900"
              }`
            }
          >
            {section.label}
          </NavLink>
        ))}
      </nav>

      <Outlet />
    </div>
  );
}

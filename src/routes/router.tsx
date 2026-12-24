import { createBrowserRouter, createRoutesFromElements, Route } from 'react-router'
import AppLayout from '@/components/layout/AppLayout'
import Landing from '@/components/shared/Landing'
import { RequireRole } from '@/components/protected/RequireRole'
import Login from '@/features/auth/Login'
import Register from '@/features/auth/Register'
import CustomerDashboard from '@/features/dashboard/CustomerDashboard'
import TicketDetails from '@/features/tickets/TicketDetails'
import StaffDashboard from '@/features/staff/StaffDashboard'
import StaffTicketDetails from '@/features/staff/StaffTicketDetails'
import AdminLayout from '@/features/admin/AdminLayout'
import AdminDashboard from '@/features/admin/AdminDashboard'
import UsersManagement from '@/features/admin/UsersManagement'
import TeamsManagement from '@/features/admin/TeamsManagement'
import CategoriesManagement from '@/features/admin/CategoriesManagement'
import SlaRulesManagement from '@/features/admin/SlaRulesManagement'
import EscalationRulesManagement from '@/features/admin/EscalationRulesManagement'
import Reports from '@/features/admin/Reports'
import Notifications from '@/features/notifications/Notifications'

export const router = createBrowserRouter(
  createRoutesFromElements(
    <>
      <Route path="/" element={<Landing />} />
      <Route path="login" element={<Login />} />
      <Route path="register" element={<Register />} />
      <Route element={<AppLayout />}>
        <Route
          path="notifications"
          element={<Notifications />}
        />
        <Route
          path="customer"
          element={
            <RequireRole role="customer">
              <CustomerDashboard />
            </RequireRole>
          }
        />
        <Route
          path="customer/tickets/:ticketId"
          element={
            <RequireRole role="customer">
              <TicketDetails />
            </RequireRole>
          }
        />
        <Route
          path="staff"
          element={
            <RequireRole role="staff">
              <StaffDashboard />
            </RequireRole>
          }
        />
        <Route
          path="staff/tickets/:ticketId"
          element={
            <RequireRole role="staff">
              <StaffTicketDetails />
            </RequireRole>
          }
        />
        <Route
          path="admin"
          element={
            <RequireRole role="admin">
              <AdminLayout />
            </RequireRole>
          }
        >
          <Route index element={<AdminDashboard />} />
          <Route path="users" element={<UsersManagement />} />
          <Route path="teams" element={<TeamsManagement />} />
          <Route path="categories" element={<CategoriesManagement />} />
          <Route path="sla" element={<SlaRulesManagement />} />
          <Route path="escalation" element={<EscalationRulesManagement />} />
          <Route path="reports" element={<Reports />} />
        </Route>
      </Route>
    </>,
  ),
)

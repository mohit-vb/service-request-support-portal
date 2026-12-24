export type RouteParams = Record<string, string>

export interface NavItem {
  to: string
  label: string
}

export type UserRole = 'customer' | 'staff' | 'admin'

// Mirrors public.profiles (migration 1). The signup trigger (migration 2)
// always creates the row with role = 'customer'.
export interface Profile {
  id: string
  full_name: string | null
  email: string | null
  role: UserRole
  created_at: string
  updated_at: string
}

// Ticket details for the customer conversation page (public replies only).
export interface TicketDetail {
  id: string
  reference: string
  subject: string
  description: string
  priority: string
  status: string
  customer_id: string
  category_id: string
  created_at: string
  updated_at: string
}

export interface TicketReply {
  id: string
  message: string
  created_at: string
  author_id: string
}

export interface TicketAttachment {
  id: string
  ticket_id: string
  reply_id: string | null
  uploaded_by: string
  file_name: string
  mime_type: string
  file_size: number
  created_at: string
  storage_path: string
}

// Staff-facing ticket (queue / detail). Embedded relations may be null when RLS
// hides a related row (e.g. requester/team not readable for unassigned tickets).
export interface StaffTicket {
  id: string
  reference: string
  subject: string
  description: string
  priority: 'low' | 'normal' | 'high' | 'urgent'
  status:
    | 'new'
    | 'open'
    | 'in_progress'
    | 'waiting_for_customer'
    | 'waiting_for_staff'
    | 'resolved'
    | 'closed'
  customer_id: string
  category_id: string
  assigned_to: string | null
  team_id: string | null
  first_response_at: string | null
  first_response_due_at: string | null
  resolution_due_at: string | null
  created_at: string
  updated_at: string
  customer?: { full_name: string | null; email: string | null } | null
  assignee?: { full_name: string | null; email: string | null } | null
  categories?: { name: string } | null
  teams?: { name: string } | null
}

export interface StaffReply {
  id: string
  message: string
  created_at: string
  author_id: string | null
  is_internal_note: boolean
  profiles?: { full_name: string | null; email: string | null } | null
}

export interface Notification {
  id: string
  user_id: string
  ticket_id: string | null
  title: string
  message: string
  is_read: boolean
  created_at: string
}

export interface HistoryEntry {
  id: string
  action: string
  old_value: unknown | null
  new_value: unknown | null
  actor_id: string | null
  created_at: string
  profiles?: { full_name: string | null; email: string | null } | null
}

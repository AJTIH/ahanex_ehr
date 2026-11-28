"use client";

import { useMemo, useState } from "react";
import { Avatar, AvatarFallback } from "@/components/ui/avatar";
import { Badge } from "@/components/ui/badge";
import { Tabs, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { DataTable } from "@/components/common/data-table";
import { initials } from "@/lib/utils";
import { UserRowActions } from "./user-row-actions";

// Fixed locale + the campus timezone, so server and browser render identical text (no hydration mismatch).
const SIGN_IN_FORMAT = new Intl.DateTimeFormat("en-GB", {
  dateStyle: "medium",
  timeStyle: "short",
  timeZone: "Asia/Kolkata",
});

// One place decides which bucket an account is in, so the tabs, their counts and the badge never disagree.
function accountState(user) {
  if (user.status === "DISABLED") return "disabled";
  if (user.status === "LOCKED" || Number(user.is_locked)) return "locked";
  return "active";
}

const STATE_BADGE = {
  active: { label: "Active", className: "border-transparent bg-chart-2/15 text-chart-2" },
  locked: { label: "Locked", className: "border-transparent bg-chart-4/15 text-chart-4" },
  disabled: { label: "Disabled", className: "border-transparent bg-muted text-muted-foreground" },
};

function StatusBadge({ user }) {
  const { label, className } = STATE_BADGE[accountState(user)];
  return (
    <Badge variant="outline" className={className}>
      <span className="size-1.5 rounded-full bg-current" aria-hidden="true" />
      {label}
    </Badge>
  );
}

const MAX_ROLE_BADGES = 2;

function RoleBadges({ roles }) {
  const list = roles ? roles.split(", ").filter(Boolean) : [];
  if (list.length === 0) return <span className="text-muted-foreground">No role</span>;
  return (
    <div className="flex flex-wrap items-center gap-1">
      {list.slice(0, MAX_ROLE_BADGES).map((role) => (
        <Badge key={role} variant="secondary" className="font-normal">
          {role}
        </Badge>
      ))}
      {list.length > MAX_ROLE_BADGES && (
        <Badge variant="outline" className="font-normal" title={list.slice(MAX_ROLE_BADGES).join(", ")}>
          +{list.length - MAX_ROLE_BADGES}
        </Badge>
      )}
    </div>
  );
}

const TABS = [
  { value: "all", label: "All" },
  { value: "active", label: "Active" },
  { value: "locked", label: "Locked" },
  { value: "disabled", label: "Disabled" },
];

export function UsersTable({ items, canManage, canRevoke, currentUserId }) {
  const [tab, setTab] = useState("all");

  const counts = useMemo(() => {
    const result = { all: items.length, active: 0, locked: 0, disabled: 0 };
    for (const user of items) result[accountState(user)] += 1;
    return result;
  }, [items]);

  const data = useMemo(() => (tab === "all" ? items : items.filter((user) => accountState(user) === tab)), [items, tab]);

  const columns = [
    {
      accessorKey: "display_name",
      header: "User",
      cell: ({ row }) => (
        <div className="flex min-w-0 items-center gap-3">
          <Avatar className="size-9">
            <AvatarFallback className="bg-primary/10 text-xs font-semibold text-primary">
              {initials(row.original.display_name) || "?"}
            </AvatarFallback>
          </Avatar>
          <div className="flex min-w-0 flex-col leading-tight">
            <span className="truncate font-medium">{row.original.display_name}</span>
            <span className="truncate text-xs text-muted-foreground">{row.original.email || "No email"}</span>
          </div>
        </div>
      ),
    },
    {
      accessorKey: "username",
      header: "Username",
      meta: { hideBelow: "sm" },
      cell: ({ getValue }) => <span className="font-mono text-xs">{getValue()}</span>,
    },
    {
      accessorKey: "employee_no",
      header: "Employee",
      meta: { hideBelow: "md" },
      cell: ({ row }) =>
        row.original.person_id ? (
          row.original.employee_no ? <span className="font-mono text-xs" title="Linked employee (Emp No)">{row.original.employee_no}</span> : <span className="text-xs text-muted-foreground" title="Linked to a person with no employee record">Linked</span>
        ) : (
          <span className="text-muted-foreground">Not linked</span>
        ),
    },
    {
      accessorKey: "roles",
      header: "Roles",
      meta: { hideBelow: "md" },
      cell: ({ getValue }) => <RoleBadges roles={getValue()} />,
    },
    {
      id: "state",
      header: "Status",
      accessorFn: (user) => accountState(user),
      cell: ({ row }) => <StatusBadge user={row.original} />,
    },
    {
      accessorKey: "last_login_at",
      header: "Last sign-in",
      meta: { hideBelow: "lg" },
      cell: ({ getValue }) => (
        <span className="text-muted-foreground">{getValue() ? SIGN_IN_FORMAT.format(new Date(getValue())) : "Never"}</span>
      ),
    },
    {
      id: "actions",
      header: "",
      cell: ({ row }) => (
        <div className="flex justify-end">
          <UserRowActions
            user={row.original}
            canManage={canManage}
            canRevoke={canRevoke}
            isSelf={Number(row.original.id) === currentUserId}
          />
        </div>
      ),
    },
  ];

  return (
    <div className="flex flex-col gap-3">
      <Tabs value={tab} onValueChange={setTab}>
        <TabsList>
          {TABS.map(({ value, label }) => (
            <TabsTrigger key={value} value={value}>
              {label}
              <span className="ml-1.5 text-xs tabular-nums text-muted-foreground">{counts[value]}</span>
            </TabsTrigger>
          ))}
        </TabsList>
      </Tabs>

      <DataTable
        columns={columns}
        data={data}
        searchPlaceholder="Search users..."
        pageSize={10}
        emptyMessage={tab === "all" ? "No users yet." : `No ${tab} users.`}
      />
    </div>
  );
}

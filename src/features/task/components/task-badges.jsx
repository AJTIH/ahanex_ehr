import { CalendarDays, CircleCheck, Circle, CircleDashed, OctagonAlert } from "lucide-react";
import { cn } from "cn";
import { Avatar, AvatarFallback, AvatarGroup, AvatarGroupCount } from "@/components/ui/avatar";
import { Badge } from "@/components/ui/badge";
import { DUE_TONE_CLASS, dueLabel, dueTone } from "../lib/task-dates";
import { PROJECT_ACCENTS, PROJECT_HEALTH, TASK_PRIORITIES, TASK_STATUSES, lookup } from "../constants/task-constants";
import { PEOPLE_BY_ID, PROJECTS_BY_ID, TODAY } from "../data/sample-task-data";

// Small presentational pieces shared by every Task screen. No state, so they render on the server or the client.

export function PersonAvatar({ personId, size = "default", className }) {
  const person = PEOPLE_BY_ID[personId];
  if (!person) {
    return (
      <Avatar size={size} className={cn("border border-dashed bg-transparent", className)} aria-label="Unassigned">
        <AvatarFallback className="bg-transparent text-muted-foreground">
          <CircleDashed className="size-3.5" />
        </AvatarFallback>
      </Avatar>
    );
  }
  return (
    <Avatar size={size} className={className} title={person.name}>
      <AvatarFallback className="bg-primary/15 text-[10px] font-semibold text-primary">{person.initials}</AvatarFallback>
    </Avatar>
  );
}

export function PersonName({ personId, className }) {
  const person = PEOPLE_BY_ID[personId];
  return <span className={cn("truncate", !person && "text-muted-foreground", className)}>{person?.name ?? "Unassigned"}</span>;
}

export function AvatarStack({ personIds, max = 3 }) {
  const shown = personIds.slice(0, max);
  const extra = personIds.length - shown.length;
  return (
    <AvatarGroup>
      {shown.map((id) => (
        <PersonAvatar key={id} personId={id} size="sm" />
      ))}
      {extra > 0 && <AvatarGroupCount>+{extra}</AvatarGroupCount>}
    </AvatarGroup>
  );
}

export function StatusDot({ status, className }) {
  const meta = lookup(TASK_STATUSES, status);
  return <span className={cn("inline-block size-2 shrink-0 rounded-full", meta.dot, className)} aria-hidden />;
}

export function StatusLabel({ status }) {
  const meta = lookup(TASK_STATUSES, status);
  return (
    <span className="inline-flex items-center gap-1.5 text-xs">
      <StatusDot status={status} />
      {meta.label}
    </span>
  );
}

// The little tick/circle in front of a task title.
export function StatusIcon({ status, className }) {
  if (status === "DONE") return <CircleCheck className={cn("size-4 shrink-0 text-chart-2", className)} aria-label="Done" />;
  if (status === "BLOCKED") return <OctagonAlert className={cn("size-4 shrink-0 text-destructive", className)} aria-label="Blocked" />;
  if (status === "IN_PROGRESS") return <Circle className={cn("size-4 shrink-0 text-chart-1", className)} aria-label="In progress" />;
  return <Circle className={cn("size-4 shrink-0 text-muted-foreground", className)} aria-label="To do" />;
}

export function PriorityBadge({ priority }) {
  const meta = lookup(TASK_PRIORITIES, priority);
  return <Badge variant="ghost" className={cn("hover:bg-transparent", meta.badge)}>{meta.label}</Badge>;
}

export function LabelChip({ children }) {
  return <Badge variant="secondary">{children}</Badge>;
}

export function HealthBadge({ health }) {
  const meta = lookup(PROJECT_HEALTH, health);
  return (
    <span className="inline-flex items-center gap-1.5 rounded-full border px-2 py-0.5 text-xs">
      <span className={cn("size-2 rounded-full", meta.dot)} aria-hidden />
      {meta.label}
    </span>
  );
}

export function DueDate({ iso, done = false, className }) {
  if (!iso) return <span className={cn("text-xs text-muted-foreground", className)}>No date</span>;
  const tone = dueTone(iso, TODAY, done);
  return (
    <span className={cn("inline-flex items-center gap-1 text-xs whitespace-nowrap", DUE_TONE_CLASS[tone], className)}>
      <CalendarDays className="size-3" aria-hidden />
      {dueLabel(iso, TODAY)}
    </span>
  );
}

export function ProjectDot({ projectId, className }) {
  const project = PROJECTS_BY_ID[projectId];
  const accent = PROJECT_ACCENTS[project?.accent ?? 1];
  return <span className={cn("inline-block size-2.5 shrink-0 rounded-[3px]", accent.bar, className)} aria-hidden />;
}

export function ProjectChip({ projectId }) {
  const project = PROJECTS_BY_ID[projectId];
  if (!project) return null;
  return (
    <span className="inline-flex max-w-full items-center gap-1.5 text-xs text-muted-foreground">
      <ProjectDot projectId={projectId} />
      <span className="truncate">{project.name}</span>
    </span>
  );
}

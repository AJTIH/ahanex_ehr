import Link from "next/link";
import { cn } from "cn";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Progress } from "@/components/ui/progress";
import { PROJECT_ACCENTS } from "../constants/task-constants";
import { PEOPLE_BY_ID, TODAY, tasksForProject } from "../data/sample-task-data";
import { diffDays, formatDay } from "../lib/task-dates";
import { AvatarStack, HealthBadge } from "./task-badges";

// One project as a card: colour bar, department, health, progress, people and the next deadline.
export function ProjectCard({ project }) {
  const accent = PROJECT_ACCENTS[project.accent];
  const open = tasksForProject(project.id).filter((t) => t.status !== "DONE");
  const dueSoon = open.filter((t) => t.due && diffDays(TODAY, t.due) >= 0 && diffDays(TODAY, t.due) <= 7).length;

  return (
    <Link href={`/task/projects/${project.id}`} className="group rounded-xl outline-none focus-visible:ring-3 focus-visible:ring-ring/50">
      <Card className="h-full transition-shadow group-hover:shadow-md">
        <div className={cn("-mt-4 h-1.5 w-full", accent.bar)} aria-hidden />
        <CardHeader className="gap-1">
          <p className="text-xs text-muted-foreground">
            {project.department} · {project.kind}
          </p>
          <CardTitle className="leading-snug">{project.name}</CardTitle>
        </CardHeader>
        <CardContent className="flex flex-col gap-3">
          <div className="flex items-center justify-between gap-2">
            <HealthBadge health={project.health} />
            <span className="text-xs text-muted-foreground">Due {formatDay(project.due)}</span>
          </div>
          <div className="flex items-center gap-2">
            <Progress value={project.progress} className="h-1.5" />
            <span className="w-9 text-right text-xs text-muted-foreground tabular-nums">{project.progress}%</span>
          </div>
          <div className="flex items-center justify-between gap-2">
            <AvatarStack personIds={project.memberIds} />
            <span className="text-xs text-muted-foreground">
              {open.length} open{dueSoon > 0 ? ` · ${dueSoon} due soon` : ""} · {PEOPLE_BY_ID[project.ownerId]?.name.split(" ")[0]}
            </span>
          </div>
        </CardContent>
      </Card>
    </Link>
  );
}

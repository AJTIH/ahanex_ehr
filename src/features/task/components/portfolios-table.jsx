"use client";

import { useState } from "react";
import { ChevronRight } from "lucide-react";
import Link from "next/link";
import { cn } from "cn";
import { Progress } from "@/components/ui/progress";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { PROJECTS_BY_ID, PEOPLE_BY_ID } from "../data/sample-task-data";
import { PROJECT_HEALTH } from "../constants/task-constants";
import { formatDay } from "../lib/task-dates";
import { HealthBadge, PersonAvatar, ProjectDot } from "./task-badges";

// Worst health across a portfolio's projects, so one red project is not averaged away.
const SEVERITY = ["OFF_TRACK", "AT_RISK", "ON_HOLD", "ON_TRACK"];
const worstHealth = (projects) => SEVERITY.find((code) => projects.some((p) => p.health === code)) ?? PROJECT_HEALTH[0].code;

// Portfolios: rows that expand to show their projects (like the Asana portfolio list).
export function PortfoliosTable({ portfolios }) {
  const [open, setOpen] = useState(() => new Set(portfolios.map((p) => p.id)));

  function toggle(id) {
    setOpen((current) => {
      const next = new Set(current);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });
  }

  return (
    <div className="overflow-x-auto rounded-lg border">
      <Table>
        <TableHeader>
          <TableRow className="hover:bg-transparent">
            <TableHead>Name</TableHead>
            <TableHead>Status</TableHead>
            <TableHead className="min-w-40">Task progress</TableHead>
            <TableHead>Due</TableHead>
            <TableHead>Owner</TableHead>
          </TableRow>
        </TableHeader>
        <TableBody>
          {portfolios.flatMap((portfolio) => {
            const projects = portfolio.projectIds.map((id) => PROJECTS_BY_ID[id]).filter(Boolean);
            const progress = Math.round(projects.reduce((sum, p) => sum + p.progress, 0) / Math.max(projects.length, 1));
            const latest = projects.map((p) => p.due).sort().at(-1);
            const isOpen = open.has(portfolio.id);
            const owner = PEOPLE_BY_ID[portfolio.ownerId];
            return [
              <TableRow key={portfolio.id} className="bg-muted/30 font-medium">
                <TableCell>
                  <button type="button" onClick={() => toggle(portfolio.id)} aria-expanded={isOpen} className="flex cursor-pointer items-center gap-2">
                    <ChevronRight className={cn("size-4 transition-transform", isOpen && "rotate-90")} aria-hidden />
                    {portfolio.name}
                    <span className="text-xs font-normal text-muted-foreground">{projects.length} projects</span>
                  </button>
                </TableCell>
                <TableCell>
                  <HealthBadge health={worstHealth(projects)} />
                </TableCell>
                <TableCell>
                  <div className="flex items-center gap-2">
                    <Progress value={progress} className="h-1.5" />
                    <span className="w-9 text-right text-xs tabular-nums">{progress}%</span>
                  </div>
                </TableCell>
                <TableCell className="text-sm">{formatDay(latest)}</TableCell>
                <TableCell>
                  <span className="inline-flex items-center gap-2 text-sm">
                    <PersonAvatar personId={portfolio.ownerId} size="sm" />
                    {owner?.name}
                  </span>
                </TableCell>
              </TableRow>,
              ...(isOpen
                ? projects.map((project) => (
                    <TableRow key={`${portfolio.id}-${project.id}`}>
                      <TableCell className="pl-10">
                        <Link href={`/task/projects/${project.id}`} className="inline-flex items-center gap-2 hover:underline">
                          <ProjectDot projectId={project.id} />
                          {project.name}
                        </Link>
                      </TableCell>
                      <TableCell>
                        <HealthBadge health={project.health} />
                      </TableCell>
                      <TableCell>
                        <div className="flex items-center gap-2">
                          <Progress value={project.progress} className="h-1.5" />
                          <span className="w-9 text-right text-xs tabular-nums">{project.progress}%</span>
                        </div>
                      </TableCell>
                      <TableCell className="text-sm">{formatDay(project.due)}</TableCell>
                      <TableCell>
                        <span className="inline-flex items-center gap-2 text-sm">
                          <PersonAvatar personId={project.ownerId} size="sm" />
                          {PEOPLE_BY_ID[project.ownerId]?.name}
                        </span>
                      </TableCell>
                    </TableRow>
                  ))
                : []),
            ];
          })}
        </TableBody>
      </Table>
    </div>
  );
}

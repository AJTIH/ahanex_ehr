import Link from "next/link";
import { FolderPlus, Plus } from "lucide-react";
import { Button } from "@/components/ui/button";
import { PROJECTS } from "../data/sample-task-data";
import { ProjectCard } from "../components/project-card";
import { TaskPageHeader } from "../components/task-page-header";

export const metadata = { title: "Projects — CHAMS" };

export default function ProjectsPage() {
  return (
    <div className="flex flex-col gap-5">
      <TaskPageHeader
        title="Projects"
        description="Larger efforts with many tasks — accreditations, upgrades, audits, request queues."
        actions={
          <Button asChild>
            <Link href="/task/projects/new">
              <Plus />
              New project
            </Link>
          </Button>
        }
      />
      <div className="grid gap-4 sm:grid-cols-2 xl:grid-cols-3">
        <Link
          href="/task/projects/new"
          className="flex min-h-40 flex-col items-center justify-center gap-2 rounded-xl border border-dashed text-sm text-muted-foreground transition-colors hover:bg-muted/50 hover:text-foreground"
        >
          <FolderPlus className="size-6" />
          Create project
        </Link>
        {PROJECTS.map((project) => (
          <ProjectCard key={project.id} project={project} />
        ))}
      </div>
    </div>
  );
}

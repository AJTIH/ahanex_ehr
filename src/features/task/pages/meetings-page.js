import { CalendarDays, MapPin, Plus } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { MEETINGS, MEETING_RECAPS, PROJECTS_BY_ID, WEEKLY_PLAN } from "../data/sample-task-data";
import { formatDay } from "../lib/task-dates";
import { AvatarStack } from "../components/task-badges";
import { TaskPageHeader } from "../components/task-page-header";

export const metadata = { title: "Meetings — CHAMS" };

export default function MeetingsPage() {
  return (
    <div className="flex flex-col gap-5">
      <TaskPageHeader
        title="Meetings & weekly planning"
        description="Plan the week, run the meeting, and turn action items into tasks."
        actions={
          <Button type="button" variant="outline" disabled title="Meeting scheduling arrives with the task engine">
            <Plus />
            Schedule meeting
          </Button>
        }
      />

      <Card>
        <CardHeader>
          <CardTitle>Upcoming meetings</CardTitle>
          <CardDescription>Next meetings you organise or attend.</CardDescription>
        </CardHeader>
        <CardContent>
          <ul className="grid gap-3 md:grid-cols-2">
            {MEETINGS.map((meeting) => (
              <li key={meeting.id} className="flex flex-col gap-2 rounded-lg border p-3">
                <div className="flex items-start justify-between gap-2">
                  <span className="text-sm font-medium">{meeting.title}</span>
                  <span className="shrink-0 rounded-md bg-muted px-1.5 py-0.5 text-xs tabular-nums">{formatDay(meeting.date)}</span>
                </div>
                <div className="flex flex-wrap items-center gap-x-3 gap-y-1 text-xs text-muted-foreground">
                  <span className="inline-flex items-center gap-1">
                    <CalendarDays className="size-3" aria-hidden />
                    {meeting.time}
                  </span>
                  <span className="inline-flex items-center gap-1">
                    <MapPin className="size-3" aria-hidden />
                    {meeting.location}
                  </span>
                </div>
                <div className="flex items-center justify-between gap-2">
                  <AvatarStack personIds={meeting.attendeeIds} />
                  <span className="text-xs text-muted-foreground">
                    {meeting.projectId ? PROJECTS_BY_ID[meeting.projectId]?.name : "General"}
                    {meeting.actionItems > 0 ? ` · ${meeting.actionItems} action items` : ""}
                  </span>
                </div>
              </li>
            ))}
          </ul>
        </CardContent>
      </Card>

      <Card>
        <CardHeader>
          <CardTitle>Weekly planning</CardTitle>
          <CardDescription>The plan for the week, day by day.</CardDescription>
        </CardHeader>
        <CardContent className="grid gap-3 sm:grid-cols-2 lg:grid-cols-5">
          {WEEKLY_PLAN.map((day) => (
            <section key={day.day} className="flex flex-col gap-2 rounded-lg bg-muted/40 p-3">
              <h3 className="text-sm font-semibold">{day.day}</h3>
              <ul className="flex flex-col gap-1.5 text-sm text-muted-foreground">
                {day.items.map((item) => (
                  <li key={item}>{item}</li>
                ))}
              </ul>
            </section>
          ))}
        </CardContent>
      </Card>

      <Card>
        <CardHeader>
          <CardTitle>Recaps</CardTitle>
          <CardDescription>Notes and action items from past meetings.</CardDescription>
        </CardHeader>
        <CardContent>
          <div className="overflow-x-auto rounded-lg border">
            <Table>
              <TableHeader>
                <TableRow className="hover:bg-transparent">
                  <TableHead>Name</TableHead>
                  <TableHead>Date</TableHead>
                  <TableHead>Participants</TableHead>
                  <TableHead className="max-md:hidden">Connected work</TableHead>
                  <TableHead className="max-md:hidden">Access</TableHead>
                </TableRow>
              </TableHeader>
              <TableBody>
                {MEETING_RECAPS.map((recap) => (
                  <TableRow key={recap.id}>
                    <TableCell className="font-medium">{recap.title}</TableCell>
                    <TableCell className="tabular-nums">{formatDay(recap.date)}</TableCell>
                    <TableCell>
                      <AvatarStack personIds={recap.attendeeIds} />
                    </TableCell>
                    <TableCell className="max-md:hidden">{recap.connected}</TableCell>
                    <TableCell className="max-md:hidden">{recap.access}</TableCell>
                  </TableRow>
                ))}
              </TableBody>
            </Table>
          </div>
        </CardContent>
      </Card>
    </div>
  );
}

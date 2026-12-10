"use client";

import { useState } from "react";
import { Pencil, Plus } from "lucide-react";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { StationDialog } from "./station-dialog";

// Nursing stations: every station (inactive too) with its department and rooms, with Add and Edit. `rights`: { canAdd, canEdit }.
export function StationMaster({ stations, departments, freeRooms, rights }) {
  const [adding, setAdding] = useState(false);
  const [editing, setEditing] = useState(null);
  return (
    <div className="flex flex-col gap-3">
      {rights.canAdd && (
        <div>
          <Button type="button" onClick={() => setAdding(true)}>
            <Plus /> Add station
          </Button>
        </div>
      )}
      <Table>
        <TableHeader>
          <TableRow>
            <TableHead>Code</TableHead>
            <TableHead>Name</TableHead>
            <TableHead>Department</TableHead>
            <TableHead>Rooms</TableHead>
            <TableHead>Status</TableHead>
            <TableHead className="w-12" />
          </TableRow>
        </TableHeader>
        <TableBody>
          {stations.length === 0 && (
            <TableRow>
              <TableCell colSpan={6} className="py-8 text-center text-muted-foreground">
                No nursing stations yet.
              </TableCell>
            </TableRow>
          )}
          {stations.map((s) => (
            <TableRow key={s.id} className={s.isActive ? undefined : "text-muted-foreground"}>
              <TableCell className="font-mono">{s.code}</TableCell>
              <TableCell>{s.name}</TableCell>
              <TableCell>
                {s.departmentName} {s.isStockable && <Badge variant="outline">Stockable</Badge>}
              </TableCell>
              <TableCell title={s.rooms.map((r) => `${r.floorName} / ${r.roomName}`).join(", ")}>{s.rooms.length}</TableCell>
              <TableCell>{s.isActive ? "In use" : <Badge variant="outline">Not in use</Badge>}</TableCell>
              <TableCell>
                {rights.canEdit && (
                  <Button type="button" variant="ghost" size="icon-sm" aria-label={`Edit station ${s.code}`} onClick={() => setEditing(s)}>
                    <Pencil />
                  </Button>
                )}
              </TableCell>
            </TableRow>
          ))}
        </TableBody>
      </Table>
      {adding && <StationDialog station={null} departments={departments} freeRooms={freeRooms} onClose={() => setAdding(false)} />}
      {editing && <StationDialog station={editing} departments={departments} freeRooms={freeRooms} onClose={() => setEditing(null)} />}
    </div>
  );
}

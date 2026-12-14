"use client";

import { useEffect, useState } from "react";
import { useRouter } from "next/navigation";
import { unwrapAction } from "@/lib/action-result";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { searchServiceAdmissionsAction } from "../actions/ip-service-actions";
import { paths } from "../constants/service-constants";

// The admitted patients, searched as the desk types. Picking one opens Add service entry for them.
export function AdmissionListDialog({ canAdd, onClose }) {
  const router = useRouter();
  const [text, setText] = useState("");
  const [result, setResult] = useState({ rows: null, error: null });

  useEffect(() => {
    let cancelled = false;
    const timer = setTimeout(async () => {
      try {
        const rows = await unwrapAction(searchServiceAdmissionsAction(text));
        if (!cancelled) setResult({ rows, error: null });
      } catch (error) {
        if (!cancelled) setResult({ rows: [], error: error?.message ?? "The list could not be read." });
      }
    }, 300);
    return () => {
      cancelled = true;
      clearTimeout(timer);
    };
  }, [text]);

  return (
    <Dialog open onOpenChange={(open) => !open && onClose()}>
      <DialogContent className="max-h-[92svh] overflow-y-auto sm:max-w-4xl">
        <DialogHeader>
          <DialogTitle>IP admission list</DialogTitle>
          <DialogDescription>Patients now admitted. Search by IP number, UHID, name, mobile, address, ward, room or bed.</DialogDescription>
        </DialogHeader>
        <Input autoFocus aria-label="Search the admissions" placeholder="Search" autoComplete="off" maxLength={60} value={text} onChange={(e) => setText(e.target.value)} />
        {result.error && <p role="alert" className="text-sm text-destructive">{result.error}</p>}
        <Table>
          <TableHeader>
            <TableRow>
              <TableHead>IP no</TableHead>
              <TableHead>Patient</TableHead>
              <TableHead>Mobile</TableHead>
              <TableHead>Ward / bed</TableHead>
              <TableHead>Address</TableHead>
              <TableHead className="w-24" />
            </TableRow>
          </TableHeader>
          <TableBody>
            {(result.rows === null || result.rows.length === 0) && (
              <TableRow>
                <TableCell colSpan={6} className="py-6 text-center text-muted-foreground">{result.rows === null ? "Loading..." : "No admitted patient matches."}</TableCell>
              </TableRow>
            )}
            {result.rows?.map((a) => (
              <TableRow key={a.id}>
                <TableCell className="font-mono">{a.ipNo}</TableCell>
                <TableCell>
                  {a.patientName}
                  <span className="block font-mono text-xs text-muted-foreground">{a.uhid}</span>
                </TableCell>
                <TableCell className="tabular-nums">{a.mobileNo ?? "—"}</TableCell>
                <TableCell>{a.ward ?? "—"}</TableCell>
                <TableCell className="max-w-56 text-xs whitespace-normal">{a.address ?? "—"}</TableCell>
                <TableCell className="text-right">
                  <Button type="button" size="sm" onClick={() => { onClose(); router.push(paths.patient(a.ipNo)); }}>{canAdd ? "Select" : "Open"}</Button>
                </TableCell>
              </TableRow>
            ))}
          </TableBody>
        </Table>
      </DialogContent>
    </Dialog>
  );
}

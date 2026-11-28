"use client";

import { Printer } from "lucide-react";
import { Button } from "@/components/ui/button";

// Opens the browser's print dialog for the current page. What prints is decided by the print styles (globals.css "@media print":
// the sidebar and the top bar are left out; anything marked `print:hidden` too). Nothing is sent to the server.
export function PrintButton({ label = "Print", ...props }) {
  return (
    <Button type="button" variant="outline" size="sm" onClick={() => window.print()} {...props}>
      <Printer />
      {label}
    </Button>
  );
}

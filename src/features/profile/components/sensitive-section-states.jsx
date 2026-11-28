"use client";

import { Lock, TriangleAlert } from "lucide-react";
import { Alert, AlertDescription } from "@/components/ui/alert";
import { ProfileSection } from "./profile-section";

export const RESTRICTED_MESSAGE = "Restricted — ask an administrator for sensitive-data access";
export const UNAVAILABLE_MESSAGE = "Sensitive details are unavailable right now. Ask an administrator.";

// What the Statutory and Bank cards show instead of their fields. Nothing else is rendered: no inputs, no buttons, no last-four text.
export function SensitiveSectionState({ id, title, unavailable = false }) {
  return (
    <ProfileSection id={id} title={title} readOnly>
      <Alert variant={unavailable ? "destructive" : "default"} className="items-center bg-muted/30">
        {unavailable ? <TriangleAlert /> : <Lock />}
        <AlertDescription>{unavailable ? UNAVAILABLE_MESSAGE : RESTRICTED_MESSAGE}</AlertDescription>
      </Alert>
    </ProfileSection>
  );
}

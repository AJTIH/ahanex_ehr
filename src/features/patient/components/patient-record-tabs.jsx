"use client";

import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";

// The tabs of the patient record. The panels are built on the server and passed in, so this only switches between them.
// `allergyCount` puts the number on the Allergies & history tab.
export function PatientRecordTabs({ overview, contacts, clinical, visits, allergyCount = 0, defaultTab = "overview" }) {
  return (
    <Tabs defaultValue={defaultTab}>
      <TabsList>
        <TabsTrigger value="overview">Overview</TabsTrigger>
        <TabsTrigger value="contacts">Contacts &amp; address</TabsTrigger>
        <TabsTrigger value="clinical">Allergies &amp; history{allergyCount > 0 ? ` (${allergyCount})` : ""}</TabsTrigger>
        <TabsTrigger value="visits">Visits</TabsTrigger>
      </TabsList>
      <TabsContent value="overview">{overview}</TabsContent>
      <TabsContent value="contacts">{contacts}</TabsContent>
      <TabsContent value="clinical">{clinical}</TabsContent>
      <TabsContent value="visits">{visits}</TabsContent>
    </Tabs>
  );
}

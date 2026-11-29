import { ModuleLanding } from "@/features/modules/components/module-landing";

export const metadata = { title: "Clinic — Ahanex" };

export default function ClinicPage() {
  return <ModuleLanding moduleKey="clinic" phase="Patient registration is the first screen to arrive; the rest follow in later plans." />;
}

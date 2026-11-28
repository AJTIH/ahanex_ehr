import { MasterInfoDialog } from "@/components/common/master-info-dialog";

export function SeniorityLevelInfoDialog() {
  return (
    <MasterInfoDialog
      title="Seniority levels"
      whatIsIt="A ranked list that says how senior a designation is: Staff, Senior staff, Supervisor, Assistant Manager, Manager and so on. Each level has a rank number; a higher rank is more senior, and no two levels share a rank."
      whatItsFor="Each designation can be given one level. A rule such as 'everyone at Assistant Manager level or above' then means every designation whose level has a rank of 40 or more. A designation with no level counts as not senior. The starting ranks step by 10, so a level such as Deputy Manager (45) can be added between two others later."
      example={<pre className="font-mono text-xs leading-relaxed">{"Staff              10\nSenior staff       20\nSupervisor         30\nAssistant Manager  40   <- 'Assistant Manager or above' starts here\nManager            50\nHead               70"}</pre>}
    />
  );
}

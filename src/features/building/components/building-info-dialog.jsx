import { MasterInfoDialog } from "@/components/common/master-info-dialog";

export function BuildingInfoDialog() {
  return (
    <MasterInfoDialog
      title="Buildings"
      whatIsIt="A building of the campus, such as the Main Hospital Block or the Administration Block. A building can be given to the organization that owns it, and it holds floors, which hold rooms."
      whatItsFor="Assets, tickets, maintenance and documents will point at a room, and a room is found through its floor and building. The code is generated automatically and never changes. A building is deactivated, not deleted, so records that point to it keep their history."
      example={
        <pre className="font-mono text-xs leading-relaxed">
          {"BLD0001  Main Hospital Block   (Main Hospital)\nBLD0002  Administration Block  (not assigned)"}
        </pre>
      }
    />
  );
}

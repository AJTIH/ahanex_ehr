import { MasterInfoDialog } from "@/components/common/master-info-dialog";

export function RoomInfoDialog() {
  return (
    <MasterInfoDialog
      title="Rooms"
      whatIsIt="A room, ward or other space on a floor, such as Reception, Ward A or Operation Theatre 1. Each room belongs to one floor of one building."
      whatItsFor="Assets, tickets, maintenance and documents will point at a room to say where something is. The code is generated automatically and never changes. A room is deactivated, not deleted, so records that point to it keep their history."
      example={
        <pre className="font-mono text-xs leading-relaxed">
          {"RM0001  Reception            (Main Hospital Block · Ground Floor)\nRM0003  Ward A               (Main Hospital Block · First Floor)"}
        </pre>
      }
    />
  );
}

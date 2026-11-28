import { MasterInfoDialog } from "@/components/common/master-info-dialog";

export function FloorInfoDialog() {
  return (
    <MasterInfoDialog
      title="Floors"
      whatIsIt="One floor of a building, such as the Ground Floor, the First Floor or Basement 1. Each floor belongs to one building and holds rooms."
      whatItsFor="The level number (0 is ground, negative is a basement) keeps floors in order. The code is generated automatically and never changes. A floor is deactivated, not deleted, so records that point to it keep their history."
      example={
        <pre className="font-mono text-xs leading-relaxed">
          {"FLR0001  Ground Floor  (level 0)\nFLR0002  First Floor   (level 1)\nFLR0009  Basement 1    (level -1)"}
        </pre>
      }
    />
  );
}

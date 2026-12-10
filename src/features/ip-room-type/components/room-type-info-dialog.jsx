import { MasterInfoDialog } from "@/components/common/master-info-dialog";

export function RoomTypeInfoDialog() {
  return (
    <MasterInfoDialog
      title="Room types"
      whatIsIt="A kind of room or bed, such as General ward, A/C Deluxe or ICU. Every bed has one room type. A room type carries a rate for each charge head: the room rent itself, nursing service, support care and so on."
      whatItsFor="When a patient lies in a bed, room rent charges one line per head per day (or part of a day) at the rates of the bed's room type. Each head is a procedure category, so the part bill and the final bill group the money under the same headings. A new rate starts from a date; earlier charges are never changed."
      example={
        <pre className="text-xs leading-relaxed">{`ICU — A/C Deluxe
  Room rent       3000.00 / day   125.00 / hour
  Nursing service  700.00 / day     0.00 / hour
  Support care       0.00`}</pre>
      }
    />
  );
}

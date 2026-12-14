# IP Admission list (Daily Service Entry)

Status: approved and built (2026-12-11).

## Intent
One place for the desk: find an admitted patient, then see or enter everything of the day for them.

## List (IP → Daily Service Entry → Admission list, `/ip/admission-list`)
Admitted patients, newest first, 25 a page. Filters: patient name / IP no / UHID, ward (the room of the patient's bed), consultant doctor. A row opens the patient.

## Patient (`/ip/admission-list/[id]?tab=`)
Top: a full-width header with the patient (name, age/sex, IP number, UHID, ward/bed, consulting doctor, admission date, mobile). Below it: the items on the left with a Bill summary card under them (IP.BILL.VIEW; gross includes returned medicines so that gross - return - discount + tax = net; IP charges have no tax yet), the chosen item on the right.

| Item | Right side |
| --- | --- |
| Service entry | the Service entry grid and earlier entries (enter, discount, cancel, slip) |
| Visit entry | the Visit entry form, earlier visits and summary |
| Investigation billed | view only: tests done and charged |
| Pharmacy bills | view only: pharmacy IP issues, returns separately, net = total less returns. Counter / prescription sales are not included |
| Room rent | rent lines and total, with "Calculate rent" on top and an edit-rate button on each line (cancel and replace, with a reason); discount, cancel and add-ons stay on the Room rent screen |
| Surgery entry | surgeries with their four charges and the total, "Add surgery", cancel as a whole. Surgeries come from the Surgery master (Settings → IP settings); each charge above 0 is a service line (`surgery_id`) |

## Access
Menu and pages: `IP.SERVICE.ACCESS` + `IP.SERVICE.VIEW`. Each item also needs its own page and view rights. No new permissions or tables.

## Approaches considered for Surgery entry
1. "Coming soon" (**chosen**). 2. Enter like services from surgery procedure categories (needs a database change). 3. A surgery module (needs rules from the business).

## Direct billing (decided 2026-12-11)
The Investigation order, Medicine order and Medication chart screens are removed. Investigations and medicines are billed directly ("Add" button) from the
sidebar screens Investigation billing and Pharmacy bills (by patient number) and from the same tabs of Admission list; Surgery entry has a sidebar screen too.
A test is billed in one step (IP.INVEST.ORDER.ADD + COLLECT.ADD), saved as COLLECTED; discharge treats it as done, only a test still ORDERED blocks it.
No result is recorded, so the discharge summary has no new investigation results or medicine list from orders. The order, dose and result service methods and tables remain.

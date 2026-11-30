// The permission catalogue: the ONE place that lists every permission and how the role editor groups it.
// - PERMISSIONS: what exists (code = MENU.ACTION, the DB `module` column, the description). database/seed.js loads this list,
//   so adding a permission here is all it takes for a fresh database; an existing one also needs a migration that grants it
//   to the roles that should hold it (see 0014 / 0017 for the pattern).
// - PERMISSION_MODULES: module -> menu tree the role editor shows (titles match src/constants/nav.js).
// Pure data and helpers; the only import is the HR lookup-master config (also pure data), so the seed script (plain Node),
// the role editor and the tests can all use it.
//
// Vocabulary: Access = may open the menu (nav link + page); View = read its records; Add / Edit = create / change;
// Run = start a job or process. Anything else (Manage, Revoke) is a named, specific right. Access never replaces the
// service-level checks (View / Add / Edit): those still guard every operation on the server.

import { HR_MASTERS } from "../features/hr-master/constants/hr-masters.js";

// The four rights of each HR lookup master (HR.SALUTATION.ACCESS ... HR.STAFF_GROUP.EDIT), worded as in migration 0042.
const hrMasterPermissions = Object.values(HR_MASTERS).flatMap((master) => {
  const plural = master.title.toLowerCase();
  return [
    {code: `${master.permission}.ACCESS`, module: "HR", description: `Open the ${master.title} menu`},
    {code: `${master.permission}.VIEW`, module: "HR", description: `View ${plural}`},
    {code: `${master.permission}.ADD`, module: "HR", description: `Create ${plural}`},
    {code: `${master.permission}.EDIT`, module: "HR", description: `Edit and deactivate ${plural}`},
  ];
});

export const PERMISSIONS = [
  // Module gates (open the module's landing page and sidebar)
  {code: "CAMPUS.ACCESS", module: "MODULE", description: "Open the Campus Management module"},
  {code: "HR.ACCESS", module: "MODULE", description: "Open the HRM module"},
  {code: "BIS.ACCESS", module: "MODULE", description: "Open the BIS module"},
  {code: "DOC.ACCESS", module: "MODULE", description: "Open the Doc module"},
  {code: "SETTINGS.ACCESS", module: "MODULE", description: "Open the Settings module"},
  {code: "TASK.ACCESS", module: "MODULE", description: "Open the Task module"},
  {code: "CLINIC.ACCESS", module: "MODULE", description: "Open the Clinic module"},

  {code: "DASHBOARD.VIEW", module: "DASHBOARD", description: "View the dashboard"},

  // Settings menus
  {code: "USER.ACCESS", module: "USER", description: "Open the Users menu"},
  {code: "USER.VIEW", module: "USER", description: "View users"},
  {code: "USER.ADD", module: "USER", description: "Create users"},
  {code: "USER.EDIT", module: "USER", description: "Edit, lock, disable and reset users"},
  {code: "ROLE.ACCESS", module: "ROLE", description: "Open the Roles menu"},
  {code: "ROLE.VIEW", module: "ROLE", description: "View roles and permissions"},
  {code: "ROLE.ADD", module: "ROLE", description: "Create roles"},
  {code: "ROLE.EDIT", module: "ROLE", description: "Edit roles, their permissions and user assignments"},
  {code: "AUDIT.ACCESS", module: "AUDIT", description: "Open the Audit trail menu"},
  {code: "AUDIT.VIEW", module: "AUDIT", description: "View the audit trail"},
  {code: "SESSION.ACCESS", module: "AUTH", description: "Open the Active sessions menu"},
  {code: "SESSION.VIEW", module: "AUTH", description: "View everyone's active sessions"},
  {code: "SESSION.REVOKE", module: "AUTH", description: "Revoke other users' sessions"},
  {code: "REVIEW.ACCESS", module: "REVIEW", description: "Open the Access review menu"},
  {code: "REVIEW.VIEW", module: "REVIEW", description: "View who holds which role, where"},
  {code: "FILE.ACCESS", module: "FILE", description: "Open the File storage menu"},
  {code: "FILE.MANAGE", module: "FILE", description: "Check the file storage and upload, open or delete its test files"},

  // Settings -> Security (Document unlock time) and Doc -> Document rights (per-user rights, grants)
  {code: "SECURITY.ACCESS", module: "SETTINGS", description: "Open the Security menu"},
  {code: "SECURITY.MANAGE", module: "SETTINGS", description: "Change the Document unlock time"},
  {code: "DOC.RIGHTS.ACCESS", module: "DOC", description: "Open the Document rights menu"},
  {code: "DOC.RIGHTS.MANAGE", module: "DOC", description: "Set each user's view, print, download and send rights and grant one-time or time-limited access to secure documents"},

  // Organisation masters (Settings & Master). Departments are deactivated, never deleted, so there is no Delete right.
  {code: "DEPARTMENT.ACCESS", module: "ORG", description: "Open the Departments menu"},
  {code: "DEPARTMENT.VIEW", module: "ORG", description: "View departments"},
  {code: "DEPARTMENT.ADD", module: "ORG", description: "Create departments"},
  {code: "DEPARTMENT.EDIT", module: "ORG", description: "Edit, move and deactivate departments"},
  {code: "DEPARTMENT_APPROVER.ACCESS", module: "ORG", description: "Open the Department heads and incharges page"},
  {code: "APPROVAL_INBOX.ACCESS", module: "APPROVAL", description: "Open the Approvals inbox (the requests waiting for the user)"},
  {code: "APPROVAL_WORKFLOW.ACCESS", module: "APPROVAL", description: "Open the Approval workflows menu"},
  {code: "APPROVAL_DELEGATION.ACCESS", module: "APPROVAL", description: "Open the Approval delegations menu"},
  {code: "APPROVAL_DELEGATION.VIEW", module: "APPROVAL", description: "View the user's own approval delegations"},
  {code: "APPROVAL_DELEGATION.ADD", module: "APPROVAL", description: "Hand the user's own approvals to someone else for a period"},
  {code: "APPROVAL_DELEGATION.EDIT", module: "APPROVAL", description: "View, create and end approval delegations of any user"},
  {code: "APPROVAL_REASSIGN.ACCESS", module: "APPROVAL", description: "Open the Approvals needing an approver menu"},
  {code: "APPROVAL_REASSIGN.VIEW", module: "APPROVAL", description: "View requests held because nobody could approve a stage"},
  {code: "APPROVAL_REASSIGN.EDIT", module: "APPROVAL", description: "Name the approvers of a held stage"},
  {code: "APPROVAL_EXECUTION.ACCESS", module: "APPROVAL", description: "Open the Approval failures menu"},
  {code: "APPROVAL_EXECUTION.VIEW", module: "APPROVAL", description: "View approved documents whose action did not finish"},
  {code: "APPROVAL_EXECUTION.EDIT", module: "APPROVAL", description: "Run a failed approved action again"},
  {code: "APPROVAL_SIGNATURE.ACCESS", module: "APPROVAL", description: "Open the Approval signatures menu"},
  {code: "APPROVAL_SIGNATURE.VIEW", module: "APPROVAL", description: "View the approvers' signature images"},
  {code: "APPROVAL_SIGNATURE.EDIT", module: "APPROVAL", description: "Upload and replace an approver's signature"},
  {code: "APPROVAL_DASHBOARD.ACCESS", module: "APPROVAL", description: "Open the Approval dashboard menu"},
  {code: "APPROVAL_DASHBOARD.VIEW", module: "APPROVAL", description: "View the approval dashboard"},
  {code: "APPROVAL_WORKFLOW.VIEW", module: "APPROVAL", description: "View approval workflows and their versions"},
  {code: "APPROVAL_WORKFLOW.ADD", module: "APPROVAL", description: "Create approval workflows"},
  {code: "APPROVAL_WORKFLOW.EDIT", module: "APPROVAL", description: "Edit (save a new version of), switch on and switch off approval workflows"},
  {code: "APPROVAL_WORKFLOW.PUBLISH", module: "APPROVAL", description: "Publish an approval workflow version (make it the version in force)"},
  {code: "DESIGNATION.ACCESS", module: "ORG", description: "Open the Designations menu"},
  {code: "DESIGNATION.VIEW", module: "ORG", description: "View designations"},
  {code: "DESIGNATION.ADD", module: "ORG", description: "Create designations"},
  {code: "DESIGNATION.EDIT", module: "ORG", description: "Edit and deactivate designations"},
  // The campus and its organizations are fixed by the business: no Add, no Delete. CAMPUS_PROFILE (not CAMPUS) so it does not open the Campus Management module.
  {code: "ORGANIZATION.ACCESS", module: "ORG", description: "Open the Organizations menu"},
  {code: "ORGANIZATION.VIEW", module: "ORG", description: "View organizations"},
  {code: "ORGANIZATION.EDIT", module: "ORG", description: "Edit and deactivate organizations"},
  // Locations: campus -> building -> floor -> room. Deactivated, never deleted, so no Delete right.
  {code: "BUILDING.ACCESS", module: "ORG", description: "Open the Buildings menu"},
  {code: "BUILDING.VIEW", module: "ORG", description: "View buildings"},
  {code: "BUILDING.ADD", module: "ORG", description: "Create buildings"},
  {code: "BUILDING.EDIT", module: "ORG", description: "Edit and deactivate buildings"},
  {code: "FLOOR.ACCESS", module: "ORG", description: "Open the Floors menu"},
  {code: "FLOOR.VIEW", module: "ORG", description: "View floors"},
  {code: "FLOOR.ADD", module: "ORG", description: "Create floors"},
  {code: "FLOOR.EDIT", module: "ORG", description: "Edit and deactivate floors"},
  {code: "ROOM.ACCESS", module: "ORG", description: "Open the Rooms menu"},
  {code: "ROOM.VIEW", module: "ORG", description: "View rooms"},
  {code: "ROOM.ADD", module: "ORG", description: "Create rooms"},
  {code: "ROOM.EDIT", module: "ORG", description: "Edit and deactivate rooms"},
  {code: "CAMPUS_PROFILE.ACCESS", module: "ORG", description: "Open the Campus menu"},
  {code: "CAMPUS_PROFILE.VIEW", module: "ORG", description: "View the campus details"},
  {code: "CAMPUS_PROFILE.EDIT", module: "ORG", description: "Edit the campus name and time zone"},

  // The minimal employee list (M6a): no sensitive fields. Scope-aware by organization and department.
  {code: "HR.EMPLOYEE.ACCESS", module: "HR", description: "Open the Employees menu"},
  {code: "HR.EMPLOYEE.VIEW", module: "HR", description: "View employees: name, number, organization, department and designation"},
  {code: "HR.EMPLOYEE.ADD", module: "HR", description: "Add employees"},
  {code: "HR.EMPLOYEE.EDIT", module: "HR", description: "Edit employees, change their department, designation or organization and mark them as left"},

  // Earn types and pay heads (the pay masters): no amounts, so ordinary campus-wide settings rights. The employee's pay lines are sensitive (PAYROLL.*).
  {code: "HR.EARNTYPE.ACCESS", module: "HR", description: "Open the Earn types menu"},
  {code: "HR.EARNTYPE.VIEW", module: "HR", description: "View earn types"},
  {code: "HR.EARNTYPE.ADD", module: "HR", description: "Create earn types"},
  {code: "HR.EARNTYPE.EDIT", module: "HR", description: "Edit and deactivate earn types"},
  {code: "HR.PAYHEAD.ACCESS", module: "HR", description: "Open the Pay heads menu"},
  {code: "HR.PAYHEAD.VIEW", module: "HR", description: "View pay heads and their statutory treatment"},
  {code: "HR.PAYHEAD.ADD", module: "HR", description: "Create pay heads"},
  {code: "HR.PAYHEAD.EDIT", module: "HR", description: "Edit and deactivate pay heads"},
  {code: "HR.WAGE.ACCESS", module: "HR", description: "Open the Wages menu (the list holds no amounts; pay lines need the PAYROLL rights and the sensitive-data switch)"},
  {code: "HR.PAYROLL.ACCESS", module: "HR", description: "Open the Payroll menu (Payroll generation); amounts need PAYROLL.VIEW and the sensitive-data switch"},

  // The HR lookup masters (Wave 1): 18 lists x Access / View / Add / Edit, campus-wide, given to the Super Administrator and Administrator.
  ...hrMasterPermissions,

  // Wave 2: employment categories, policy settings, renewals (EDIT = Approve and issue next term) and probation.
  {code: "HR.CATEGORY.ACCESS", module: "HR", description: "Open the Employment categories menu"},
  {code: "HR.CATEGORY.VIEW", module: "HR", description: "View employment categories"},
  {code: "HR.CATEGORY.ADD", module: "HR", description: "Create employment categories"},
  {code: "HR.CATEGORY.EDIT", module: "HR", description: "Edit and deactivate employment categories"},
  {code: "HR.SENIORITY.ACCESS", module: "HR", description: "Open the Seniority levels menu"},
  {code: "HR.SENIORITY.VIEW", module: "HR", description: "View seniority levels"},
  {code: "HR.SENIORITY.ADD", module: "HR", description: "Create seniority levels"},
  {code: "HR.SENIORITY.EDIT", module: "HR", description: "Edit and deactivate seniority levels"},
  {code: "HR.POLICY.ACCESS", module: "HR", description: "Open the HR policy settings menu"},
  {code: "HR.POLICY.VIEW", module: "HR", description: "View the HR policy settings"},
  {code: "HR.POLICY.EDIT", module: "HR", description: "Change the HR policy settings (re-engagement gap, probation days, renewal window)"},
  {code: "HR.RENEWAL.ACCESS", module: "HR", description: "Open the Renewals menu"},
  {code: "HR.RENEWAL.VIEW", module: "HR", description: "View the terms due for renewal or conversion"},
  {code: "HR.RENEWAL.EDIT", module: "HR", description: "Approve and issue the next term (renewal or conversion) of an employee"},
  {code: "HR.PROBATION.ACCESS", module: "HR", description: "Open the Probation confirmation menu"},
  {code: "HR.PROBATION.VIEW", module: "HR", description: "View an employee's probation"},
  {code: "HR.PROBATION.EDIT", module: "HR", description: "Record probation reviews, extend probation and confirm an employee"},

  // Leave and attendance masters: leave types (with entitlements), shifts (with the department matrix) and holidays.
  {code: "HR.LEAVETYPE.ACCESS", module: "HR", description: "Open the Leave types menu"},
  {code: "HR.LEAVETYPE.VIEW", module: "HR", description: "View leave types and their entitlements"},
  {code: "HR.LEAVETYPE.ADD", module: "HR", description: "Create leave types"},
  {code: "HR.LEAVETYPE.EDIT", module: "HR", description: "Edit and deactivate leave types and change their entitlements"},
  {code: "HR.LEAVE.ACCESS", module: "HR", description: "Open the Leave balances menu"},
  {code: "HR.LEAVE.VIEW", module: "HR", description: "View leave balances and the ledger in scope"},
  {code: "HR.LEAVE.PROCESS", module: "HR", description: "Run leave credit processing"},
  {code: "HR.LEAVE.ADJUST", module: "HR", description: "Post opening balances, adjustments, carry-forward and lapse"},
  {code: "HR.LEAVE.APPLY", module: "HR", description: "Apply for leave on behalf of an employee in scope"},
  {code: "HR.LEAVE.CANCEL", module: "HR", description: "Cancel an approved leave after it has started"},
  {code: "HR.MYLEAVE.ACCESS", module: "HR", description: "Open My leave, apply for your own leave and see your applications"},
  {code: "HR.ROSTER.ACCESS", module: "HR", description: "Open the Duty roster menu"},
  {code: "HR.ROSTER.VIEW", module: "HR", description: "View duty rosters in your data scope"},
  {code: "HR.ROSTER.EDIT", module: "HR", description: "Plan and change the duty plan in your data scope (draft, and before the month locks)"},
  {code: "HR.ROSTER.PUBLISH", module: "HR", description: "Publish a department's monthly roster"},
  {code: "HR.PUNCHSYNC.ACCESS", module: "HR", description: "Open the Punch sync menu"},
  {code: "HR.PUNCHSYNC.VIEW", module: "HR", description: "See the punch sync status, devices and runs"},
  {code: "HR.PUNCHSYNC.EDIT", module: "HR", description: "Change the punch sync settings and which devices count for attendance"},
  {code: "HR.ATTENDRULE.ACCESS", module: "HR", description: "Open the Attendance rules menu"},
  {code: "HR.ATTENDRULE.VIEW", module: "HR", description: "View the late and early attendance rules"},
  {code: "HR.ATTENDRULE.ADD", module: "HR", description: "Create attendance rules"},
  {code: "HR.ATTENDRULE.EDIT", module: "HR", description: "Change and switch off attendance rules"},
  {code: "HR.MYATTEND.ACCESS", module: "HR", description: "Open My attendance, your own punches and attendance"},
  {code: "HR.ATTENDREPORT.ACCESS", module: "HR", description: "Open the Attendance report menu"},
  {code: "HR.ATTENDREPORT.VIEW", module: "HR", description: "View the attendance of the employees of an organization or department"},
  {code: "HR.SHIFT.ACCESS", module: "HR", description: "Open the Shifts menu"},
  {code: "HR.SHIFT.VIEW", module: "HR", description: "View shifts and the departments allowed to use them"},
  {code: "HR.SHIFT.ADD", module: "HR", description: "Create shifts"},
  {code: "HR.SHIFT.EDIT", module: "HR", description: "Edit and deactivate shifts and change the departments allowed to use them"},
  {code: "HR.HOLIDAY.ACCESS", module: "HR", description: "Open the Holidays menu"},
  {code: "HR.HOLIDAY.VIEW", module: "HR", description: "View holidays"},
  {code: "HR.HOLIDAY.ADD", module: "HR", description: "Create holidays"},
  {code: "HR.HOLIDAY.EDIT", module: "HR", description: "Edit and deactivate holidays"},

  // Employee profile page (Plan 1): personal, contact, languages and verification sections.
  {code: "HR.PROFILE.ACCESS", module: "HR", description: "Open the Employee profile page"},
  {code: "HR.PROFILE.VIEW", module: "HR", description: "View an employee's profile (personal, contact, languages, verification)"},
  {code: "HR.PROFILE.EDIT", module: "HR", description: "Edit an employee's profile sections"},
  {code: "HR.COMPLETION.ACCESS", module: "HR", description: "Open the Profile completion settings menu"},
  {code: "HR.COMPLETION.VIEW", module: "HR", description: "View which profile fields count toward completion"},
  {code: "HR.COMPLETION.EDIT", module: "HR", description: "Choose which profile fields count toward profile completion"},
  {code: "HR.VERIFY.ACCESS", module: "HR", description: "Open the Profile verification menu"},
  {code: "HR.VERIFY.VIEW", module: "HR", description: "See the profile verification lists (inside your data scope)"},
  {code: "HR.VERIFY_L1.EDIT", module: "HR", description: "Verify an employee profile at Level 1 (mandatory fields complete)"},
  {code: "HR.VERIFY_L2.EDIT", module: "HR", description: "Verify an employee profile at Level 2 (full profile complete)"},
  {code: "HR.PROFILE.DOCUMENT", module: "HR", description: "View and upload an employee's profile documents (certificates, letters, photo); ID proofs also need sensitive-data access"},

  // Sensitive employee data: needs the role's permission AND the user's "Allow sensitive-data access" switch (src/lib/auth/sensitive.js)
  {code: "HR.SENSITIVE.VIEW", module: "HR", description: "View sensitive employee data: bank details, government IDs, medical and disciplinary records"},
  {code: "PAYROLL.VIEW", module: "PAYROLL", description: "View salary and payroll amounts"},
  {code: "PAYROLL.EDIT", module: "PAYROLL", description: "Add, change, end, void and copy employee pay lines (sensitive: also needs the sensitive-data switch; grant it together with PAYROLL.VIEW)"},
  {code: "PAYROLL.RUN", module: "PAYROLL", description: "Start and cancel a payroll run for an organization and month, and exclude or include an employee in it"},
  {code: "PAYROLL.FINALISE", module: "PAYROLL", description: "Finalise a payroll run (kept separate from PAYROLL.RUN so the person who starts need not be the one who closes)"},

  // Documents: the record, its versions and files. Archived, never deleted, so no Delete right.
  {code: "DOC.DOCUMENT.ACCESS", module: "DOC", description: "Open the Documents menu"},
  {code: "DOC.DOCUMENT.VIEW", module: "DOC", description: "View documents and open their files"},
  {code: "DOC.DOCUMENT.ADD", module: "DOC", description: "Upload documents and add new versions"},
  {code: "DOC.DOCUMENT.EDIT", module: "DOC", description: "Edit document details and custodians, archive and restore documents"},
  {code: "DOC.DOCUMENT.SECURE", module: "DOC", description: "Open secure documents"},

  // Doc masters: how a document is classified. Deactivated, never deleted, so no Delete right.
  {code: "DOC.CATEGORY.ACCESS", module: "DOC", description: "Open the Document categories menu"},
  {code: "DOC.CATEGORY.VIEW", module: "DOC", description: "View document categories"},
  {code: "DOC.CATEGORY.ADD", module: "DOC", description: "Create document categories, sub categories and nested categories"},
  {code: "DOC.CATEGORY.EDIT", module: "DOC", description: "Rename, reorder and deactivate document categories"},
  {code: "DOC.ENTITY.ACCESS", module: "DOC", description: "Open the Trusts and companies menu"},
  {code: "DOC.ENTITY.VIEW", module: "DOC", description: "View trusts and companies"},
  {code: "DOC.ENTITY.ADD", module: "DOC", description: "Create trusts and companies"},
  {code: "DOC.ENTITY.EDIT", module: "DOC", description: "Edit and deactivate trusts and companies"},
  {code: "DOC.STREAM.ACCESS", module: "DOC", description: "Open the Document streams menu"},
  {code: "DOC.STREAM.VIEW", module: "DOC", description: "View document streams"},
  {code: "DOC.STREAM.ADD", module: "DOC", description: "Create document streams"},
  {code: "DOC.STREAM.EDIT", module: "DOC", description: "Edit and deactivate document streams"},
  {code: "DOC.GROUP.ACCESS", module: "DOC", description: "Open the Document groups menu"},
  {code: "DOC.GROUP.VIEW", module: "DOC", description: "View document groups"},
  {code: "DOC.GROUP.ADD", module: "DOC", description: "Create document groups"},
  {code: "DOC.GROUP.EDIT", module: "DOC", description: "Edit and deactivate document groups"},

  // Clinic menus: patient registration (plan-patient-registration.md). Clinical details, photo and deactivation are
  // separate rights so reception can register a patient without touching allergies or medical history.
  {code: "PATIENT.ACCESS", module: "PATIENT", description: "Open the Patients list page"},
  {code: "PATIENT.REGISTER.ACCESS", module: "PATIENT", description: "Open the Register patient page"},
  {code: "PATIENT.RECORD.ACCESS", module: "PATIENT", description: "Open the Patient record page"},
  {code: "PATIENT.UPDATE.ACCESS", module: "PATIENT", description: "Open the Edit patient page"},
  {code: "PATIENT.VIEW", module: "PATIENT", description: "Search and view patients"},
  {code: "PATIENT.ADD", module: "PATIENT", description: "Register patients"},
  {code: "PATIENT.EDIT", module: "PATIENT", description: "Edit patient details (not allergies or medical history)"},
  {code: "PATIENT.DEACTIVATE", module: "PATIENT", description: "Deactivate and reactivate patients"},
  {code: "PATIENT.CLINICAL.EDIT", module: "PATIENT", description: "Edit patient allergies and medical history"},
  {code: "PATIENT.PHOTO.EDIT", module: "PATIENT", description: "Add or replace a patient photograph"},

  {code: "CLINIC.CATEGORY.ACCESS", module: "CLINIC", description: "Open the Patient categories menu"},
  {code: "CLINIC.CATEGORY.VIEW", module: "CLINIC", description: "View patient categories"},
  {code: "CLINIC.CATEGORY.ADD", module: "CLINIC", description: "Create patient categories"},
  {code: "CLINIC.CATEGORY.EDIT", module: "CLINIC", description: "Edit and deactivate patient categories"},
  {code: "CLINIC.RELATION.ACCESS", module: "CLINIC", description: "Open the Relationships menu"},
  {code: "CLINIC.RELATION.VIEW", module: "CLINIC", description: "View relationships"},
  {code: "CLINIC.RELATION.ADD", module: "CLINIC", description: "Create relationships"},
  {code: "CLINIC.RELATION.EDIT", module: "CLINIC", description: "Edit and deactivate relationships"},


  {code: "CLINIC.NUMBERING.ACCESS", module: "CLINIC", description: "Open the Numbering menu"},
  {code: "CLINIC.NUMBERING.VIEW", module: "CLINIC", description: "View the number series and their prefixes"},
  {code: "CLINIC.NUMBERING.EDIT", module: "CLINIC", description: "Change the prefix of a number series"},

  {code: "CLINIC.DOCTOR.ACCESS", module: "CLINIC", description: "Open the Doctors menu"},
  {code: "CLINIC.DOCTOR.VIEW", module: "CLINIC", description: "View doctors"},
  {code: "CLINIC.DOCTOR.ADD", module: "CLINIC", description: "Create doctors"},
  {code: "CLINIC.DOCTOR.EDIT", module: "CLINIC", description: "Edit and deactivate doctors, change a doctor photo"},
  {code: "CLINIC.FEE.ACCESS", module: "CLINIC", description: "Open the Consultation fees menu"},
  {code: "CLINIC.FEE.VIEW", module: "CLINIC", description: "View consultation and registration fees"},
  {code: "CLINIC.FEE.ADD", module: "CLINIC", description: "Set a new fee (fees are never edited: a change is a new row from a date)"},
  {code: "CLINIC.CONSULT.ACCESS", module: "CLINIC", description: "Open the Consultation settings menu"},
  {code: "CLINIC.CONSULT.VIEW", module: "CLINIC", description: "View sessions, doctor schedules and consultation settings"},
  {code: "CLINIC.CONSULT.EDIT", module: "CLINIC", description: "Change sessions, doctor schedules and consultation settings"},
  {code: "VISIT.ACCESS", module: "VISIT", description: "Open the visits of a patient (the Visits tab)"},
  {code: "VISIT.NEW.ACCESS", module: "VISIT", description: "Open the New visit page"},
  {code: "VISIT.VIEW", module: "VISIT", description: "View OP visits"},
  {code: "VISIT.ADD", module: "VISIT", description: "Book an OP visit (consultation) for a patient"},
  {code: "VISIT.OVERLIMIT.ADD", module: "VISIT", description: "Book a token beyond the session limit when the setting allows it"},
  {code: "VISIT.PAYMENT.ADD", module: "VISIT", description: "Take a payment (cash, UPI, card) for a visit"},
  {code: "VISIT.CANCEL.ADD", module: "VISIT", description: "Cancel a visit (its token or time slot is freed)"},
  {code: "VISIT.REFUND.ADD", module: "VISIT", description: "Give money back for a cancelled visit that was paid"},

  {code: "CLINIC.PROCGROUP.ACCESS", module: "CLINIC", description: "Open the Procedure groups menu"},
  {code: "CLINIC.PROCGROUP.VIEW", module: "CLINIC", description: "View procedure groups"},
  {code: "CLINIC.PROCGROUP.ADD", module: "CLINIC", description: "Create procedure groups"},
  {code: "CLINIC.PROCGROUP.EDIT", module: "CLINIC", description: "Edit and deactivate procedure groups"},
  {code: "CLINIC.PROCCAT.ACCESS", module: "CLINIC", description: "Open the Procedure categories menu"},
  {code: "CLINIC.PROCCAT.VIEW", module: "CLINIC", description: "View procedure categories"},
  {code: "CLINIC.PROCCAT.ADD", module: "CLINIC", description: "Create procedure categories"},
  {code: "CLINIC.PROCCAT.EDIT", module: "CLINIC", description: "Edit and deactivate procedure categories"},
  {code: "CLINIC.PROCEDURE.ACCESS", module: "CLINIC", description: "Open the Procedures menu"},
  {code: "CLINIC.PROCEDURE.VIEW", module: "CLINIC", description: "View procedures and their rates"},
  {code: "CLINIC.PROCEDURE.ADD", module: "CLINIC", description: "Create procedures and their rates"},
  {code: "CLINIC.PROCEDURE.EDIT", module: "CLINIC", description: "Edit and deactivate procedures and their rates"},
  {code: "BILL.ACCESS", module: "BILL", description: "Open procedure billing"},
  {code: "BILL.VIEW", module: "BILL", description: "View saved bills"},
  {code: "BILL.ADD", module: "BILL", description: "Create a procedure bill"},
  {code: "BILL.DISCOUNT.ADD", module: "BILL", description: "Give a discount on a line or on the whole bill"},
  {code: "BILL.PAYMENT.ADD", module: "BILL", description: "Take a payment for a bill (cash / UPI / card)"},
  {code: "BILL.CANCEL.ADD", module: "BILL", description: "Cancel a bill"},
  {code: "BILL.REFUND.ADD", module: "BILL", description: "Give money back for a cancelled bill"},

  {code: "INV.CATEGORY.ACCESS", module: "INV", description: "Open the Item categories menu"},
  {code: "INV.CATEGORY.VIEW", module: "INV", description: "View item categories"},
  {code: "INV.CATEGORY.ADD", module: "INV", description: "Create item categories"},
  {code: "INV.CATEGORY.EDIT", module: "INV", description: "Edit and deactivate item categories"},
  {code: "INV.ITEM.ACCESS", module: "INV", description: "Open the Items menu"},
  {code: "INV.ITEM.VIEW", module: "INV", description: "View items"},
  {code: "INV.ITEM.ADD", module: "INV", description: "Create items"},
  {code: "INV.ITEM.EDIT", module: "INV", description: "Edit and deactivate items"},
  {code: "INV.SUPPLIER.ACCESS", module: "INV", description: "Open the Suppliers menu"},
  {code: "INV.SUPPLIER.VIEW", module: "INV", description: "View suppliers"},
  {code: "INV.SUPPLIER.ADD", module: "INV", description: "Create suppliers"},
  {code: "INV.SUPPLIER.EDIT", module: "INV", description: "Edit and deactivate suppliers"},
  {code: "INV.STOCK.ACCESS", module: "INV", description: "Open the Stock and Stock ledger pages"},
  {code: "INV.STOCK.VIEW", module: "INV", description: "View batch-wise stock and the stock ledger"},
  {code: "INV.RECEIPT.ACCESS", module: "INV", description: "Open the Purchase receipts page"},
  {code: "INV.RECEIPT.VIEW", module: "INV", description: "View purchase receipts"},
  {code: "INV.RECEIPT.ADD", module: "INV", description: "Receive stock from a supplier"},
  {code: "INV.ISSUE.ADD", module: "INV", description: "Issue stock for use"},
  {code: "INV.ADJUST.ADD", module: "INV", description: "Adjust stock up or down with a reason (count correction, damage, expiry write-off)"},

  {code: "OPD.QUEUE.ACCESS", module: "OPD", description: "Open the Consultations page (the doctor's queue of the day)"},
  {code: "OPD.CONSULT.VIEW", module: "OPD", description: "Read consultations: complaint, vitals, diagnosis, prescription (every read is audited)"},
  {code: "OPD.CONSULT.ADD", module: "OPD", description: "Start, save and complete the consultations of one's own visits (a doctor)"},
  {code: "OPD.ADDENDUM.ADD", module: "OPD", description: "Add a dated addendum to a completed consultation"},

  {code: "PHARM.ACCESS", module: "PHARM", description: "Open the Pharmacy sales page"},
  {code: "PHARM.VIEW", module: "PHARM", description: "View pharmacy sales"},
  {code: "PHARM.ADD", module: "PHARM", description: "Make a pharmacy sale (prescription or counter) and read the prescriptions to dispense"},
  {code: "PHARM.DISCOUNT.ADD", module: "PHARM", description: "Give a discount on a pharmacy sale line or on the whole sale"},
  {code: "PHARM.PAYMENT.ADD", module: "PHARM", description: "Take a payment for a pharmacy sale (cash / UPI / card)"},
  {code: "PHARM.CANCEL.ADD", module: "PHARM", description: "Cancel a pharmacy sale (the stock goes back)"},
  {code: "PHARM.REFUND.ADD", module: "PHARM", description: "Give money back for a cancelled pharmacy sale"},

  {code: "RPT.ACCESS", module: "RPT", description: "Open the Clinic dashboard and reports"},
  {code: "RPT.VIEW", module: "RPT", description: "View the dashboard and the reports (collection, billing, outstanding, stock value)"},
  {code: "RPT.EXPORT", module: "RPT", description: "Download a report as a CSV file (every download is audited)"},

  // BIS menus
  {code: "BIS.FETCH.ACCESS", module: "BIS", description: "Open the BIS data fetch menu"},
  {code: "BIS.FETCH.VIEW", module: "BIS", description: "View the BIS data-fetch status, history and logs"},
  {code: "BIS.FETCH.RUN", module: "BIS", description: "Queue or cancel a manual BIS data fetch from Oracle"},
  {code: "BIS.FETCH.MANAGE", module: "BIS", description: "Change the BIS nightly fetch schedule"},
];

export const PERMISSION_MODULES = [
  {key: "campus", title: "CRM", menus: [{code: "CAMPUS", label: "Module access"}, {code: "DASHBOARD", label: "Dashboard"}]},
  {
    key: "hr",
    title: "HRM",
    menus: [
      {code: "HR", label: "Module access"},
      {code: "HR.EMPLOYEE", label: "Employees"},
      ...Object.values(HR_MASTERS).map((master) => ({code: master.permission, label: master.title})),
      {code: "HR.EARNTYPE", label: "Earn types"},
      {code: "HR.PAYHEAD", label: "Pay heads"},
      {code: "HR.WAGE", label: "Wages"},
      {code: "HR.PAYROLL", label: "Payroll generation"},
      {code: "HR.CATEGORY", label: "Employment categories"},
      {code: "HR.SENIORITY", label: "Seniority levels"},
      {code: "HR.POLICY", label: "HR policy settings"},
      {code: "HR.LEAVETYPE", label: "Leave types"},
      {code: "HR.LEAVE", label: "Leave balances"},
      {code: "HR.MYLEAVE", label: "My leave"},
      {code: "HR.ROSTER", label: "Duty roster"},
      {code: "HR.MYATTEND", label: "My attendance"},
      {code: "HR.ATTENDREPORT", label: "Attendance report"},
      {code: "HR.SHIFT", label: "Shifts"},
      {code: "HR.PUNCHSYNC", label: "Punch sync"},
      {code: "HR.ATTENDRULE", label: "Attendance rules"},
      {code: "HR.HOLIDAY", label: "Holidays"},
      {code: "HR.RENEWAL", label: "Renewals"},
      {code: "HR.PROBATION", label: "Probation"},
      {code: "HR.PROFILE", label: "Employee profile"},
      {code: "HR.COMPLETION", label: "Profile completion"},
      {code: "HR.VERIFY", label: "Profile verification"},
      {code: "HR.VERIFY_L1", label: "Profile verification, Level 1"},
      {code: "HR.VERIFY_L2", label: "Profile verification, Level 2"},
      {code: "HR.SENSITIVE", label: "Sensitive employee data"},
      {code: "PAYROLL", label: "Payroll"},
    ],
  },
  {
    key: "bis",
    title: "BIS",
    menus: [{code: "BIS", label: "Module access"}, {code: "BIS.FETCH", label: "BIS data fetch"}],
  },
  {key: "task", title: "Task", menus: [{code: "TASK", label: "Module access"}]},
  {
    key: "clinic",
    title: "Clinic",
    menus: [
      {code: "CLINIC", label: "Module access"},
      {code: "PATIENT", label: "Patients list page"},
      {code: "PATIENT.REGISTER", label: "Register patient page"},
      {code: "PATIENT.RECORD", label: "Patient record page"},
      {code: "PATIENT.UPDATE", label: "Edit patient page"},
      {code: "PATIENT.CLINICAL", label: "Patient allergies and history"},
      {code: "PATIENT.PHOTO", label: "Patient photo"},
      {code: "CLINIC.CATEGORY", label: "Patient categories"},
      {code: "CLINIC.RELATION", label: "Relationships"},
      {code: "CLINIC.NUMBERING", label: "Numbering"},
      {code: "CLINIC.DOCTOR", label: "Doctors"},
      {code: "CLINIC.FEE", label: "Consultation fees"},
      {code: "CLINIC.CONSULT", label: "Consultation settings"},
      {code: "VISIT", label: "Patient visits (Visits tab)"},
      {code: "VISIT.NEW", label: "New visit page"},
      {code: "VISIT.OVERLIMIT", label: "Token beyond the limit"},
      {code: "VISIT.PAYMENT", label: "Visit payments"},
      {code: "VISIT.CANCEL", label: "Visit cancellation"},
      {code: "VISIT.REFUND", label: "Visit refunds"},
      {code: "CLINIC.PROCGROUP", label: "Procedure groups"},
      {code: "CLINIC.PROCCAT", label: "Procedure categories"},
      {code: "CLINIC.PROCEDURE", label: "Procedures"},
      {code: "BILL", label: "Procedure billing page"},
      {code: "BILL.DISCOUNT", label: "Bill discounts"},
      {code: "BILL.PAYMENT", label: "Bill payments"},
      {code: "BILL.CANCEL", label: "Bill cancellation"},
      {code: "BILL.REFUND", label: "Bill refunds"},
      {code: "INV.CATEGORY", label: "Item categories"},
      {code: "INV.ITEM", label: "Items"},
      {code: "INV.SUPPLIER", label: "Suppliers"},
      {code: "INV.STOCK", label: "Stock and stock ledger"},
      {code: "INV.RECEIPT", label: "Purchase receipts"},
      {code: "INV.ISSUE", label: "Issue stock"},
      {code: "INV.ADJUST", label: "Adjust stock"},
      {code: "OPD.QUEUE", label: "Consultations page"},
      {code: "OPD.CONSULT", label: "Consultation records"},
      {code: "OPD.ADDENDUM", label: "Consultation addenda"},
      {code: "PHARM", label: "Pharmacy sales page"},
      {code: "PHARM.DISCOUNT", label: "Pharmacy discounts"},
      {code: "PHARM.PAYMENT", label: "Pharmacy payments"},
      {code: "PHARM.CANCEL", label: "Pharmacy cancellation"},
      {code: "PHARM.REFUND", label: "Pharmacy refunds"},
      {code: "RPT", label: "Dashboard and reports"},
    ],
  },
  {
    key: "doc",
    title: "Doc",
    menus: [
      {code: "DOC", label: "Module access"},
      {code: "DOC.DOCUMENT", label: "Documents"},
      {code: "DOC.CATEGORY", label: "Categories"},
      {code: "DOC.ENTITY", label: "Trusts and companies"},
      {code: "DOC.STREAM", label: "Streams"},
      {code: "DOC.GROUP", label: "Groups"},
      {code: "DOC.RIGHTS", label: "Document rights"},
    ],
  },
  {
    key: "settings",
    title: "Settings",
    menus: [
      {code: "SETTINGS", label: "Module access"},
      {code: "USER", label: "Users"},
      {code: "ROLE", label: "Roles"},
      {code: "AUDIT", label: "Audit trail"},
      {code: "SESSION", label: "Active sessions"},
      {code: "REVIEW", label: "Access review"},
      {code: "FILE", label: "File storage"},
      {code: "SECURITY", label: "Security"},
      {code: "DEPARTMENT", label: "Departments"},
      {code: "DEPARTMENT_APPROVER", label: "Department heads and incharges"},
      {code: "APPROVAL_WORKFLOW", label: "Approval workflows"},
      {code: "APPROVAL_INBOX", label: "Approvals inbox"},
      {code: "APPROVAL_DELEGATION", label: "Approval delegations"},
      {code: "APPROVAL_REASSIGN", label: "Approvals needing an approver"},
      {code: "APPROVAL_EXECUTION", label: "Approval failures"},
      {code: "APPROVAL_SIGNATURE", label: "Approval signatures"},
      {code: "APPROVAL_DASHBOARD", label: "Approval dashboard"},
      {code: "DESIGNATION", label: "Designations"},
      {code: "ORGANIZATION", label: "Organizations"},
      {code: "CAMPUS_PROFILE", label: "Campus"},
      {code: "BUILDING", label: "Buildings"},
      {code: "FLOOR", label: "Floors"},
      {code: "ROOM", label: "Rooms"},
    ],
  },
];

// Rights that open sensitive employee data. A role holding one is not enough: the user also needs the switch.
export const SENSITIVE_PERMISSIONS = ["HR.SENSITIVE.VIEW", "PAYROLL.VIEW", "PAYROLL.EDIT"];

// Roles whose holders (campus-wide) may switch "Allow sensitive-data access" on or off for a user.
export const SENSITIVE_ADMIN_ROLES = ["SUPER_ADMIN", "ADMIN"];

export const OTHER_MODULE = {key: "other", title: "Other"};

// Column order and labels. Actions not listed (e.g. MANAGE, REVOKE) follow after these, titled from the code.
export const PERMISSION_ACTIONS = [
  {code: "ACCESS", label: "Access"},
  {code: "VIEW", label: "View"},
  {code: "ADD", label: "Add"},
  {code: "CREATE", label: "Add"},
  {code: "EDIT", label: "Edit"},
  {code: "RUN", label: "Run"},
];

export function actionLabel(code) {
  return PERMISSION_ACTIONS.find((a) => a.code === code)?.label ?? code.charAt(0) + code.slice(1).toLowerCase();
}

export function actionRank(code) {
  const i = PERMISSION_ACTIONS.findIndex((a) => a.code === code);
  return i === -1 ? PERMISSION_ACTIONS.length : i;
}

// "BIS.FETCH.VIEW" -> { menu: "BIS.FETCH", action: "VIEW" }; "DASHBOARD" alone is treated as the menu's ACCESS.
export function splitPermissionCode(code) {
  const cut = code.lastIndexOf(".");
  return cut === -1 ? {menu: code, action: "ACCESS"} : {menu: code.slice(0, cut), action: code.slice(cut + 1)};
}

// The permission that lets a user open a menu: "USER" -> "USER.ACCESS".
export const menuAccessCode = (menu) => `${menu}.ACCESS`;

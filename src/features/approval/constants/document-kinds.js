// The registry of document kinds: every kind that can go through an approval workflow. The workflow builder lists these by itself;
// adding a kind is one entry here. A kind a module sends itself (leave) sets `moduleSubmits: true`: it has no `submitPermission`, `approvalService.submit`
// refuses it, and the owning module starts it inside its own transaction with `approvalService.start(conn, actor, ...)` after its own authorization; its
// `subjectType` needs an entry in `services/subjectLoaders.js`. Who and where the document is about (`subjectType` 'employee') is loaded by the approval service, and what
// happens once the last stage is done is the execution service's handler for the kind (plan Tasks 7 and 9), so this file stays free of server code.
export const DOCUMENT_KINDS = {
  EMPLOYEE_PROFILE: {
    code: "EMPLOYEE_PROFILE",
    label: "Employee profile",
    subjectType: "employee",
    submitPermission: "HR.EMPLOYEE.EDIT", // the right that sends it for approval (checked in the subject's organization / department)
    description: "A new employee's completed profile, approved before the employee is confirmed.",
  },
  PROBATION_CONFIRMATION: {
    code: "PROBATION_CONFIRMATION",
    label: "Probation confirmation",
    subjectType: "employee",
    submitPermission: "HR.PROBATION.EDIT",
    description: "Confirming an employee at the end of probation.",
    // The "Approval required" switch of the Approval workflows page works for this kind (and for Contract renewal below): ON (the default) = a confirmation needs a workflow
    // (none created = it is refused with a message); OFF = it is confirmed directly. Other kinds have no switch and keep acting directly with no workflow.
    approvalSwitch: true,
    // What an approver fills in while approving (kept on the request's payload, last write wins): the day the confirmation takes effect.
    // The sender only sends the request; the approval authority decides the date (default: the probation end date).
    decisionFields: { confirmedOn: "date" },
  },
  CONTRACT_RENEWAL: {
    code: "CONTRACT_RENEWAL",
    label: "Contract renewal",
    subjectType: "employee",
    submitPermission: "HR.RENEWAL.EDIT",
    description: "Approving a renewal or conversion and issuing the next term, or closing the contract.",
    // The "Approval required" switch works for this kind too: ON (the default) = a renewal, conversion or closure needs a workflow (none created = refused
    // with a message); OFF = it is done directly.
    approvalSwitch: true,
  },

  // Leave applications are sent by the leave module itself (moduleSubmits): about an application, not an employee. The leave service chooses between the two
  // kinds when the application is sent: LEAVE (head of department, then HR) and LEAVE_DIRECTOR (a rule needs the Director too). HR builds a workflow for each
  // under Settings -> Approval workflows; the approved action (the ledger debit) is the execution handler of the kind.
  LEAVE: {
    code: "LEAVE",
    label: "Leave application",
    subjectType: "leave_application",
    moduleSubmits: true,
    description: "An employee's leave application, approved by the head of department and HR.",
  },
  LEAVE_DIRECTOR: {
    code: "LEAVE_DIRECTOR",
    label: "Leave application with Director approval",
    subjectType: "leave_application",
    moduleSubmits: true,
    description: "A leave application that also needs the Director (a long leave, a late application or a leave type that always needs the Director).",
  },

  // Missed-punch regularisation requests (release AR1) are sent by the attendance-request module itself (moduleSubmits), about a request, not an employee. The module
  // chooses the kind from how many requests the employee has made in the employee year and in the month (HR Policy, "Attendance punching"): HR builds a workflow for each.
  MISSED_PUNCH: {
    code: "MISSED_PUNCH",
    label: "Missed punch regularisation",
    subjectType: "attendance_regularization",
    moduleSubmits: true,
    description: "A missed-punch regularisation, approved by the head of department and HR (the employee's first requests of the year).",
  },
  MISSED_PUNCH_L2: {
    code: "MISSED_PUNCH_L2",
    label: "Missed punch regularisation, second level",
    subjectType: "attendance_regularization",
    moduleSubmits: true,
    description: "A missed-punch regularisation that also needs IT and the SMO (a request past the first limit of the year, and a head of department's own request). Make the head of department's stage skippable.",
  },
  MISSED_PUNCH_L3: {
    code: "MISSED_PUNCH_L3",
    label: "Missed punch regularisation, with management",
    subjectType: "attendance_regularization",
    moduleSubmits: true,
    description: "A missed-punch regularisation that also needs management (a request past the second limit of the year, or a further one in a month at a higher level). Make the head of department's stage skippable.",
  },
  MISSED_PUNCH_MONTH: {
    code: "MISSED_PUNCH_MONTH",
    label: "Missed punch regularisation, second in a month",
    subjectType: "attendance_regularization",
    moduleSubmits: true,
    description: "A missed-punch regularisation that is more than the free number in its month: the head of department, HR and management.",
  },
  // A one-hour permission: leave the last hour of the shift early (HR Policy, "One hour permission"). Approver: the incharge, or the HoD when there is none.
  ONE_HOUR: {
    code: "ONE_HOUR",
    label: "One-hour permission",
    subjectType: "one_hour_permission",
    moduleSubmits: true,
    description: "An employee's request to leave one hour early on a working day, approved by the immediate supervisor (the incharge, or the HoD when there is none).",
  },
  // A head of department's OWN one-hour permission: the head cannot decide their own and the incharge of their department is their subordinate, so HR names who decides (for example the Head of HR).
  ONE_HOUR_HEAD: {
    code: "ONE_HOUR_HEAD",
    label: "One-hour permission, head of department",
    subjectType: "one_hour_permission",
    moduleSubmits: true,
    description: "A head of department's own request to leave one hour early (for example approved by the Head of HR). Used instead of the one-hour permission workflow when the person asking heads a department.",
  },
};

export const listDocumentKinds = () => Object.values(DOCUMENT_KINDS).sort((a, b) => a.label.localeCompare(b.label));

export function getDocumentKind(code) {
  const kind = DOCUMENT_KINDS[code];
  if (!kind) throw new Error(`Unknown approval document kind: ${code}`);
  return kind;
}

// The app_settings key of a kind's "Approval required" switch ("1" / "0"; no row = on).
export const approvalSwitchKey = (code) => `approval.required.${code}`;

export const DOCUMENT_KIND_CODES = Object.keys(DOCUMENT_KINDS);

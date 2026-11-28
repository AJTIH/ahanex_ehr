// @vitest-environment jsdom
import { beforeEach, describe, expect, it, vi } from "vitest";
import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { configure } from "@testing-library/react";
import { isDisabled, slotOf } from "../../../../test-support/dom.js";

// The form now has five cards and many selects: a slow machine needs more than the default 5 s per test and 1 s per wait.
vi.setConfig({ testTimeout: 30_000 });
configure({ asyncUtilTimeout: 5000 });

const push = vi.fn();
const back = vi.fn();
vi.mock("next/navigation", () => ({ useRouter: () => ({ push, back, refresh: vi.fn() }) }));
vi.mock("@/features/employee/actions/employee-actions", () => ({ createEmployeeAction: vi.fn(), updateEmployeeAction: vi.fn(), searchFormerPersonsAction: vi.fn(), searchLocalitiesAction: vi.fn() }));
vi.mock("@/lib/notify", () => ({ notifySaved: vi.fn(), notifyError: vi.fn() }));

const { createEmployeeAction, updateEmployeeAction, searchFormerPersonsAction, searchLocalitiesAction } = await import("@/features/employee/actions/employee-actions");
const { notifyError, notifySaved } = await import("@/lib/notify");
const { actionError } = await import("@/lib/action-result");
const { errors } = await import("@/lib/errors");
const { EmployeeForm } = await import("@/features/employee/components/employee-form");
const { campusToday, addDays } = await import("@/features/employee/rules/termRules");

const TODAY = campusToday();

// Short lists on purpose: a list of six or more becomes a type-to-filter field (components/ui/select.jsx).
const ORGANIZATIONS = [{ id: 1, name: "Hospital" }, { id: 2, name: "Dental College" }];
const OPTIONS = {
  organizations: ORGANIZATIONS,
  addOrganizations: ORGANIZATIONS,
  departments: [
    { id: 30, name: "Human Resources", organizationId: 1 },
    { id: 31, name: "Finance", organizationId: 1 },
    { id: 40, name: "Dental Lab", organizationId: 2 },
  ],
  designations: [
    { id: 50, name: "Manager", organizationId: 1 },
    { id: 51, name: "Clerk", organizationId: 1 },
    { id: 60, name: "Tutor", organizationId: 2 },
  ],
  categories: [{ id: 4, name: "Contract", stage: "CONTRACT" }, { id: 5, name: "Permanent", stage: "PERMANENT" }],
  staffGroups: [{ id: 2, name: "Nursing" }],
  bloodGroups: [{ id: 1, name: "A+" }, { id: 2, name: "B+" }],
  religions: [{ id: 1, name: "Hindu" }, { id: 2, name: "Christian" }],
  grades: [{ id: 3, name: "Grade A" }, { id: 4, name: "Grade B" }],
  doctorTypes: [{ id: 6, name: "Consultant" }],
  joiningWindow: { backdateMaxDays: 30, futureMaxDays: 30 },
};
const LOCALITY = { id: 5, name: "Kollam Bazar", pincode: "691001", district: "Kollam", state: "Kerala", nation: "India" };
const existing = {
  id: 41, campus_id: 1, person_id: 7, organization_id: 1, organization_name: "Hospital", employee_no: 7007, emp_id: 1005, category_name: "Permanent", stage: "PERMANENT",
  term_start: "2026-01-05", term_end: null, staff_group_id: null, joined_on: "2026-01-05",
  status: "ACTIVE", left_on: null, full_name: "Asha Nair", mobile_no: null, email: null, department_id: 30, department_name: "Human Resources",
  designation_id: 50, designation_name: "Manager", effective_from: "2026-01-05", assignments: [],
};
const gone = { ...existing, status: "LEFT", left_on: "2026-06-30" };

// Radix keeps `pointer-events: none` on the body for a moment after a list closes; the check would only slow the tests.
const setup = () => userEvent.setup({ pointerEventsCheck: 0 });
const select = (label) => screen.getByRole("combobox", { name: label });
const field = (label) => screen.getByLabelText(label);
async function pick(user, label, option) {
  await user.click(select(label));
  await user.click(await screen.findByRole("option", { name: option }));
}
const setDate = (label, value) => fireEvent.change(field(label), { target: { value } });

// The personal block every new employee needs: mobile, gender, blood group, religion, grade and a permanent address (present = same).
async function fillPersonal(user) {
  searchLocalitiesAction.mockResolvedValue([LOCALITY]);
  await user.type(field("Mobile number"), "9876543210");
  await pick(user, "Gender", "Female");
  await pick(user, "Blood group", "A+");
  await pick(user, "Religion", "Hindu");
  await pick(user, "Grade", "Grade A");
  await user.click(screen.getByRole("checkbox", { name: "Same as permanent" }));
  await user.type(field("Address line 1"), "12 Temple Road");
  await user.type(field("Region (locality)"), "kol");
  const searchButtons = screen.getAllByRole("button", { name: "Search" });
  await user.click(searchButtons[searchButtons.length - 1]);
  await user.click(await screen.findByRole("option", { name: /Kollam Bazar/ }));
}

beforeEach(() => {
  vi.clearAllMocks();
  Object.defineProperty(window.navigator, "onLine", { configurable: true, get: () => true });
});

describe("EmployeeForm — create", () => {
  it("shows shadcn FieldError messages and does not submit invalid input", async () => {
    const user = setup();
    render(<EmployeeForm options={OPTIONS} />);
    await user.click(screen.getByRole("button", { name: "Add employee" }));
    expect(slotOf(await screen.findByText("Enter the full name."))).toBe("field-error");
    expect(slotOf(screen.getByText("Choose an organization."))).toBe("field-error");
    expect(screen.getByText("Choose a department.")).toBeTruthy();
    expect(screen.getByText("Choose a designation.")).toBeTruthy();
    expect(slotOf(screen.getByText("Choose an employment category."))).toBe("field-error");
    expect(createEmployeeAction).not.toHaveBeenCalled();
  });

  it("refuses a bad mobile number and a bad email with their own messages", async () => {
    const user = setup();
    render(<EmployeeForm options={OPTIONS} />);
    await user.type(field("Full name"), "Ravi Kumar");
    await user.type(field("Mobile number"), "12-34");
    // Passes the browser's own type="email" check (which would stop the submit before the form's rules ran) but has no domain ending.
    await user.type(field("Email"), "ravi@example");
    await user.click(screen.getByRole("button", { name: "Add employee" }));
    expect(slotOf(await screen.findByText("Enter a valid mobile number."))).toBe("field-error");
    expect(slotOf(screen.getByText("Enter a valid email address."))).toBe("field-error");
    expect(createEmployeeAction).not.toHaveBeenCalled();
  });

  it("the Emp No cannot be typed: it is generated when the employee is saved", () => {
    render(<EmployeeForm options={OPTIONS} />);
    const number = field("Emp No");
    expect(isDisabled(number)).toBe(true);
    expect(number.value).toBe("");
    expect(number.placeholder).toBe("Generated when saved");
    // No history-related fields on a new employee.
    expect(screen.queryByLabelText("Change effective from")).toBeNull();
    expect(screen.queryByLabelText("Left on")).toBeNull();
    expect(screen.queryByRole("combobox", { name: "Status" })).toBeNull();
    expect(screen.queryByRole("combobox", { name: "Why the employment ended" })).toBeNull();
  });

  it("offers the employment categories and staff groups, and a search for someone who worked here before", () => {
    render(<EmployeeForm options={OPTIONS} />);
    expect(select("Employment category")).toBeTruthy();
    expect(select("Staff group")).toBeTruthy();
    expect(screen.getByText("Worked here before?")).toBeTruthy();
  });

  it("department and designation wait for an organization, then list only that organization's", async () => {
    const user = setup();
    render(<EmployeeForm options={OPTIONS} />);
    expect(isDisabled(select("Department"))).toBe(true);
    expect(isDisabled(select("Designation"))).toBe(true);
    expect(screen.getAllByText("Choose an organization first")).toHaveLength(2);

    await pick(user, "Organization", "Hospital");
    expect(isDisabled(select("Department"))).toBe(false);
    expect(isDisabled(select("Designation"))).toBe(false);

    await user.click(select("Department"));
    expect(await screen.findByRole("option", { name: "Human Resources" })).toBeTruthy();
    expect(screen.getByRole("option", { name: "Finance" })).toBeTruthy();
    expect(screen.queryByRole("option", { name: "Dental Lab" })).toBeNull();
    await user.click(screen.getByRole("option", { name: "Finance" }));

    await user.click(select("Designation"));
    expect(await screen.findByRole("option", { name: "Manager" })).toBeTruthy();
    expect(screen.getByRole("option", { name: "Clerk" })).toBeTruthy();
    expect(screen.queryByRole("option", { name: "Tutor" })).toBeNull();
  });

  it("offers only the organizations the user may add to", async () => {
    const user = setup();
    render(<EmployeeForm options={{ ...OPTIONS, addOrganizations: [ORGANIZATIONS[1]] }} />);
    await user.click(select("Organization"));
    expect(await screen.findByRole("option", { name: "Dental College" })).toBeTruthy();
    expect(screen.queryByRole("option", { name: "Hospital" })).toBeNull();
  });

  it("choosing another organization clears the department and designation that belonged to the first", async () => {
    const user = setup();
    render(<EmployeeForm options={OPTIONS} />);
    await user.type(field("Full name"), "Ravi Kumar");
    await pick(user, "Organization", "Hospital");
    await pick(user, "Department", "Human Resources");
    await pick(user, "Designation", "Manager");
    await pick(user, "Organization", "Dental College");

    await user.click(select("Department"));
    expect(await screen.findByRole("option", { name: "Dental Lab" })).toBeTruthy();
    expect(screen.queryByRole("option", { name: "Human Resources" })).toBeNull();
    await user.click(screen.getByRole("option", { name: "Dental Lab" }));

    // The designation of the first organization is gone as well, so the form is not complete yet.
    await user.click(screen.getByRole("button", { name: "Add employee" }));
    expect(slotOf(await screen.findByText("Choose a designation."))).toBe("field-error");
    expect(screen.queryByText("Choose a department.")).toBeNull();
    expect(createEmployeeAction).not.toHaveBeenCalled();
  });

  it("choosing another organization and nothing else leaves both the department and the designation to choose", async () => {
    const user = setup();
    render(<EmployeeForm options={OPTIONS} />);
    await user.type(field("Full name"), "Ravi Kumar");
    await pick(user, "Organization", "Hospital");
    await pick(user, "Department", "Human Resources");
    await pick(user, "Designation", "Manager");
    await pick(user, "Organization", "Dental College");
    await user.click(screen.getByRole("button", { name: "Add employee" }));
    expect(await screen.findByText("Choose a department.")).toBeTruthy();
    expect(screen.getByText("Choose a designation.")).toBeTruthy();
    expect(createEmployeeAction).not.toHaveBeenCalled();
  });

  it("submits the person, the placement and the profile, toasts and opens the profile page", async () => {
    createEmployeeAction.mockResolvedValue({ id: 42, employeeNo: 8008, empId: 1008 });
    const user = setup();
    render(<EmployeeForm options={OPTIONS} />);
    await user.type(field("Full name"), "Ravi Kumar");
    await pick(user, "Employment category", "Contract (Contract)");
    await pick(user, "Organization", "Hospital");
    await pick(user, "Department", "Finance");
    await pick(user, "Designation", "Clerk");
    setDate("Joined on", TODAY);
    await fillPersonal(user);
    await user.click(screen.getByRole("button", { name: "Add employee" }));

    await waitFor(() => expect(push).toHaveBeenCalledWith("/hr/employees/42/profile"));
    expect(createEmployeeAction).toHaveBeenCalledTimes(1);
    expect(createEmployeeAction).toHaveBeenCalledWith(
      expect.objectContaining({
        fullName: "Ravi Kumar", mobileNo: "9876543210", email: null, organizationId: 1, departmentId: 31, designationId: 51,
        employmentCategoryId: 4, staffGroupId: null, previousPersonId: null, joinedOn: TODAY,
        gender: "FEMALE", bloodGroupId: 1, religionId: 1, gradeId: 3, isDoctor: false, presentSameAsPermanent: true,
        permanent: expect.objectContaining({ line1: "12 Temple Road", localityId: 5, pincode: "691001" }),
      }),
    );
    expect(createEmployeeAction.mock.calls[0][0]).not.toHaveProperty("employeeNo");
    expect(notifySaved).toHaveBeenCalledWith({ entity: "employee", name: "Ravi Kumar", isEdit: false });
    expect(updateEmployeeAction).not.toHaveBeenCalled();
  });

  it("someone who worked here before is searched, chosen, and sent as previousPersonId (their name fills the empty name field)", async () => {
    searchFormerPersonsAction.mockResolvedValue([{ personId: 70, name: "Meera Nair", lastEmpNo: "E1002", lastEndedOn: "2026-05-31", lastStage: "TRAINEE" }]);
    createEmployeeAction.mockResolvedValue({ id: 43, employeeNo: 8009, empId: 1002 });
    const user = setup();
    render(<EmployeeForm options={OPTIONS} />);
    await user.type(screen.getByPlaceholderText("Search by name or Emp No (optional)"), "mee");
    await user.click(screen.getAllByRole("button", { name: "Search" })[0]);
    await user.click(await screen.findByRole("button", { name: /Meera Nair/ }));
    expect(searchFormerPersonsAction).toHaveBeenCalledWith("mee");
    expect(field("Full name").value).toBe("Meera Nair");
    await pick(user, "Employment category", "Contract (Contract)");
    await pick(user, "Organization", "Hospital");
    await pick(user, "Department", "Finance");
    await pick(user, "Designation", "Clerk");
    await fillPersonal(user);
    await user.click(screen.getByRole("button", { name: "Add employee" }));
    await waitFor(() => expect(createEmployeeAction).toHaveBeenCalled());
    expect(createEmployeeAction).toHaveBeenCalledWith(expect.objectContaining({ fullName: "Meera Nair", previousPersonId: 70, employmentCategoryId: 4 }));
  });

  it("makes the mobile number mandatory", async () => {
    const user = setup();
    render(<EmployeeForm options={OPTIONS} />);
    await user.click(screen.getByRole("button", { name: "Add employee" }));
    expect(await screen.findByText("Enter the mobile number.")).toBeTruthy();
    expect(createEmployeeAction).not.toHaveBeenCalled();
  });

  it("shows the age from the date of birth, read-only", () => {
    render(<EmployeeForm options={OPTIONS} />);
    const age = field("Age");
    expect(isDisabled(age)).toBe(true);
    expect(age.value).toBe("");
    setDate("Date of birth", `${Number(TODAY.slice(0, 4)) - 30}${TODAY.slice(4)}`);
    expect(field("Age").value).toBe("30 years");
    setDate("Date of birth", addDays(`${Number(TODAY.slice(0, 4)) - 30}${TODAY.slice(4)}`, 1));
    expect(field("Age").value).toBe("29 years");
  });

  it("asks for the doctor type only when the doctor box is ticked", async () => {
    const user = setup();
    render(<EmployeeForm options={OPTIONS} />);
    expect(screen.queryByRole("combobox", { name: "Doctor type" })).toBeNull();
    await user.click(screen.getByRole("checkbox", { name: "This employee is a doctor" }));
    expect(select("Doctor type")).toBeTruthy();
    await user.click(screen.getByRole("checkbox", { name: "This employee is a doctor" }));
    expect(screen.queryByRole("combobox", { name: "Doctor type" })).toBeNull();
  });

  it("hides the present address when it is the same as the permanent one", async () => {
    const user = setup();
    render(<EmployeeForm options={OPTIONS} />);
    expect(screen.getAllByLabelText("Address line 1")).toHaveLength(2);
    await user.click(screen.getByRole("checkbox", { name: "Same as permanent" }));
    expect(screen.getAllByLabelText("Address line 1")).toHaveLength(1);
  });

  it("choosing a region shows its district, state and nation", async () => {
    searchLocalitiesAction.mockResolvedValue([LOCALITY]);
    const user = setup();
    render(<EmployeeForm options={OPTIONS} />);
    await user.click(screen.getByRole("checkbox", { name: "Same as permanent" }));
    await user.type(field("Region (locality)"), "kol");
    const buttons = screen.getAllByRole("button", { name: "Search" });
    await user.click(buttons[buttons.length - 1]);
    await user.click(await screen.findByRole("option", { name: /Kollam Bazar/ }));
    expect(screen.getByText(/Kollam · Kerala · India · 691001/)).toBeTruthy();
    expect(field("PIN code").value).toBe("691001");
  });

  it("refuses a joining date outside the window with the policy's message, before calling the server", async () => {
    const user = setup();
    render(<EmployeeForm options={OPTIONS} />);
    await user.type(field("Full name"), "Ravi Kumar");
    await pick(user, "Employment category", "Contract (Contract)");
    await pick(user, "Organization", "Hospital");
    await pick(user, "Department", "Finance");
    await pick(user, "Designation", "Clerk");
    await fillPersonal(user);
    setDate("Joined on", addDays(TODAY, -31));
    await user.click(screen.getByRole("button", { name: "Add employee" }));
    expect(await screen.findByText("Joining date cannot be back-dated more than 30 days.")).toBeTruthy();
    setDate("Joined on", addDays(TODAY, 31));
    await user.click(screen.getByRole("button", { name: "Add employee" }));
    expect(await screen.findByText("Joining date cannot be more than 30 days ahead.")).toBeTruthy();
    expect(createEmployeeAction).not.toHaveBeenCalled();
  });

  it("disables saving while offline and says why", () => {
    Object.defineProperty(window.navigator, "onLine", { configurable: true, get: () => false });
    render(<EmployeeForm options={OPTIONS} />);
    expect(isDisabled(screen.getByRole("button", { name: "Add employee" }))).toBe(true);
    expect(screen.getByText(/offline/)).toBeTruthy();
  });

  it("Cancel goes back without saving", async () => {
    const user = setup();
    render(<EmployeeForm options={OPTIONS} />);
    await user.click(screen.getByRole("button", { name: "Cancel" }));
    expect(back).toHaveBeenCalledTimes(1);
    expect(createEmployeeAction).not.toHaveBeenCalled();
  });
});

describe("EmployeeForm — edit", () => {
  it("shows the employee, the read-only Emp No and the term, and lets the organization be changed", () => {
    render(<EmployeeForm employee={existing} options={OPTIONS} />);
    expect(field("Full name").value).toBe("Asha Nair");
    expect(field("Joined on").value).toBe("2026-01-05");
    const number = field("Emp No");
    expect(number.value).toBe("7007");
    expect(isDisabled(number)).toBe(true);
    expect(field("Category and term").value).toMatch(/Permanent/);
    expect(screen.queryByRole("combobox", { name: "Employment category" })).toBeNull();
    expect(screen.queryByText("Worked here before?")).toBeNull();
    expect(isDisabled(select("Organization"))).toBe(false); // a transfer keeps both numbers
    expect(isDisabled(select("Department"))).toBe(false);
    expect(isDisabled(select("Designation"))).toBe(false);
    expect(isDisabled(select("Status"))).toBe(false);
  });

  it("saves a new name without any number, toasts and returns to the list", async () => {
    updateEmployeeAction.mockResolvedValue({ ok: true });
    const user = setup();
    render(<EmployeeForm employee={existing} options={OPTIONS} />);
    await user.clear(field("Full name"));
    await user.type(field("Full name"), "Asha N. Nair");
    await user.click(screen.getByRole("button", { name: "Save changes" }));

    await waitFor(() => expect(push).toHaveBeenCalledWith("/hr/employees"));
    expect(updateEmployeeAction).toHaveBeenCalledWith(
      41,
      expect.objectContaining({ fullName: "Asha N. Nair", organizationId: 1, departmentId: 30, designationId: 50, staffGroupId: null, joinedOn: "2026-01-05", status: "ACTIVE", leftOn: null, effectiveFrom: null, endReason: null }),
    );
    expect(updateEmployeeAction.mock.calls[0][1]).not.toHaveProperty("employeeNo");
    // The mobile number and e-mail the form LOADED go along (blank as ""), so the server can tell what the user changed.
    expect(updateEmployeeAction.mock.calls[0][1]).toMatchObject({ loadedMobileNo: "", loadedEmail: "" });
    expect(notifySaved).toHaveBeenCalledWith({ entity: "employee", name: "Asha N. Nair", isEdit: true });
    expect(createEmployeeAction).not.toHaveBeenCalled();
  });

  it("shows the server's message inline and in a toast when the action refuses", async () => {
    const message = "This term was already changed. Refresh and check.";
    updateEmployeeAction.mockResolvedValue(actionError(errors.conflict(message)));
    const user = setup();
    render(<EmployeeForm employee={existing} options={OPTIONS} />);
    await user.click(screen.getByRole("button", { name: "Save changes" }));
    expect(await screen.findByText(message)).toBeTruthy();
    expect(notifyError).toHaveBeenCalledWith("Couldn't save employee", message);
    expect(notifySaved).not.toHaveBeenCalled();
    expect(push).not.toHaveBeenCalled();
  });

  it('"Change effective from" is enabled only while the department differs from the saved one', async () => {
    const user = setup();
    render(<EmployeeForm employee={existing} options={OPTIONS} />);
    expect(isDisabled(field("Change effective from"))).toBe(true);
    await pick(user, "Department", "Finance");
    expect(isDisabled(field("Change effective from"))).toBe(false);
    await pick(user, "Department", "Human Resources");
    expect(isDisabled(field("Change effective from"))).toBe(true);
  });

  it('"Change effective from" is enabled when the designation changes too', async () => {
    const user = setup();
    render(<EmployeeForm employee={existing} options={OPTIONS} />);
    await pick(user, "Designation", "Clerk");
    expect(isDisabled(field("Change effective from"))).toBe(false);
  });

  it('"Change effective from" is enabled when the organization changes, and the department and designation must be chosen again', async () => {
    const user = setup();
    render(<EmployeeForm employee={existing} options={OPTIONS} />);
    await pick(user, "Organization", "Dental College");
    expect(isDisabled(field("Change effective from"))).toBe(false);
    await user.click(screen.getByRole("button", { name: "Save changes" }));
    expect(await screen.findByText("Choose a department.")).toBeTruthy();
    expect(screen.getByText("Choose a designation.")).toBeTruthy();
    expect(updateEmployeeAction).not.toHaveBeenCalled();
  });

  it("transfers to another organization: sends the new organization, department, designation and the effective date", async () => {
    updateEmployeeAction.mockResolvedValue({ ok: true });
    const user = setup();
    render(<EmployeeForm employee={existing} options={OPTIONS} />);
    await pick(user, "Organization", "Dental College");
    await pick(user, "Department", "Dental Lab");
    await pick(user, "Designation", "Tutor");
    setDate("Change effective from", "2026-03-01");
    await user.click(screen.getByRole("button", { name: "Save changes" }));
    await waitFor(() => expect(updateEmployeeAction).toHaveBeenCalled());
    expect(updateEmployeeAction).toHaveBeenCalledWith(41, expect.objectContaining({ organizationId: 2, departmentId: 40, designationId: 60, effectiveFrom: "2026-03-01", status: "ACTIVE" }));
  });

  it("sends the new department with the date it takes effect", async () => {
    updateEmployeeAction.mockResolvedValue({ ok: true });
    const user = setup();
    render(<EmployeeForm employee={existing} options={OPTIONS} />);
    await pick(user, "Department", "Finance");
    setDate("Change effective from", "2026-03-01");
    await user.click(screen.getByRole("button", { name: "Save changes" }));
    await waitFor(() => expect(updateEmployeeAction).toHaveBeenCalled());
    expect(updateEmployeeAction).toHaveBeenCalledWith(41, expect.objectContaining({ departmentId: 31, designationId: 50, effectiveFrom: "2026-03-01", status: "ACTIVE" }));
  });

  it('"Left on" is enabled only when the status is Left, and going back to Active clears it', async () => {
    const user = setup();
    render(<EmployeeForm employee={existing} options={OPTIONS} />);
    expect(isDisabled(field("Left on"))).toBe(true);
    await pick(user, "Status", "Left");
    expect(isDisabled(field("Left on"))).toBe(false);
    setDate("Left on", "2026-06-30");
    expect(field("Left on").value).toBe("2026-06-30");
    await pick(user, "Status", "Active");
    expect(isDisabled(field("Left on"))).toBe(true);
    expect(field("Left on").value).toBe("");
  });

  it("marking as left without the date is refused with a FieldError", async () => {
    const user = setup();
    render(<EmployeeForm employee={existing} options={OPTIONS} />);
    await pick(user, "Status", "Left");
    await user.click(screen.getByRole("button", { name: "Save changes" }));
    expect(slotOf(await screen.findByText("Enter the day the employee left."))).toBe("field-error");
    expect(updateEmployeeAction).not.toHaveBeenCalled();
  });

  it("a leaving date before the joining date is refused", async () => {
    const user = setup();
    render(<EmployeeForm employee={existing} options={OPTIONS} />);
    await pick(user, "Status", "Left");
    setDate("Left on", "2026-01-01");
    await user.click(screen.getByRole("button", { name: "Save changes" }));
    expect(slotOf(await screen.findByText("This cannot be before the joining date."))).toBe("field-error");
    expect(updateEmployeeAction).not.toHaveBeenCalled();
  });

  it("the reason the employment ended is asked only while marking an active employee as left", async () => {
    const user = setup();
    render(<EmployeeForm employee={existing} options={OPTIONS} />);
    expect(screen.queryByRole("combobox", { name: "Why the employment ended" })).toBeNull();
    await pick(user, "Status", "Left");
    expect(select("Why the employment ended")).toBeTruthy();
    await pick(user, "Status", "Active");
    expect(screen.queryByRole("combobox", { name: "Why the employment ended" })).toBeNull();
  });

  it("marks the employee as left with the date and the reason", async () => {
    updateEmployeeAction.mockResolvedValue({ ok: true });
    const user = setup();
    render(<EmployeeForm employee={existing} options={OPTIONS} />);
    await pick(user, "Status", "Left");
    await pick(user, "Why the employment ended", "Resigned");
    setDate("Left on", "2026-06-30");
    await user.click(screen.getByRole("button", { name: "Save changes" }));
    await waitFor(() => expect(updateEmployeeAction).toHaveBeenCalled());
    expect(updateEmployeeAction).toHaveBeenCalledWith(41, expect.objectContaining({ status: "LEFT", leftOn: "2026-06-30", endReason: "RESIGNED", departmentId: 30, designationId: 50 }));
  });

  it("an employee who has left: the date is shown and no end reason is asked again", () => {
    render(<EmployeeForm employee={gone} options={OPTIONS} />);
    expect(isDisabled(field("Left on"))).toBe(false);
    expect(field("Left on").value).toBe("2026-06-30");
    expect(isDisabled(field("Change effective from"))).toBe(true);
    expect(screen.queryByRole("combobox", { name: "Why the employment ended" })).toBeNull();
  });

  it("read-only: every field is disabled and there is no save button", () => {
    render(<EmployeeForm employee={existing} options={OPTIONS} readOnly />);
    for (const label of ["Full name", "Mobile number", "Email", "Emp No", "Joined on", "Change effective from", "Left on"]) {
      expect(isDisabled(field(label)), label).toBe(true);
    }
    for (const label of ["Organization", "Staff group", "Department", "Designation", "Status"]) expect(isDisabled(select(label)), label).toBe(true);
    expect(screen.queryByRole("button", { name: "Save changes" })).toBeNull();
    expect(screen.queryByRole("button", { name: "Cancel" })).toBeNull();
    expect(screen.getByRole("button", { name: "Back" })).toBeTruthy();
  });

  it("disables saving while offline", () => {
    Object.defineProperty(window.navigator, "onLine", { configurable: true, get: () => false });
    render(<EmployeeForm employee={existing} options={OPTIONS} />);
    expect(isDisabled(screen.getByRole("button", { name: "Save changes" }))).toBe(true);
  });
});

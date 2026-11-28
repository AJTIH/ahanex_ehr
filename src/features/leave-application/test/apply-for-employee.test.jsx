// @vitest-environment jsdom
import { render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("@/lib/notify", () => ({ notifyError: vi.fn() }));
vi.mock("@/features/leave-application/actions/leave-application-actions", () => ({ searchLeaveEmployeesAction: vi.fn(), getApplyOptionsAction: vi.fn() }));
// The sheet itself is tested on its own; here it only has to be given the right employee, first day and open state.
vi.mock("@/features/leave-application/components/leave-apply-sheet", () => ({
  LeaveApplySheet: (props) => (
    <div data-testid="sheet" data-employment={props.employee.employmentId} data-empno={props.employee.empNo} data-from={props.defaultFrom} data-open={String(props.open)} data-hide-trigger={String(props.hideTrigger)}>
      {props.types.map((t) => t.code).join(",")}
      <button type="button" onClick={() => props.onOpenChange(false)}>Close sheet</button>
    </div>
  ),
}));

const { ApplyForEmployee } = await import("@/features/leave-application/components/apply-for-employee");
const { searchLeaveEmployeesAction, getApplyOptionsAction } = await import("@/features/leave-application/actions/leave-application-actions");
const { notifyError } = await import("@/lib/notify");

const PEOPLE = [{ employmentId: 55, empNo: 4516, fullName: "Anil K", departmentName: "Nursing" }, { employmentId: 56, empNo: 4517, fullName: "Anita R", departmentName: null }];
const OPTIONS = { employee: { employmentId: 55, empNo: 4516, fullName: "Anil K" }, types: [{ leaveTypeId: 1, code: "CL", name: "Casual", halfDayAllowed: true }], today: "2027-03-10" };

beforeEach(() => {
  vi.clearAllMocks();
  searchLeaveEmployeesAction.mockResolvedValue(PEOPLE);
  getApplyOptionsAction.mockResolvedValue(OPTIONS);
});

const openSearch = async (user) => {
  render(<ApplyForEmployee />);
  await user.click(screen.getByRole("button", { name: /Apply for an employee/ }));
  return screen.getByLabelText("Emp No or name");
};

describe("ApplyForEmployee: search", () => {
  it("opens a search that asks for 2 characters, searches nothing before that and limits the text to 60", async () => {
    const user = userEvent.setup();
    const input = await openSearch(user);
    expect(screen.getByText("Type at least 2 characters.")).toBeTruthy();
    expect(input.maxLength).toBe(60);
    await user.type(input, "a");
    await new Promise((resolve) => setTimeout(resolve, 450));
    expect(searchLeaveEmployeesAction).not.toHaveBeenCalled();
  });

  it("lists the people found by Emp No, name and department", async () => {
    const user = userEvent.setup();
    await user.type(await openSearch(user), "ani");
    const list = await screen.findByRole("list", { name: "Employees found" });
    expect(searchLeaveEmployeesAction).toHaveBeenCalledWith("ani");
    expect(list.textContent).toContain("4516");
    expect(list.textContent).toContain("Anil K");
    expect(list.textContent).toContain("Nursing");
    expect(list.textContent).toContain("Anita R");
  });

  it("says so when nobody is found, and shows the reason when the search fails", async () => {
    const user = userEvent.setup();
    searchLeaveEmployeesAction.mockResolvedValueOnce([]);
    await user.type(await openSearch(user), "zzz");
    expect(await screen.findByText("No employee found.")).toBeTruthy();
    searchLeaveEmployeesAction.mockResolvedValueOnce({ __actionError: "You may not apply for leave on behalf of others." });
    await user.type(screen.getByLabelText("Emp No or name"), "z");
    expect(await screen.findByRole("alert")).toBeTruthy();
    expect(screen.getByRole("alert").textContent).toContain("You may not apply for leave on behalf of others.");
  });

  it("choosing a person loads their options and opens the apply sheet for them with the dialog closed", async () => {
    const user = userEvent.setup();
    await user.type(await openSearch(user), "ani");
    await user.click(await screen.findByRole("button", { name: /4516\s*Anil K/ }));
    await waitFor(() => expect(getApplyOptionsAction).toHaveBeenCalledWith(55));
    const sheet = await screen.findByTestId("sheet");
    expect(sheet.dataset).toMatchObject({ employment: "55", empno: "4516", open: "true", hideTrigger: "true", from: "" });
    expect(sheet.textContent).toContain("CL");
    expect(screen.queryByLabelText("Emp No or name")).toBeNull(); // the search dialog is closed
  });

  it("when the options cannot be loaded the reason is shown and no sheet opens", async () => {
    const user = userEvent.setup();
    getApplyOptionsAction.mockResolvedValueOnce({ __actionError: "Employee not found." });
    await user.type(await openSearch(user), "ani");
    await user.click(await screen.findByRole("button", { name: /4516\s*Anil K/ }));
    await waitFor(() => expect(notifyError).toHaveBeenCalledWith("Couldn't open the application", "Employee not found."));
    expect(screen.queryByTestId("sheet")).toBeNull();
  });

  it("closing the sheet removes it", async () => {
    const user = userEvent.setup();
    await user.type(await openSearch(user), "ani");
    await user.click(await screen.findByRole("button", { name: /4516\s*Anil K/ }));
    await user.click(await screen.findByRole("button", { name: "Close sheet" }));
    await waitFor(() => expect(screen.queryByTestId("sheet")).toBeNull());
  });
});

describe("ApplyForEmployee: for a known employee (from the Not applied list)", () => {
  it("goes straight to the sheet for that person with the date, without any search", async () => {
    const user = userEvent.setup();
    render(<ApplyForEmployee employee={{ employmentId: 55, empNo: 4516, fullName: "Anil K" }} defaultFrom="2027-03-08" label="Apply for them" size="sm" />);
    await user.click(screen.getByRole("button", { name: /Apply for them/ }));
    await waitFor(() => expect(getApplyOptionsAction).toHaveBeenCalledWith(55));
    expect((await screen.findByTestId("sheet")).dataset).toMatchObject({ employment: "55", from: "2027-03-08", open: "true" });
    expect(searchLeaveEmployeesAction).not.toHaveBeenCalled();
    expect(screen.queryByLabelText("Emp No or name")).toBeNull();
  });
});

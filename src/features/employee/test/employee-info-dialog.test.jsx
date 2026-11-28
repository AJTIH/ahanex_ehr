// @vitest-environment jsdom
import { describe, expect, it } from "vitest";
import { render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { EmployeeInfoDialog } from "@/features/employee/components/employee-info-dialog";

describe("EmployeeInfoDialog", () => {
  it("is a labelled button that opens the explanation", async () => {
    const user = userEvent.setup({ pointerEventsCheck: 0 });
    render(<EmployeeInfoDialog />);
    await user.click(screen.getByRole("button", { name: "About Employees" }));
    const dialog = await screen.findByRole("dialog");
    expect(dialog.textContent).toContain("What is this?");
    expect(dialog.textContent).toContain("An employee is not a login account");
    expect(dialog.textContent).toContain("never deleted");
    expect(dialog.textContent).toContain("Example");
  });
});

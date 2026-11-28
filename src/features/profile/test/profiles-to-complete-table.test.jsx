// @vitest-environment jsdom
import { beforeEach, describe, expect, it, vi } from "vitest";
import { render, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";

const push = vi.fn();
vi.mock("next/navigation", () => ({ useRouter: () => ({ push, back: vi.fn(), refresh: vi.fn() }), usePathname: () => "/hr/profiles-to-complete" }));
vi.mock("next/link", () => ({ default: ({ href, children, ...rest }) => <a href={href} {...rest}>{children}</a> }));

const { ProfilesToCompleteTable } = await import("@/features/profile/components/profiles-to-complete-table");

const rows = [
  { employeeId: 3, personId: 103, name: "Asha Nair", employeeNo: "E1003", percent: 80, missing: [], enteredBy: "Hema" },
  { employeeId: 4, personId: 104, name: "Bino Joseph", employeeNo: "E1004", percent: 20, missing: [], enteredBy: "System" },
];

beforeEach(() => push.mockClear());

describe("ProfilesToCompleteTable", () => {
  it("shows Emp No, a name link to the profile, the completion and who entered the employee", () => {
    render(<ProfilesToCompleteTable rows={rows} />);
    expect(screen.getByRole("link", { name: "Asha Nair" }).getAttribute("href")).toBe("/hr/employees/3/profile");
    expect(screen.getByText("E1004")).toBeTruthy();
    expect(screen.getByText("80%")).toBeTruthy();
    expect(screen.getByRole("progressbar", { name: "Bino Joseph profile completion" })).toBeTruthy();
    expect(screen.getByText("Hema")).toBeTruthy();
  });

  it("clicking a row opens that employee's profile", async () => {
    render(<ProfilesToCompleteTable rows={rows} />);
    await userEvent.click(screen.getByText("E1004"));
    expect(push).toHaveBeenCalledWith("/hr/employees/4/profile");
  });

  it("searches by name", async () => {
    render(<ProfilesToCompleteTable rows={rows} />);
    await userEvent.type(screen.getByPlaceholderText("Search name or Emp No…"), "Bino");
    expect(screen.queryByRole("link", { name: "Asha Nair" })).toBeNull();
    expect(screen.getByRole("link", { name: "Bino Joseph" })).toBeTruthy();
  });

  it("says so when there is nothing to complete", () => {
    render(<ProfilesToCompleteTable rows={[]} />);
    expect(screen.getByText("Every profile is complete.")).toBeTruthy();
  });

  it("pages ten rows at a time", () => {
    const many = Array.from({ length: 12 }, (_, i) => ({ employeeId: i + 1, personId: i + 1, name: `Person ${String(i + 1).padStart(2, "0")}`, employeeNo: `E${2000 + i}`, percent: 10, missing: [], enteredBy: "Hema" }));
    render(<ProfilesToCompleteTable rows={many} />);
    expect(within(screen.getByRole("table")).getAllByRole("row")).toHaveLength(11); // header + 10
  });
});

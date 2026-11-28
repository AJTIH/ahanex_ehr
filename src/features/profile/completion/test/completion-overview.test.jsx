// @vitest-environment jsdom
import { describe, expect, it, vi } from "vitest";
import { render, screen } from "@testing-library/react";

vi.mock("next/link", () => ({ default: ({ href, children, ...rest }) => <a href={href} {...rest}>{children}</a> }));

const { CompletionOverview } = await import("@/features/profile/completion/components/completion-overview");

const summary = { total: 40, complete: 10, balance: 30, averagePercent: 62, percentComplete: 25 };
const row = (id, percent) => ({ employeeId: id, personId: 100 + id, name: `Person ${id}`, employeeNo: `E${1000 + id}`, percent, missing: ["GRADE"], enteredBy: "Hema" });

describe("CompletionOverview", () => {
  it("shows the average, the balance and the counts", () => {
    render(<CompletionOverview summary={summary} />);
    expect(screen.getByText("62%")).toBeTruthy();
    expect(screen.getByText("38% balance")).toBeTruthy();
    expect(screen.getByText(/40 active employees; 10 are at 100%, 30 still need details/)).toBeTruthy();
    expect(screen.getByRole("progressbar", { name: "Average profile completion" })).toBeTruthy();
  });

  it("has no list card when no list is passed", () => {
    render(<CompletionOverview summary={summary} />);
    expect(screen.queryByText("Lowest completion first, with who entered the employee.")).toBeNull();
  });

  it("lists incomplete profiles linking to the employee profile, with Emp No and who entered them", () => {
    render(<CompletionOverview summary={summary} list={{ rows: [row(3, 20), row(4, 55)], total: 2, page: 1, pageSize: 10 }} />);
    expect(screen.getByRole("link", { name: "Person 3" }).getAttribute("href")).toBe("/hr/employees/3/profile");
    expect(screen.getByText("20%")).toBeTruthy();
    expect(screen.getByText("Emp No E1004 · entered by Hema")).toBeTruthy();
    expect(screen.queryByRole("navigation", { name: "Profiles to complete pages" })).toBeNull();
  });

  it("says so when every profile is complete", () => {
    render(<CompletionOverview summary={summary} list={{ rows: [], total: 0, page: 1, pageSize: 10 }} />);
    expect(screen.getByText("Every profile is complete.")).toBeTruthy();
  });

  it("pages by link: Previous and Next carry ?cpage and are clamped at the ends", () => {
    const { unmount } = render(<CompletionOverview summary={summary} list={{ rows: [row(1, 10)], total: 25, page: 1, pageSize: 10 }} />);
    expect(screen.getByText("Page 1 of 3")).toBeTruthy();
    expect(screen.getByRole("link", { name: "Previous" }).getAttribute("href")).toBe("?cpage=1");
    expect(screen.getByRole("link", { name: "Previous" }).getAttribute("aria-disabled")).toBe("true");
    expect(screen.getByRole("link", { name: "Next" }).getAttribute("href")).toBe("?cpage=2");
    unmount();
    render(<CompletionOverview summary={summary} list={{ rows: [row(1, 10)], total: 25, page: 3, pageSize: 10 }} />);
    expect(screen.getByRole("link", { name: "Next" }).getAttribute("href")).toBe("?cpage=3");
    expect(screen.getByRole("link", { name: "Previous" }).getAttribute("href")).toBe("?cpage=2");
  });
});

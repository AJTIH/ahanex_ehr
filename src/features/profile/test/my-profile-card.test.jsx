// @vitest-environment jsdom
import { describe, expect, it, vi } from "vitest";
import { render, screen } from "@testing-library/react";

vi.mock("next/link", () => ({ default: ({ href, children, ...rest }) => <a href={href} {...rest}>{children}</a> }));

const { MyProfileCard } = await import("@/features/profile/components/my-profile-card");

const term = (patch = {}) => ({
  employeeId: 3, empId: 11, employeeNo: 12, status: "ACTIVE", organization: "Hospital", department: "Nursing", designation: "Staff Nurse",
  termStart: "2024-02-10", termEnd: null, employmentStart: "2020-01-01", ...patch,
});
const card = (patch = {}) => ({ linked: true, fullName: "Anu Thomas", mobile: "9876543210", email: "anu@example.in", dateOfBirth: "1990-01-01", noticePeriodDays: 30, term: term(), ...patch });

describe("MyProfileCard", () => {
  it("shows the name, placement, status and contact facts", () => {
    render(<MyProfileCard card={card()} />);
    expect(screen.getByRole("heading", { name: "Anu Thomas" })).toBeTruthy();
    expect(screen.getByText("Staff Nurse · Nursing")).toBeTruthy();
    expect(screen.getByText("Active")).toBeTruthy();
    expect(screen.getByText("9876543210")).toBeTruthy();
    expect(screen.getByText("anu@example.in")).toBeTruthy();
    expect(screen.getByText("30 days")).toBeTruthy();
  });

  it("shows the term end and a Left status for a former term", () => {
    render(<MyProfileCard card={card({ term: term({ status: "LEFT", termEnd: "2026-03-31" }) })} />);
    expect(screen.getByText("Left")).toBeTruthy();
    expect(screen.getByText(/Term ends 31 Mar 2026/)).toBeTruthy();
  });

  it("says there is no employment when the person has no term, and leaves out the empty facts", () => {
    render(<MyProfileCard card={card({ term: null, mobile: null, email: null, noticePeriodDays: null })} />);
    expect(screen.getByText("No employment on record")).toBeTruthy();
    expect(screen.queryByText("Emp ID")).toBeNull();
    expect(screen.queryByText("Mobile")).toBeNull();
    expect(screen.queryByText("E-mail")).toBeNull();
  });

  it("says no placement yet for a term without department or designation", () => {
    render(<MyProfileCard card={card({ term: term({ department: null, designation: null }) })} />);
    expect(screen.getByText("No placement yet")).toBeTruthy();
  });

  it("uses a singular day for a one-day notice period", () => {
    render(<MyProfileCard card={card({ noticePeriodDays: 1 })} />);
    expect(screen.getByText("1 day")).toBeTruthy();
  });

  it("offers the full profile only when a link is given", () => {
    const { unmount } = render(<MyProfileCard card={card()} />);
    expect(screen.queryByRole("link", { name: /View my full profile/ })).toBeNull();
    unmount();
    render(<MyProfileCard card={card()} profileHref="/hr/employees/3/profile" />);
    expect(screen.getByRole("link", { name: /View my full profile/ }).getAttribute("href")).toBe("/hr/employees/3/profile");
  });

  it("the stacked layout links the mobile number and e-mail", () => {
    render(<MyProfileCard card={card()} stacked />);
    expect(screen.getByRole("link", { name: "9876543210" }).getAttribute("href")).toBe("tel:9876543210");
    expect(screen.getByRole("link", { name: "anu@example.in" }).getAttribute("href")).toBe("mailto:anu@example.in");
  });

  it("falls back to initials when there is no photo", () => {
    render(<MyProfileCard card={card()} />);
    expect(screen.getByText("AT")).toBeTruthy();
  });
});

// @vitest-environment jsdom
import { describe, expect, it, vi } from "vitest";
import { render, screen, within } from "@testing-library/react";

vi.mock("next/link", () => ({ default: ({ href, children, ...rest }) => <a href={href} {...rest}>{children}</a> }));

const { StatutoryRegistrations } = await import("@/features/wage/components/statutory-registrations");

const schemes = [
  { key: "pf", label: "Provident Fund (PF)", registered: true, hasNumber: true, last4: "1234" },
  { key: "esi", label: "ESI", registered: true, hasNumber: true, last4: null },
  { key: "nps", label: "NPS", registered: false, hasNumber: false, last4: null },
  { key: "lwf", label: "Labour Welfare Fund (LWF)", registered: true, hasNumber: true, last4: "9876" },
];
const termOf = (label) => screen.getByText(label, { selector: "dt" }).closest("div");

describe("StatutoryRegistrations", () => {
  it("shows each scheme as Registered or Not registered with the masked last four characters, never a whole number", () => {
    const { container } = render(<StatutoryRegistrations statutory={{ restricted: false, schemes }} employeeId={41} />);
    expect(within(termOf("Provident Fund (PF)")).getByText("Registered")).toBeTruthy();
    expect(within(termOf("Provident Fund (PF)")).getByText("•••• 1234")).toBeTruthy();
    expect(within(termOf("Labour Welfare Fund (LWF)")).getByText("•••• 9876")).toBeTruthy();
    expect(within(termOf("NPS")).getByText("Not registered")).toBeTruthy();
    expect(within(termOf("NPS")).getByText("No number")).toBeTruthy();
    expect(container.textContent).not.toMatch(/KRKCH|\d{8,}/);
  });

  it("says a number is on file when a short one keeps no tail", () => {
    render(<StatutoryRegistrations statutory={{ restricted: false, schemes }} employeeId={41} />);
    expect(within(termOf("ESI")).getByText("Number on file")).toBeTruthy();
  });

  it("points to the amounts below, and to the profile only for someone who can open it", () => {
    const { unmount } = render(<StatutoryRegistrations statutory={{ restricted: false, schemes }} employeeId={41} canOpenProfile />);
    expect(screen.getByText(/The monthly amounts are in Deductions below/)).toBeTruthy();
    expect(screen.getByRole("link", { name: "Open the profile" }).getAttribute("href")).toBe("/hr/employees/41/profile");
    unmount();
    render(<StatutoryRegistrations statutory={{ restricted: false, schemes }} employeeId={41} />);
    expect(screen.queryByRole("link", { name: "Open the profile" })).toBeNull();
  });

  it("explains the right that is missing and shows no scheme when restricted", () => {
    render(<StatutoryRegistrations statutory={{ restricted: true }} employeeId={41} />);
    expect(screen.getByText(/HR\.SENSITIVE\.VIEW/)).toBeTruthy();
    expect(screen.queryByText("Registered")).toBeNull();
    expect(screen.queryByText("Provident Fund (PF)")).toBeNull();
  });
});

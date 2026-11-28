// @vitest-environment jsdom
import { describe, expect, it, vi } from "vitest";
import { render, screen, within } from "@testing-library/react";

vi.mock("next/navigation", () => ({ useRouter: () => ({ refresh: vi.fn(), push: vi.fn() }), usePathname: () => "/users" }));
vi.mock("@/features/user/components/user-row-actions", () => ({ UserRowActions: () => null }));

const { UsersTable } = await import("@/features/user/components/users-table");

const user = (patch = {}) => ({
  id: 1, username: "17673", email: "asha@example.in", display_name: "Asha K", status: "ACTIVE", is_locked: 0, last_login_at: null,
  roles: null, person_id: null, employee_no: null, otp_enabled: 0, sensitive_access: 0, ...patch,
});

const rowOf = (name) => within(screen.getByText(name).closest("tr"));

describe("UsersTable - the Employee column", () => {
  it("shows the Emp No of the linked employee, 'Linked' for a person with no employee record, and 'Not linked' for no person", () => {
    render(
      <UsersTable
        items={[
          user({ id: 1, display_name: "Asha Linked", username: "asha", person_id: 2289, employee_no: 17673 }),
          user({ id: 2, display_name: "Ben Person", username: "ben", person_id: 3000, employee_no: null }),
          user({ id: 3, display_name: "Cara Free", username: "cara", person_id: null }),
        ]}
        canManage
        canRevoke
        currentUserId={99}
      />,
    );
    expect(screen.getByRole("columnheader", { name: "Employee" })).toBeTruthy();
    expect(rowOf("Asha Linked").getByText("17673", { selector: "span.font-mono" })).toBeTruthy();
    expect(rowOf("Ben Person").getByText("Linked")).toBeTruthy();
    expect(rowOf("Cara Free").getByText("Not linked")).toBeTruthy();
  });
});

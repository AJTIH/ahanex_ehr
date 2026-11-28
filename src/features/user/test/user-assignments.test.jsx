// @vitest-environment jsdom
import { beforeEach, describe, expect, it, vi } from "vitest";
import { render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { isDisabled } from "../../../../test-support/dom.js";

vi.mock("@/features/user/actions/user-actions", () => ({ assignRoleAction: vi.fn(), removeAssignmentAction: vi.fn() }));
vi.mock("@/lib/notify", () => ({ notifySaved: vi.fn(), notifyError: vi.fn(), notifyDeleted: vi.fn() }));

const { removeAssignmentAction } = await import("@/features/user/actions/user-actions");
const { UserAssignments, scopeLabel } = await import("@/features/user/components/user-assignments");

const OPTIONS = {
  roles: [{ id: 3, code: "VIEWER", name: "Viewer" }],
  campuses: [{ id: 1, code: "TMC", name: "Travancore Medicity Campus" }],
  organizations: [{ id: 2, code: "TDC", name: "Travancore Dental College", campus_id: 1 }],
  departments: [],
};

const ASSIGNMENTS = [
  { id: 1, role_name: "Viewer", campus_name: "Travancore Medicity Campus", campus_code: "TMC", scope_type: "CAMPUS", scope_id: null, scope_name: null },
  { id: 2, role_name: "Viewer", campus_name: "Travancore Medicity Campus", campus_code: "TMC", scope_type: "ORGANIZATION", scope_id: 2, scope_name: "Travancore Dental College" },
  { id: 3, role_name: "Viewer", campus_name: "Travancore Medicity Campus", campus_code: "TMC", scope_type: "SELF", scope_id: null, scope_name: null },
];

beforeEach(() => vi.clearAllMocks());

describe("scopeLabel", () => {
  it("says nothing for the whole campus and names the other scopes", () => {
    expect(scopeLabel({ scope_type: "CAMPUS" })).toBeNull();
    expect(scopeLabel({ scope_type: "ORGANIZATION", scope_name: "Travancore Dental College" })).toBe("Organization: Travancore Dental College");
    expect(scopeLabel({ scope_type: "DEPARTMENT", scope_name: "Nursing" })).toBe("Department: Nursing");
    expect(scopeLabel({ scope_type: "SELF" })).toBe("Own records");
  });

  it("copes with a row from before scopes existed", () => {
    expect(scopeLabel({})).toBeNull();
  });
});

describe("UserAssignments", () => {
  it("shows each assignment with its scope", () => {
    render(<UserAssignments userId={21} assignments={ASSIGNMENTS} options={OPTIONS} canManageRoles />);
    expect(screen.getByText("Organization: Travancore Dental College")).toBeTruthy();
    expect(screen.getByText("Own records")).toBeTruthy();
    expect(screen.getAllByText("Viewer")).toHaveLength(3);
  });

  it("labels each remove button with the scope so two Viewer rows can be told apart", () => {
    render(<UserAssignments userId={21} assignments={ASSIGNMENTS} options={OPTIONS} canManageRoles />);
    expect(screen.getByRole("button", { name: "Remove Viewer at Travancore Medicity Campus" })).toBeTruthy();
    expect(screen.getByRole("button", { name: "Remove Viewer at Travancore Medicity Campus (Organization: Travancore Dental College)" })).toBeTruthy();
  });

  it("removes the chosen assignment", async () => {
    removeAssignmentAction.mockResolvedValue({ ok: true });
    const user = userEvent.setup();
    render(<UserAssignments userId={21} assignments={ASSIGNMENTS} options={OPTIONS} canManageRoles />);
    await user.click(screen.getByRole("button", { name: /\(Own records\)$/ }));
    await waitFor(() => expect(removeAssignmentAction).toHaveBeenCalledWith(21, 3));
  });

  it("has an Applies to choice and keeps Assign disabled until a role and campus are chosen", () => {
    render(<UserAssignments userId={21} assignments={[]} options={OPTIONS} canManageRoles />);
    expect(screen.getByText("Applies to")).toBeTruthy();
    expect(screen.getByText("Every organization on the campus.")).toBeTruthy();
    expect(isDisabled(screen.getByRole("button", { name: "Assign" }))).toBe(true);
  });

  it("without ROLE.EDIT it only lists: no remove buttons and no assign form", () => {
    render(<UserAssignments userId={21} assignments={ASSIGNMENTS} options={OPTIONS} canManageRoles={false} />);
    expect(screen.queryByRole("button", { name: /Remove/ })).toBeNull();
    expect(screen.queryByRole("button", { name: "Assign" })).toBeNull();
  });

  it("says when no role is assigned", () => {
    render(<UserAssignments userId={21} assignments={[]} options={OPTIONS} canManageRoles={false} />);
    expect(screen.getByText(/No roles assigned/)).toBeTruthy();
  });
});

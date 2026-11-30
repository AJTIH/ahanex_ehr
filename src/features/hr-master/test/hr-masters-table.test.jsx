// @vitest-environment jsdom
import { describe, expect, it } from "vitest";
import { render, screen, within } from "@testing-library/react";
import { HR_MASTER_LIST_LIMIT } from "@/features/hr-master/constants/hr-masters";
import { HrMastersTable } from "@/features/hr-master/components/hr-masters-table";

const religion = (id, name, active = 1) => ({ id, campus_id: 1, name, parent_id: null, parent_name: null, extra: null, is_active: active });
const locality = (id, name) => ({ id, campus_id: 1, name, parent_id: 5, parent_name: "Kollam", extra: "691001", is_active: 1 });

describe("HrMastersTable", () => {
  it("shows name and status for a flat list, with no parent or PIN column", () => {
    render(<HrMastersTable masterKey="religions" items={[religion(1, "Hindu"), religion(2, "Old faith", 0)]} canManage />);
    expect(screen.getByText("Hindu")).toBeTruthy();
    expect(screen.queryByRole("columnheader", { name: "District" })).toBeNull();
    expect(screen.queryByRole("columnheader", { name: "PIN code" })).toBeNull();
    expect(within(screen.getByText("Old faith").closest("tr")).getByText("Inactive")).toBeTruthy(); // the tab is also called Inactive
  });

  it("shows the parent and the PIN code columns for localities", () => {
    render(<HrMastersTable masterKey="localities" items={[locality(1, "Edanad")]} canManage />);
    expect(screen.getByRole("columnheader", { name: "District" })).toBeTruthy();
    expect(screen.getByRole("columnheader", { name: "PIN code" })).toBeTruthy();
    expect(screen.getAllByText("Kollam").length).toBeGreaterThan(0);
    expect(screen.getByText("691001")).toBeTruthy();
  });

  it("labels the link Edit or View by the user's right", () => {
    const { unmount } = render(<HrMastersTable masterKey="religions" items={[religion(1, "Hindu")]} canManage />);
    expect(screen.getByRole("link", { name: "Edit Hindu" }).getAttribute("href")).toBe("/settings/hrm/masters/religions/1/edit");
    unmount();
    render(<HrMastersTable masterKey="religions" items={[religion(1, "Hindu")]} canManage={false} />);
    expect(screen.getByRole("link", { name: "View Hindu" })).toBeTruthy();
  });

  it("shows the cut-off notice only when the list is at the limit", () => {
    const some = Array.from({ length: 3 }, (_, i) => locality(i + 1, `Place ${i}`));
    const { unmount } = render(<HrMastersTable masterKey="localities" items={some} canManage />);
    expect(screen.queryByRole("status")).toBeNull();
    unmount();
    const full = Array.from({ length: HR_MASTER_LIST_LIMIT }, (_, i) => locality(i + 1, `Place ${i}`));
    render(<HrMastersTable masterKey="localities" items={full} canManage />);
    expect(screen.getByRole("status").textContent).toContain(`Showing the first ${HR_MASTER_LIST_LIMIT.toLocaleString("en-US")} rows`);
  });

  it("says there are none yet", () => {
    render(<HrMastersTable masterKey="banks" items={[]} canManage />);
    expect(screen.getByText("No banks yet — add one to get started.")).toBeTruthy();
  });
});

// @vitest-environment jsdom
import { describe, expect, it, vi } from "vitest";
import { render, screen } from "@testing-library/react";
import { isDisabled } from "../../../../test-support/dom.js";

vi.mock("next/link", () => ({ default: ({ href, children, ...rest }) => <a href={href} {...rest}>{children}</a> }));

const { Pager } = await import("@/components/common/pager");

const props = { basePath: "/settings/audit", pageSize: 50, noun: "entries" };

describe("Pager", () => {
  it("says which rows are shown and links to the previous and next page, keeping the filters", () => {
    render(<Pager {...props} page={2} total={230} params={{ eventType: "LOGIN_FAILED", q: "", from: "2026-10-01" }} />);
    expect(screen.getByText("Showing 51–100 of 230 entries")).toBeTruthy();
    expect(screen.getByText("Page 2 of 5")).toBeTruthy();
    expect(screen.getByRole("link", { name: /Previous/ }).getAttribute("href")).toBe("/settings/audit?eventType=LOGIN_FAILED&from=2026-10-01");
    expect(screen.getByRole("link", { name: /Next/ }).getAttribute("href")).toBe("/settings/audit?eventType=LOGIN_FAILED&from=2026-10-01&page=3");
  });

  it("the first page has no Previous link and the last has no Next link", () => {
    const { unmount } = render(<Pager {...props} page={1} total={230} />);
    expect(screen.queryByRole("link", { name: /Previous/ })).toBeNull();
    expect(isDisabled(screen.getByRole("button", { name: /Previous/ }))).toBe(true);
    expect(screen.getByRole("link", { name: /Next/ }).getAttribute("href")).toBe("/settings/audit?page=2");
    unmount();
    render(<Pager {...props} page={5} total={230} />);
    expect(screen.queryByRole("link", { name: /Next/ })).toBeNull();
    expect(isDisabled(screen.getByRole("button", { name: /Next/ }))).toBe(true);
  });

  it("the link back to page 1 carries no page parameter", () => {
    render(<Pager {...props} page={2} total={120} />);
    expect(screen.getByRole("link", { name: /Previous/ }).getAttribute("href")).toBe("/settings/audit");
  });

  it("pages under its own query key and leaves another list's page key alone", () => {
    render(<Pager {...props} page={2} total={230} pageKey="dpage" params={{ departmentId: 31, page: 3, dq: "icu" }} />);
    // The other list's `page` (3) is kept as a filter; only `dpage` moves.
    expect(screen.getByRole("link", { name: /Previous/ }).getAttribute("href")).toBe("/settings/audit?departmentId=31&page=3&dq=icu");
    expect(screen.getByRole("link", { name: /Next/ }).getAttribute("href")).toBe("/settings/audit?departmentId=31&page=3&dq=icu&dpage=3");
  });

  it("says so when there is nothing to show", () => {
    render(<Pager {...props} page={1} total={0} />);
    expect(screen.getByText("No entries")).toBeTruthy();
    expect(screen.getByText("Page 1 of 1")).toBeTruthy();
  });
});

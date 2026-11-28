// @vitest-environment jsdom
import { beforeEach, describe, expect, it, vi } from "vitest";
import { render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";

// The bell: unread badge (capped "99+" - AW4), the newest notifications in the slide-in panel, Mark as read / Mark all read.
const refresh = vi.hoisted(() => vi.fn());
vi.mock("next/navigation", () => ({ useRouter: () => ({ refresh, push: vi.fn() }) }));
vi.mock("@/features/notification/actions/notification-actions", () => ({
  markNotificationReadAction: vi.fn(async (id) => ({ id, read: true })),
  markAllNotificationsReadAction: vi.fn(async () => ({ marked: 2 })),
}));
vi.mock("@/lib/notify", () => ({ notifyError: vi.fn() }));

const actions = await import("@/features/notification/actions/notification-actions");
const { NotificationBell, badgeText } = await import("@/features/notification/components/notification-bell");

const empty = { notifications: [], unreadCount: 0 };
const withItems = {
  unreadCount: 120,
  notifications: [
    { id: 1, title: "Waiting for you: APR-2026-000012", body: "Document sent by Ravi needs your decision.", href: "/approvals/55", createdAt: "2026-10-27T04:00:00Z", read: false },
    { id: 2, title: "APR-2026-000010 approved", body: "Your document was approved.", href: "https://evil.example/x", createdAt: "2026-10-26T04:00:00Z", read: true },
  ],
};

beforeEach(() => vi.clearAllMocks());

describe("NotificationBell", () => {
  it("shows no badge and an empty state when there is nothing", async () => {
    render(<NotificationBell summary={empty} />);
    const button = screen.getByRole("button", { name: "Notifications" });
    expect(button.textContent).toBe("");
    await userEvent.click(button);
    expect(screen.getByText(/all caught up/i)).toBeTruthy();
    expect(screen.queryByRole("button", { name: /Mark all read/ })).toBeNull();
  });

  it("caps the badge at 99+ and lists notifications in the slide-in panel", async () => {
    render(<NotificationBell summary={withItems} />);
    const button = screen.getByRole("button", { name: "Notifications, 120 unread" });
    expect(button.textContent).toBe("99+");
    await userEvent.click(button);
    expect(screen.getByText("Waiting for you: APR-2026-000012")).toBeTruthy();
    expect(screen.getByRole("link", { name: /See all notifications/ }).getAttribute("href")).toBe("/notifications");
  });

  it("links only to internal paths: an external link is shown without a link", async () => {
    render(<NotificationBell summary={withItems} />);
    await userEvent.click(screen.getByRole("button", { name: /Notifications, 120 unread/ }));
    expect(screen.getByRole("link", { name: /Waiting for you: APR-2026-000012/ }).getAttribute("href")).toBe("/approvals/55");
    expect(screen.queryByRole("link", { name: /APR-2026-000010 approved/ })).toBeNull();
    expect(screen.getByText("APR-2026-000010 approved")).toBeTruthy();
  });

  it("marks one as read (a read row has no such button)", async () => {
    render(<NotificationBell summary={withItems} />);
    await userEvent.click(screen.getByRole("button", { name: /Notifications, 120 unread/ }));
    expect(screen.queryByRole("button", { name: 'Mark "APR-2026-000010 approved" as read' })).toBeNull();
    await userEvent.click(screen.getByRole("button", { name: 'Mark "Waiting for you: APR-2026-000012" as read' }));
    expect(actions.markNotificationReadAction).toHaveBeenCalledWith(1);
    await vi.waitFor(() => expect(refresh).toHaveBeenCalled());
  });

  it("marks all as read", async () => {
    render(<NotificationBell summary={withItems} />);
    await userEvent.click(screen.getByRole("button", { name: /Notifications, 120 unread/ }));
    await userEvent.click(screen.getByRole("button", { name: /Mark all read/ }));
    expect(actions.markAllNotificationsReadAction).toHaveBeenCalled();
  });

  it("badgeText", () => {
    expect(badgeText(7)).toBe("7");
    expect(badgeText(99)).toBe("99");
    expect(badgeText(100)).toBe("99+");
  });
});

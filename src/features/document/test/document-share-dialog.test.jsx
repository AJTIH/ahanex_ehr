// @vitest-environment jsdom
import { beforeEach, describe, expect, it, vi } from "vitest";
import { render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";

vi.mock("@/hooks/use-online-status", () => ({ useOnlineStatus: () => true }));
vi.mock("@/lib/notify", () => ({ notifyError: vi.fn() }));
vi.mock("@/features/document/actions/document-share-actions", () => ({
  searchShareRecipientsAction: vi.fn(async () => [{ id: 9, name: "Meera", username: "meera" }]),
  sendDocumentLinkAction: vi.fn(async () => ({ ok: true })),
}));

const actions = await import("@/features/document/actions/document-share-actions");
const { DocumentShareDialog } = await import("@/features/document/components/document-share-dialog");

beforeEach(() => vi.clearAllMocks());

describe("DocumentShareDialog", () => {
  it("renders nothing for a user who holds no send right", () => {
    const { container } = render(<DocumentShareDialog documentId={5} channels={[]} />);
    expect(container.innerHTML).toBe("");
  });

  it("searches, picks a person and sends by the chosen channel — only a user id goes to the server", async () => {
    render(<DocumentShareDialog documentId={5} channels={["EMAIL"]} />);
    await userEvent.click(screen.getByRole("button", { name: /send link/i }));
    await userEvent.type(screen.getByLabelText("Find a person"), "mee");
    await userEvent.click(screen.getByRole("button", { name: "Search" }));
    expect(actions.searchShareRecipientsAction).toHaveBeenCalledWith({ documentId: 5, channel: "EMAIL", q: "mee" });
    await userEvent.click(await screen.findByRole("button", { name: /Meera/ }));
    const dialog = screen.getByRole("dialog");
    await userEvent.click(Array.from(dialog.querySelectorAll("button")).find((b) => b.textContent === "Send link"));
    expect(actions.sendDocumentLinkAction).toHaveBeenCalledWith({ documentId: 5, recipientUserId: 9, channel: "EMAIL" });
    expect(await screen.findByText(/Sent to Meera by E-mail/)).toBeTruthy();
  });

  it("the send button stays off until a person is chosen", async () => {
    render(<DocumentShareDialog documentId={5} channels={["EMAIL"]} />);
    await userEvent.click(screen.getByRole("button", { name: /send link/i }));
    const dialog = screen.getByRole("dialog");
    expect(Array.from(dialog.querySelectorAll("button")).find((b) => b.textContent === "Send link").disabled).toBe(true);
  });
});

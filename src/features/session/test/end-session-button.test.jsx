// @vitest-environment jsdom
import { beforeEach, describe, expect, it, vi } from "vitest";
import { render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";

const refresh = vi.fn();
vi.mock("next/navigation", () => ({ useRouter: () => ({ push: vi.fn(), back: vi.fn(), refresh }) }));
vi.mock("@/features/session/actions/session-actions", () => ({ endSessionAction: vi.fn() }));
vi.mock("@/lib/notify", () => ({ notifySaved: vi.fn(), notifyError: vi.fn() }));

const { endSessionAction } = await import("@/features/session/actions/session-actions");
const { notifyError } = await import("@/lib/notify");
const { actionError } = await import("@/lib/action-result");
const { errors } = await import("@/lib/errors");
const { EndSessionButton } = await import("@/features/session/components/end-session-button");

const setup = () => userEvent.setup({ pointerEventsCheck: 0 });
async function openDialog(user) {
  render(<EndSessionButton sessionId={77} username="asha" />);
  await user.click(screen.getByRole("button", { name: "End session of asha" }));
  await screen.findByText("End this session?");
}

beforeEach(() => vi.clearAllMocks());

describe("EndSessionButton", () => {
  it("asks first and names the user; nothing is ended yet", async () => {
    await openDialog(setup());
    expect(screen.getByText(/asha is signed out of this device at once/)).toBeTruthy();
    expect(endSessionAction).not.toHaveBeenCalled();
  });

  it("Cancel closes the dialog without ending the session", async () => {
    const user = setup();
    await openDialog(user);
    await user.click(screen.getByRole("button", { name: "Cancel" }));
    await waitFor(() => expect(screen.queryByText("End this session?")).toBeNull());
    expect(endSessionAction).not.toHaveBeenCalled();
  });

  it("confirming ends that session, closes the dialog and refreshes the list", async () => {
    endSessionAction.mockResolvedValue({ ok: true });
    const user = setup();
    await openDialog(user);
    await user.click(screen.getByRole("button", { name: "End session" }));
    await waitFor(() => expect(refresh).toHaveBeenCalledTimes(1));
    expect(endSessionAction).toHaveBeenCalledWith(77);
    await waitFor(() => expect(screen.queryByText("End this session?")).toBeNull());
    expect(notifyError).not.toHaveBeenCalled();
  });

  it("a refusal from the server is reported and the list is not refreshed", async () => {
    endSessionAction.mockResolvedValue(actionError(errors.forbidden("You cannot end your own session here.")));
    const user = setup();
    await openDialog(user);
    await user.click(screen.getByRole("button", { name: "End session" }));
    await waitFor(() => expect(notifyError).toHaveBeenCalledWith("Couldn't end the session", "You cannot end your own session here."));
    expect(refresh).not.toHaveBeenCalled();
  });
});

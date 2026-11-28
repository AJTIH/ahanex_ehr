// @vitest-environment jsdom
import { beforeEach, describe, expect, it, vi } from "vitest";
import { render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { isDisabled, slotOf } from "../../../../test-support/dom.js";

const refresh = vi.fn();
vi.mock("next/navigation", () => ({ useRouter: () => ({ refresh, push: vi.fn() }) }));
vi.mock("@/features/file/actions/file-actions", () => ({ saveFileLocationAction: vi.fn(), testFileLocationAction: vi.fn() }));
vi.mock("@/lib/notify", () => ({ notifySaved: vi.fn(), notifyError: vi.fn() }));
const { saveFileLocationAction, testFileLocationAction } = await import("@/features/file/actions/file-actions");
const { notifyError, notifySaved } = await import("@/lib/notify");
const { actionError } = await import("@/lib/action-result");
const { errors } = await import("@/lib/errors");
const { FileLocationCard } = await import("@/features/file/components/file-location-card");

const SFTP = { driver: "sftp", sftpHost: "10.0.0.50", sftpPort: "22", sftpBaseDir: "/data/chams", localDir: "storage" };
const SOURCE = { driver: ".env", sftpHost: ".env", sftpPort: ".env", sftpBaseDir: "database", localDir: "default" };
const SECRETS = { sftpPassword: true, sftpHostKeyPin: true, encryptionKey: true, tokenSecret: true };

const show = (props = {}) =>
  render(<FileLocationCard location={SFTP} source={SOURCE} secrets={SECRETS} activeFiles={0} localAllowed {...props} />);
const button = (name) => screen.getByRole("button", { name });

beforeEach(() => Object.defineProperty(window.navigator, "onLine", { configurable: true, get: () => true }));

describe("FileLocationCard", () => {
  it("shows the saved SFTP location in labelled fields", () => {
    show();
    expect(screen.getByLabelText("Host or IP address").value).toBe("10.0.0.50");
    expect(screen.getByLabelText("Port").value).toBe("22");
    expect(screen.getByLabelText("Folder on the storage server").value).toBe("/data/chams");
    expect(screen.queryByLabelText("Folder on this server")).toBeNull();
  });

  it("tells where each value currently comes from", () => {
    show();
    expect(screen.getByText("Host (from .env)")).toBeTruthy();
    expect(screen.getByText(/limited to this folder\./)).toBeTruthy(); // base dir is saved, so no "(from .env)"
  });

  it("shows secrets only as set / not set — never a value", () => {
    show({ secrets: { ...SECRETS, sftpPassword: false } });
    expect(screen.getByText("SFTP password: not set")).toBeTruthy();
    expect(screen.getByText("Host-key pin: set")).toBeTruthy();
    expect(screen.getByText("Encryption key: set")).toBeTruthy();
    expect(document.body.textContent).not.toMatch(/TOP-SECRET/);
  });

  it("switching to a local folder swaps the fields", async () => {
    const user = userEvent.setup();
    show();
    await user.click(screen.getByRole("combobox", { name: "Stored on" }));
    await user.click(await screen.findByRole("option", { name: /Folder on this server/ }));
    expect(screen.getByLabelText("Folder on this server")).toBeTruthy();
    expect(screen.queryByLabelText("Host or IP address")).toBeNull();
    expect(screen.queryByText(/SFTP password/)).toBeNull(); // not relevant for a local folder
  });

  it("does not offer a local folder where it is not allowed (production)", async () => {
    const user = userEvent.setup();
    show({ localAllowed: false });
    await user.click(screen.getByRole("combobox", { name: "Stored on" }));
    expect(await screen.findByRole("option", { name: /Storage server/ })).toBeTruthy();
    expect(screen.queryByRole("option", { name: /Folder on this server/ })).toBeNull();
  });

  it("validates in the browser with shadcn FieldError and does not save", async () => {
    const user = userEvent.setup();
    show();
    const host = screen.getByLabelText("Host or IP address");
    await user.clear(host);
    await user.clear(screen.getByLabelText("Folder on the storage server"));
    await user.click(button("Save location"));
    expect(slotOf(await screen.findByText("Enter the storage server's host name or IP address."))).toBe("field-error");
    expect(screen.getByText("Enter the folder on the storage server.")).toBeTruthy();
    expect(saveFileLocationAction).not.toHaveBeenCalled();
  });

  it("rejects a folder with .. or a relative path", async () => {
    const user = userEvent.setup();
    show();
    const folder = screen.getByLabelText("Folder on the storage server");
    await user.clear(folder);
    await user.type(folder, "data/../etc");
    await user.click(button("Save location"));
    expect(await screen.findByText(/absolute folder path/)).toBeTruthy();
  });

  it("saves the typed values, toasts and refreshes", async () => {
    saveFileLocationAction.mockResolvedValue({ changed: ["sftpHost"] });
    const user = userEvent.setup();
    show();
    const host = screen.getByLabelText("Host or IP address");
    await user.clear(host);
    await user.type(host, "10.0.0.77");
    await user.click(button("Save location"));
    await waitFor(() => expect(refresh).toHaveBeenCalled());
    expect(saveFileLocationAction).toHaveBeenCalledWith(expect.objectContaining({ driver: "sftp", sftpHost: "10.0.0.77", sftpBaseDir: "/data/chams" }));
    expect(notifySaved).toHaveBeenCalled();
  });

  it("shows the server's refusal (e.g. files exist) inline and as a toast", async () => {
    saveFileLocationAction.mockResolvedValue(actionError(errors.conflict("2 stored files are at the current location.")));
    const user = userEvent.setup();
    show();
    const host = screen.getByLabelText("Host or IP address");
    await user.clear(host);
    await user.type(host, "10.0.0.78");
    await user.click(button("Save location"));
    expect(await screen.findByText("2 stored files are at the current location.")).toBeTruthy();
    expect(notifyError).toHaveBeenCalledWith("Couldn't save the storage location", "2 stored files are at the current location.");
  });

  it("Test connection checks the typed values, never saves, and reports success", async () => {
    testFileLocationAction.mockResolvedValue({ ok: true });
    const user = userEvent.setup();
    show();
    await user.click(button("Test connection"));
    expect(await screen.findByText(/Connection works/)).toBeTruthy();
    expect(testFileLocationAction).toHaveBeenCalledWith(expect.objectContaining({ driver: "sftp", sftpHost: "10.0.0.50" }));
    expect(saveFileLocationAction).not.toHaveBeenCalled();
  });

  it("Test connection shows the safe failure reason", async () => {
    testFileLocationAction.mockResolvedValue({ ok: false, reason: "The SFTP password is not set in .env (SFTP_PASSWORD)." });
    const user = userEvent.setup();
    show();
    await user.click(button("Test connection"));
    expect(await screen.findByText(/SFTP_PASSWORD/)).toBeTruthy();
  });

  it("Test connection does not run on invalid input", async () => {
    const user = userEvent.setup();
    show();
    await user.clear(screen.getByLabelText("Host or IP address"));
    await user.click(button("Test connection"));
    expect(await screen.findByText("Enter the storage server's host name or IP address.")).toBeTruthy();
    expect(testFileLocationAction).not.toHaveBeenCalled();
  });

  it("LOCKED while files exist: fields and Save are disabled, with the reason", async () => {
    show({ activeFiles: 3 });
    expect(isDisabled(screen.getByLabelText("Host or IP address"))).toBe(true);
    expect(isDisabled(button("Save location"))).toBe(true);
    expect(screen.getByText(/3 stored files are at the current location, so it is locked/)).toBeTruthy();
  });

  it("uses singular wording for one file", () => {
    show({ activeFiles: 1 });
    expect(screen.getByText(/1 stored file is at the current location/)).toBeTruthy();
  });

  it("is disabled and says so when offline", () => {
    Object.defineProperty(window.navigator, "onLine", { configurable: true, get: () => false });
    show();
    expect(screen.getByText(/offline/)).toBeTruthy();
    expect(isDisabled(button("Save location"))).toBe(true);
    expect(isDisabled(button("Test connection"))).toBe(true);
  });
});

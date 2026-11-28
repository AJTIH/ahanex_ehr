// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { render, screen, waitFor } from "@testing-library/react";

vi.mock("@/features/profile/actions/document-actions", () => ({ openPhotoAction: vi.fn() }));

const { openPhotoAction } = await import("@/features/profile/actions/document-actions");
const { actionError } = await import("@/lib/action-result");
const { errors } = await import("@/lib/errors");
const { EmployeeAvatar, initialsOf } = await import("@/features/employee/components/employee-avatar");

const fetchMock = vi.fn();

beforeEach(() => {
  vi.clearAllMocks();
  vi.stubGlobal("fetch", fetchMock);
  URL.createObjectURL = vi.fn(() => "blob:photo");
  URL.revokeObjectURL = vi.fn();
});
afterEach(() => vi.unstubAllGlobals());

describe("initialsOf", () => {
  it("takes the first letter of at most the first two words, upper-cased", () => {
    expect(initialsOf("asha  menon")).toBe("AM");
    expect(initialsOf("Asha Kumari Menon")).toBe("AK");
    expect(initialsOf("Asha")).toBe("A");
  });
  it("is empty for a missing name", () => {
    expect(initialsOf(null)).toBe("");
    expect(initialsOf(undefined)).toBe("");
    expect(initialsOf("   ")).toBe("");
  });
});

describe("EmployeeAvatar", () => {
  it("shows the initials and never asks the server when the viewer may not open photos", () => {
    render(<EmployeeAvatar personId={5} name="Asha Menon" documentId={9} canOpen={false} />);
    expect(screen.getByText("AM")).toBeTruthy();
    expect(openPhotoAction).not.toHaveBeenCalled();
  });

  it("shows the initials and never asks the server when the person has no photo", () => {
    render(<EmployeeAvatar personId={5} name="Asha Menon" documentId={null} canOpen />);
    expect(screen.getByText("AM")).toBeTruthy();
    expect(openPhotoAction).not.toHaveBeenCalled();
  });

  it("asks for a one-time link, fetches the picture without caching and shows it from a blob (not by address)", async () => {
    openPhotoAction.mockResolvedValue({ url: "/api/files/once/abc", mime: "image/jpeg" });
    fetchMock.mockResolvedValue({ ok: true, blob: async () => new Blob(["x"]) });
    render(<EmployeeAvatar personId={5} name="Asha Menon" documentId={9} canOpen />);
    await waitFor(() => expect(URL.createObjectURL).toHaveBeenCalledTimes(1));
    expect(openPhotoAction).toHaveBeenCalledWith(5);
    expect(fetchMock).toHaveBeenCalledWith("/api/files/once/abc", { cache: "no-store" });
  });

  it("keeps the initials when the server refuses the link", async () => {
    openPhotoAction.mockResolvedValue(actionError(errors.forbidden("No access.")));
    render(<EmployeeAvatar personId={5} name="Asha Menon" documentId={9} canOpen />);
    await waitFor(() => expect(openPhotoAction).toHaveBeenCalled());
    expect(URL.createObjectURL).not.toHaveBeenCalled();
    expect(screen.getByText("AM")).toBeTruthy();
  });

  it("keeps the initials when the picture cannot be fetched", async () => {
    openPhotoAction.mockResolvedValue({ url: "/api/files/once/abc", mime: "image/png" });
    fetchMock.mockResolvedValue({ ok: false });
    render(<EmployeeAvatar personId={5} name="Asha Menon" documentId={9} canOpen />);
    await waitFor(() => expect(fetchMock).toHaveBeenCalled());
    expect(URL.createObjectURL).not.toHaveBeenCalled();
    expect(screen.getByText("AM")).toBeTruthy();
  });

  it("releases the blob address when it is removed", async () => {
    openPhotoAction.mockResolvedValue({ url: "/u", mime: "image/png" });
    fetchMock.mockResolvedValue({ ok: true, blob: async () => new Blob(["x"]) });
    const { unmount } = render(<EmployeeAvatar personId={5} name="Asha Menon" documentId={9} canOpen />);
    await waitFor(() => expect(URL.createObjectURL).toHaveBeenCalled());
    unmount();
    expect(URL.revokeObjectURL).toHaveBeenCalledWith("blob:photo");
  });
});

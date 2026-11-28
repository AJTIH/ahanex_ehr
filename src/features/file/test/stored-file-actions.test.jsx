// @vitest-environment jsdom
import { beforeEach, describe, expect, it, vi } from "vitest";
import { render, screen } from "@testing-library/react";

vi.mock("next/navigation", () => ({ useRouter: () => ({ refresh: vi.fn() }) }));
vi.mock("@/features/file/actions/file-actions", () => ({ deleteFileAction: vi.fn() }));
vi.mock("@/features/document/actions/doc-step-up-actions", () => ({ describeDocFileOtpAction: vi.fn(), verifyDocFileOtpAction: vi.fn(), sendDocOtpAction: vi.fn() }));
vi.mock("@/lib/notify", () => ({ notifyDeleted: vi.fn(), notifyError: vi.fn() }));
vi.mock("@/features/file/components/file-viewer-dialog", () => ({ FileViewerDialog: () => null }));
const { StoredFileActions } = await import("@/features/file/components/stored-file-actions");

const file = (patch = {}) => ({ id: 7, original_name: "policy.pdf", mime_type: "application/pdf", sensitivity: "NORMAL", ...patch });
const ALL = { view: true, download: true, delete: true };
const has = (name) => screen.queryByRole("button", { name }) !== null;

beforeEach(() => Object.defineProperty(window.navigator, "onLine", { configurable: true, get: () => true }));

describe("StoredFileActions follows the File options", () => {
  it("shows View, Download and Delete when everything is on", () => {
    render(<StoredFileActions file={file()} viewerName="A" allow={ALL} />);
    expect([has("View policy.pdf"), has("Download policy.pdf"), has("Delete policy.pdf")]).toEqual([true, true, true]);
  });

  it.each([
    ["view", { ...ALL, view: false }, [false, true, true]],
    ["download", { ...ALL, download: false }, [true, false, true]],
    ["delete", { ...ALL, delete: false }, [true, true, false]],
  ])("hides only the %s button when that option is off", (_name, allow, expected) => {
    render(<StoredFileActions file={file()} viewerName="A" allow={allow} />);
    expect([has("View policy.pdf"), has("Download policy.pdf"), has("Delete policy.pdf")]).toEqual(expected);
  });

  it("a view-only PDF can be viewed but never downloaded, whatever the option says", () => {
    render(<StoredFileActions file={file({ sensitivity: "VIEW_ONLY" })} viewerName="A" allow={ALL} />);
    expect(has("View policy.pdf")).toBe(true);
    expect(has("Download policy.pdf")).toBe(false);
  });

  it("offers View for images and PDFs only", () => {
    render(<StoredFileActions file={file({ original_name: "sheet.xlsx", mime_type: "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet" })} viewerName="A" allow={ALL} />);
    expect(has("View sheet.xlsx")).toBe(false);
    expect(has("Download sheet.xlsx")).toBe(true);
  });

  it("defaults to everything on when no options are passed", () => {
    render(<StoredFileActions file={file()} viewerName="A" />);
    expect(has("Download policy.pdf")).toBe(true);
  });
});

// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { act, fireEvent, render, screen } from "@testing-library/react";
import { isDisabled } from "../../../../test-support/dom.js";

vi.mock("@/lib/notify", () => ({ notifyError: vi.fn(), notifySaved: vi.fn() }));
const { notifyError } = await import("@/lib/notify");
const { FileUpload } = await import("@/components/common/file-upload");

// A controllable XMLHttpRequest: tests drive progress and the server's answer by hand.
let xhr;
class FakeXhr {
  constructor() {
    xhr = this;
    this.upload = {};
    this.sent = null;
  }
  open(method, url) { this.method = method; this.url = url; }
  send(body) { this.sent = body; }
  answer(status, body) { this.status = status; this.response = body; this.onload(); }
}

function setOnline(value) {
  Object.defineProperty(window.navigator, "onLine", { configurable: true, get: () => value });
}
const pick = (file) => fireEvent.change(screen.getByLabelText("File"), { target: { files: [file] } });
const pdf = (size = 10, name = "policy.pdf") => new File([new Uint8Array(size)], name, { type: "application/pdf" });

beforeEach(() => {
  setOnline(true);
  vi.stubGlobal("XMLHttpRequest", FakeXhr);
});
afterEach(() => vi.unstubAllGlobals());

describe("FileUpload", () => {
  it("needs a file before Upload is enabled", () => {
    render(<FileUpload purpose="STORAGE_CHECK" maxMb={1} />);
    expect(isDisabled(screen.getByRole("button", { name: "Upload" }))).toBe(true);
    pick(pdf());
    expect(isDisabled(screen.getByRole("button", { name: "Upload" }))).toBe(false);
  });

  it("refuses an oversize file immediately, with the shadcn FieldError, and never uploads it", () => {
    render(<FileUpload purpose="STORAGE_CHECK" maxMb={1} />);
    pick(pdf(2 * 1024 * 1024));
    const message = screen.getByText("The file is too large. The limit is 1 MB.");
    expect(message.getAttribute("data-slot")).toBe("field-error");
    expect(isDisabled(screen.getByRole("button", { name: "Upload" }))).toBe(true);
  });

  it("posts the file to the purpose's upload route and shows progress, then the scanning phase", () => {
    render(<FileUpload purpose="STORAGE_CHECK" maxMb={1} />);
    pick(pdf());
    fireEvent.click(screen.getByRole("button", { name: "Upload" }));

    expect(xhr.method).toBe("POST");
    expect(xhr.url).toBe("/api/files/upload?purpose=STORAGE_CHECK");
    expect(xhr.sent.get("file").name).toBe("policy.pdf");

    act(() => xhr.upload.onprogress({ lengthComputable: true, loaded: 25, total: 100 }));
    expect(screen.getByText("Uploading… 25%")).toBeTruthy();
    expect(isDisabled(screen.getByRole("button", { name: "Working…" }))).toBe(true);

    act(() => xhr.upload.onload());
    expect(screen.getByText("Scanning for viruses and encrypting…")).toBeTruthy();
  });

  it("reports success to the caller and resets", () => {
    const onUploaded = vi.fn();
    render(<FileUpload purpose="STORAGE_CHECK" maxMb={1} onUploaded={onUploaded} />);
    pick(pdf());
    fireEvent.click(screen.getByRole("button", { name: "Upload" }));
    act(() => xhr.answer(201, { success: true, data: { id: 9, name: "policy.pdf" } }));

    expect(onUploaded).toHaveBeenCalledWith({ id: 9, name: "policy.pdf" });
    expect(isDisabled(screen.getByRole("button", { name: "Upload" }))).toBe(true); // file cleared
  });

  it("shows the server's refusal (virus, wrong type, limit) inline and as a toast", () => {
    render(<FileUpload purpose="STORAGE_CHECK" maxMb={1} />);
    pick(pdf());
    fireEvent.click(screen.getByRole("button", { name: "Upload" }));
    act(() => xhr.answer(400, { success: false, message: "The file was blocked because the virus scan found a threat." }));

    expect(screen.getByText("The file was blocked because the virus scan found a threat.")).toBeTruthy();
    expect(notifyError).toHaveBeenCalledWith("Couldn't upload the file", "The file was blocked because the virus scan found a threat.");
    expect(isDisabled(screen.getByRole("button", { name: "Upload" }))).toBe(false); // can try another file
  });

  it("explains a network failure", () => {
    render(<FileUpload purpose="STORAGE_CHECK" maxMb={1} />);
    pick(pdf());
    fireEvent.click(screen.getByRole("button", { name: "Upload" }));
    act(() => xhr.onerror());
    expect(screen.getByText(/Check your connection/)).toBeTruthy();
  });

  it("is disabled and says so while offline (no queued uploads)", () => {
    setOnline(false);
    render(<FileUpload purpose="STORAGE_CHECK" maxMb={1} />);
    pick(pdf());
    expect(isDisabled(screen.getByRole("button", { name: "Upload" }))).toBe(true);
    expect(screen.getByText(/offline/)).toBeTruthy();
  });
});

// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { act, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { isDisabled } from "../../../../test-support/dom.js";

const { DocumentFilesUploader } = await import("@/features/document/components/document-files-uploader");

const MB = 1024 * 1024;
const onChange = vi.fn();
const onBusy = vi.fn();
const fetchMock = vi.fn();

// What the upload route answers (src/app/api/files/upload/route.js -> lib/api/handler).
const stored = (id) => ({ status: 201, json: async () => ({ success: true, data: { id, name: "x", size: 1, mime: "application/pdf" } }) });
const refused = (status, message) => ({ status, json: async () => ({ success: false, message, code: "VALIDATION_ERROR" }) });
// A promise the test settles by hand, to look at the component while a file is still on its way.
function deferred() {
  let resolve;
  let reject;
  const promise = new Promise((res, rej) => {
    resolve = res;
    reject = rej;
  });
  return { promise, resolve, reject };
}

function setOnline(value) {
  Object.defineProperty(window.navigator, "onLine", { configurable: true, get: () => value });
}
const pdf = (name = "a.pdf", bytes = 2048) => new File([new Uint8Array(bytes)], name, { type: "application/pdf" });
// A file that only CLAIMS a size, so the test does not allocate tens of megabytes.
const sized = (name, size) => {
  const file = pdf(name, 1);
  Object.defineProperty(file, "size", { value: size });
  return file;
};

const show = (props = {}) => render(<DocumentFilesUploader onChange={onChange} onBusy={onBusy} {...props} />);
const input = () => document.getElementById("document-files");
const choose = (...files) => fireEvent.change(input(), { target: { files } });
const chooseButton = () => screen.getByRole("button", { name: "Choose files" });
const list = () => screen.queryByRole("list", { name: "Files chosen" });
const rows = () => within(list()).getAllByRole("listitem");
const rowOf = (name) => rows().find((row) => within(row).queryByText(name));
const lastIds = () => onChange.mock.calls.at(-1)[0];
const lastBusy = () => onBusy.mock.calls.at(-1)[0];

beforeEach(() => {
  vi.clearAllMocks();
  setOnline(true);
  let nextId = 500;
  fetchMock.mockReset();
  fetchMock.mockImplementation(async () => stored(++nextId));
  vi.stubGlobal("fetch", fetchMock);
});

afterEach(() => vi.unstubAllGlobals());

describe("DocumentFilesUploader", () => {
  it("starts with no files, and tells the form so", () => {
    show();
    expect(screen.getByText("No files chosen yet.")).toBeTruthy();
    expect(list()).toBeNull();
    expect(lastIds()).toEqual([]);
    expect(lastBusy()).toBe(false);
    expect(isDisabled(chooseButton())).toBe(false);
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it("offers the document file types and takes several files at once", () => {
    show();
    expect(input().multiple).toBe(true);
    expect(input().accept).toBe(".pdf,.png,.jpg,.jpeg,.webp,.docx,.xlsx,.doc,.xls");
    expect(screen.getByText(/up to 25 MB each and 10 files/)).toBeTruthy();
  });

  it("sends a chosen file to the file engine straight away, as purpose DOCUMENT", async () => {
    show();
    choose(pdf("licence.pdf"));
    await waitFor(() => expect(lastIds()).toEqual([501]));
    expect(fetchMock).toHaveBeenCalledTimes(1);
    const [url, request] = fetchMock.mock.calls[0];
    expect(url).toBe("/api/files/upload?purpose=DOCUMENT");
    expect(request.method).toBe("POST");
    expect(request.body).toBeInstanceOf(FormData);
    expect(request.body.get("file").name).toBe("licence.pdf");
  });

  it("is busy while a file is on its way (the row says so and cannot be removed), then reports the id and is no longer busy", async () => {
    const upload = deferred();
    fetchMock.mockReturnValueOnce(upload.promise);
    show();
    choose(pdf("licence.pdf"));

    expect(lastBusy()).toBe(true);
    expect(lastIds()).toEqual([]); // nothing is ready yet
    expect(within(rowOf("licence.pdf")).getByText("2 KB · uploading and scanning…")).toBeTruthy();
    expect(within(rowOf("licence.pdf")).getByText("PDF")).toBeTruthy();
    expect(isDisabled(screen.getByRole("button", { name: "Remove licence.pdf" }))).toBe(true);
    expect(screen.getByText("0 of 1 file ready.")).toBeTruthy();

    await act(async () => upload.resolve(stored(777)));
    await waitFor(() => expect(lastBusy()).toBe(false));
    expect(lastIds()).toEqual([777]);
    expect(within(rowOf("licence.pdf")).getByText("2 KB · ready")).toBeTruthy();
    expect(isDisabled(screen.getByRole("button", { name: "Remove licence.pdf" }))).toBe(false);
    expect(screen.getByText("1 of 1 file ready.")).toBeTruthy();
  });

  it("each file is its own request, and the ids are reported in the order the files were added, whichever finishes first", async () => {
    const first = deferred();
    const second = deferred();
    fetchMock.mockReturnValueOnce(first.promise).mockReturnValueOnce(second.promise);
    show();
    choose(pdf("one.pdf"), pdf("two.pdf"));
    expect(fetchMock).toHaveBeenCalledTimes(2);
    expect(fetchMock.mock.calls.map(([, request]) => request.body.get("file").name)).toEqual(["one.pdf", "two.pdf"]);

    await act(async () => second.resolve(stored(902)));
    await waitFor(() => expect(lastIds()).toEqual([902]));
    expect(lastBusy()).toBe(true); // the first one is still uploading

    await act(async () => first.resolve(stored(901)));
    await waitFor(() => expect(lastIds()).toEqual([901, 902]));
    expect(lastBusy()).toBe(false);
    expect(screen.getByText("2 of 2 files ready.")).toBeTruthy();
  });

  it("more files can be added later; they go after the ones already there", async () => {
    show();
    choose(pdf("one.pdf"));
    await waitFor(() => expect(lastIds()).toEqual([501]));
    choose(pdf("two.pdf"));
    await waitFor(() => expect(lastIds()).toEqual([501, 502]));
    expect(rows().map((row) => within(row).getByText(/\.pdf$/).textContent)).toEqual(["one.pdf", "two.pdf"]);
    expect(input().value).toBe(""); // so the very same file can be chosen again
  });

  it("a refused upload shows the server's message on its row and reports no id", async () => {
    fetchMock.mockResolvedValueOnce(refused(400, "The file was blocked because the virus scan found a threat."));
    show();
    choose(pdf("infected.pdf"));
    const message = await screen.findByText("The file was blocked because the virus scan found a threat.");
    expect(message.getAttribute("role")).toBe("alert");
    expect(rowOf("infected.pdf").contains(message)).toBe(true);
    expect(lastIds()).toEqual([]);
    expect(lastBusy()).toBe(false);
    expect(screen.getByText("0 of 1 file ready.")).toBeTruthy();
    expect(isDisabled(screen.getByRole("button", { name: "Remove infected.pdf" }))).toBe(false);
  });

  it("one refused file does not hold back the others", async () => {
    fetchMock.mockResolvedValueOnce(refused(400, "This file's contents do not match a .pdf file.")).mockResolvedValueOnce(stored(610));
    show();
    choose(pdf("fake.pdf"), pdf("real.pdf"));
    await screen.findByText("This file's contents do not match a .pdf file.");
    await waitFor(() => expect(lastIds()).toEqual([610]));
    expect(lastBusy()).toBe(false);
    expect(screen.getByText("1 of 2 files ready.")).toBeTruthy();
  });

  it("an answer that is not 201, or carries no readable body, is a failure with a general message", async () => {
    fetchMock
      .mockResolvedValueOnce({ status: 500, json: async () => { throw new Error("not json"); } })
      .mockResolvedValueOnce({ status: 200, json: async () => ({ success: true, data: { id: 5 } }) })
      .mockResolvedValueOnce({ status: 403, json: async () => ({ success: false }) });
    show();
    choose(pdf("a.pdf"), pdf("b.pdf"), pdf("c.pdf"));
    await waitFor(() => expect(screen.getAllByText("The upload failed. Remove it and try again.")).toHaveLength(3));
    expect(lastIds()).toEqual([]);
    expect(lastBusy()).toBe(false);
  });

  it("a network failure says to check the connection", async () => {
    fetchMock.mockRejectedValueOnce(new TypeError("Failed to fetch"));
    show();
    choose(pdf("a.pdf"));
    expect(await screen.findByText("The upload failed. Check your connection, remove it and try again.")).toBeTruthy();
    expect(lastIds()).toEqual([]);
    expect(lastBusy()).toBe(false);
  });

  it("a file over 25 MB is refused on the spot, without a request", async () => {
    show();
    choose(sized("huge.pdf", 25 * MB + 1));
    const message = screen.getByText("Too large. The limit is 25 MB.");
    expect(message.getAttribute("role")).toBe("alert");
    expect(rowOf("huge.pdf").contains(message)).toBe(true);
    expect(fetchMock).not.toHaveBeenCalled();
    expect(lastIds()).toEqual([]);
    expect(lastBusy()).toBe(false);
  });

  it("a file of exactly 25 MB is sent (the server has the last word)", async () => {
    show();
    choose(sized("edge.pdf", 25 * MB));
    await waitFor(() => expect(lastIds()).toEqual([501]));
    expect(within(rowOf("edge.pdf")).getByText("25.0 MB · ready")).toBeTruthy();
  });

  it("a too-large file among good ones stops only itself", async () => {
    show();
    choose(pdf("ok.pdf"), sized("huge.pdf", 40 * MB));
    await waitFor(() => expect(lastIds()).toEqual([501]));
    expect(fetchMock).toHaveBeenCalledTimes(1);
    expect(screen.getByText("Too large. The limit is 25 MB.")).toBeTruthy();
    expect(screen.getByText("1 of 2 files ready.")).toBeTruthy();
  });

  it("Remove takes a file out of the list and out of what is reported", async () => {
    show();
    choose(pdf("one.pdf"), pdf("two.pdf"));
    await waitFor(() => expect(lastIds()).toEqual([501, 502]));
    fireEvent.click(screen.getByRole("button", { name: "Remove one.pdf" }));
    expect(lastIds()).toEqual([502]);
    expect(rows()).toHaveLength(1);
    expect(screen.getByText("1 of 1 file ready.")).toBeTruthy();

    fireEvent.click(screen.getByRole("button", { name: "Remove two.pdf" }));
    expect(lastIds()).toEqual([]);
    expect(list()).toBeNull();
    expect(screen.getByText("No files chosen yet.")).toBeTruthy();
  });

  it("a failed file can be removed, which clears its message", async () => {
    fetchMock.mockResolvedValueOnce(refused(400, "This file type is not allowed here."));
    show();
    choose(pdf("setup.pdf"));
    await screen.findByText("This file type is not allowed here.");
    fireEvent.click(screen.getByRole("button", { name: "Remove setup.pdf" }));
    expect(screen.queryByRole("alert")).toBeNull();
    expect(screen.getByText("No files chosen yet.")).toBeTruthy();
  });

  it("takes at most 10 files: the rest of a larger choice is left out and choosing is switched off", async () => {
    show();
    choose(...Array.from({ length: 12 }, (_, i) => pdf(`f${i + 1}.pdf`)));
    await waitFor(() => expect(lastIds()).toHaveLength(10));
    expect(fetchMock).toHaveBeenCalledTimes(10);
    expect(rows()).toHaveLength(10);
    expect(screen.queryByText("f11.pdf")).toBeNull();
    expect(screen.getByText("10 of 10 files ready.")).toBeTruthy();
    expect(isDisabled(chooseButton())).toBe(true);
    expect(isDisabled(input())).toBe(true);

    // Removing one makes room for one more.
    fireEvent.click(screen.getByRole("button", { name: "Remove f3.pdf" }));
    expect(isDisabled(chooseButton())).toBe(false);
    choose(pdf("late-1.pdf"), pdf("late-2.pdf"));
    await waitFor(() => expect(lastIds()).toHaveLength(10));
    expect(fetchMock).toHaveBeenCalledTimes(11);
    expect(screen.getByText("late-1.pdf")).toBeTruthy();
    expect(screen.queryByText("late-2.pdf")).toBeNull();
  });

  it("a file that failed still takes one of the 10 places until it is removed", async () => {
    show();
    choose(sized("huge.pdf", 30 * MB), ...Array.from({ length: 9 }, (_, i) => pdf(`f${i + 1}.pdf`)));
    await waitFor(() => expect(lastIds()).toHaveLength(9));
    expect(isDisabled(chooseButton())).toBe(true);
    fireEvent.click(screen.getByRole("button", { name: "Remove huge.pdf" }));
    expect(isDisabled(chooseButton())).toBe(false);
  });

  it("files can be dropped onto the box", async () => {
    show();
    const box = screen.getByText("Drop files here").closest(".border-dashed");
    fireEvent.dragOver(box);
    expect(box.className).toContain("border-primary");
    fireEvent.drop(box, { dataTransfer: { files: [pdf("dropped.pdf")] } });
    expect(box.className).not.toContain("border-primary");
    await waitFor(() => expect(lastIds()).toEqual([501]));
    expect(screen.getByText("dropped.pdf")).toBeTruthy();
  });

  it("marks the box when the form says the files are missing", () => {
    show({ invalid: true });
    expect(screen.getByText("Drop files here").closest(".border-dashed").className).toContain("border-destructive");
  });

  it("while offline nothing can be chosen or dropped, and it says why", () => {
    setOnline(false);
    show();
    expect(isDisabled(chooseButton())).toBe(true);
    expect(isDisabled(input())).toBe(true);
    expect(screen.getByText(/You're offline — uploading requires a connection\./)).toBeTruthy();
    fireEvent.drop(screen.getByText("Drop files here").closest(".border-dashed"), { dataTransfer: { files: [pdf("dropped.pdf")] } });
    expect(fetchMock).not.toHaveBeenCalled();
    expect(list()).toBeNull();
  });

  it("works without the two callbacks", async () => {
    render(<DocumentFilesUploader />);
    choose(pdf("a.pdf"));
    expect(await screen.findByText("2 KB · ready")).toBeTruthy();
  });
});

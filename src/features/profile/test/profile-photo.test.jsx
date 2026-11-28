// @vitest-environment jsdom
import { beforeEach, describe, expect, it, vi } from "vitest";
import { render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { actionError } from "@/lib/action-result";
import { errors } from "@/lib/errors";

const refresh = vi.fn();
vi.mock("next/navigation", () => ({ useRouter: () => ({ push: vi.fn(), back: vi.fn(), refresh }) }));
vi.mock("@/lib/notify", () => ({ notifySaved: vi.fn(), notifyError: vi.fn() }));
vi.mock("@/features/profile/actions/document-actions", () => ({ openPhotoAction: vi.fn(), setPhotoAction: vi.fn() }));
// The real FileUpload is tested on its own; this stand-in keeps the photo's own check (`validate`) in the loop like the real one.
vi.mock("@/components/common/file-upload", () => ({
  FileUpload: ({ validate, onUploaded }) => (
    <div>
      <input
        aria-label="Picture"
        type="file"
        onChange={(event) => {
          const problem = validate(event.target.files[0]);
          event.target.dataset.problem = problem ?? "";
          if (problem) document.body.appendChild(Object.assign(document.createElement("p"), { role: "alert", textContent: problem }));
          else onUploaded({ id: 88, name: event.target.files[0].name });
        }}
      />
    </div>
  ),
}));

const { openPhotoAction, setPhotoAction } = await import("@/features/profile/actions/document-actions");
const { notifyError } = await import("@/lib/notify");
const { ProfilePhoto, NOT_AN_IMAGE, photoProblem } = await import("@/features/profile/components/profile-photo");

const setup = () => userEvent.setup({ pointerEventsCheck: 0 });

beforeEach(() => {
  vi.clearAllMocks();
  document.body.innerHTML = "";
  URL.createObjectURL = vi.fn(() => "blob:photo-1");
  URL.revokeObjectURL = vi.fn();
});

describe("photoProblem", () => {
  it.each(["me.png", "me.JPG", "me.jpeg", "me.webp"])("accepts %s", (name) => {
    expect(photoProblem({ name })).toBeNull();
  });
  it.each(["notes.txt", "run.exe", "scan.pdf", "me.png.exe", "noextension"])("refuses %s with the plain message", (name) => {
    expect(photoProblem({ name })).toBe(NOT_AN_IMAGE);
  });
});

describe("ProfilePhoto", () => {
  it("shows the initials and asks for nothing when there is no photo", () => {
    render(<ProfilePhoto personId={7} initials="AN" documentId={null} />);
    expect(screen.getByText("AN")).toBeTruthy();
    expect(openPhotoAction).not.toHaveBeenCalled();
  });

  it("with a photo, asks the server for a one-time link, fetches it into the browser and keeps the initials if that fails", async () => {
    openPhotoAction.mockResolvedValue({ url: "/api/files/download/tok~9", mime: "image/png" });
    vi.stubGlobal("fetch", vi.fn(async () => ({ ok: false })));
    render(<ProfilePhoto personId={7} initials="AN" documentId={77} />);
    await waitFor(() => expect(openPhotoAction).toHaveBeenCalledWith(7));
    expect(screen.getByText("AN")).toBeTruthy();
    vi.unstubAllGlobals();
  });

  it("a refusal from the server keeps the initials and shows no error toast", async () => {
    openPhotoAction.mockResolvedValue(actionError(errors.forbidden()));
    render(<ProfilePhoto personId={7} initials="AN" documentId={77} />);
    await waitFor(() => expect(openPhotoAction).toHaveBeenCalled());
    expect(screen.getByText("AN")).toBeTruthy();
    expect(notifyError).not.toHaveBeenCalled();
  });

  it("the Change photo control is absent when read-only", () => {
    render(<ProfilePhoto personId={7} initials="AN" documentId={null} canEdit={false} />);
    expect(screen.queryByRole("button", { name: "Change photo" })).toBeNull();
  });

  it("a non-image is refused client-side with the plain message and nothing is attached", async () => {
    const user = setup();
    render(<ProfilePhoto personId={7} initials="AN" documentId={null} canEdit />);
    await user.click(screen.getByRole("button", { name: "Change photo" }));
    await user.upload(await screen.findByLabelText("Picture"), new File(["x"], "notes.txt", { type: "text/plain" }));
    expect((await screen.findByRole("alert")).textContent).toBe(NOT_AN_IMAGE);
    expect(setPhotoAction).not.toHaveBeenCalled();
  });

  it("a picture is attached for this person and the page is refreshed so the new photo replaces the old one", async () => {
    setPhotoAction.mockResolvedValue({ id: 99 });
    const user = setup();
    render(<ProfilePhoto personId={7} initials="AN" documentId={null} canEdit />);
    await user.click(screen.getByRole("button", { name: "Change photo" }));
    await user.upload(await screen.findByLabelText("Picture"), new File(["x"], "me.png", { type: "image/png" }));
    await waitFor(() => expect(setPhotoAction).toHaveBeenCalledWith(7, { fileId: 88 }));
    await waitFor(() => expect(refresh).toHaveBeenCalledTimes(1));
  });

  it("when the server refuses the picture (not an image, infected, over-size) a toast says so and the page is not refreshed", async () => {
    setPhotoAction.mockResolvedValue(actionError(errors.validation("One of the files is no longer available. Remove it and upload it again.")));
    const user = setup();
    render(<ProfilePhoto personId={7} initials="AN" documentId={null} canEdit />);
    await user.click(screen.getByRole("button", { name: "Change photo" }));
    await user.upload(await screen.findByLabelText("Picture"), new File(["x"], "me.png", { type: "image/png" }));
    await waitFor(() => expect(notifyError).toHaveBeenCalledTimes(1));
    expect(refresh).not.toHaveBeenCalled();
  });
});

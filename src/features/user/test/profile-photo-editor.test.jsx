// @vitest-environment jsdom
import { describe, expect, it, vi } from "vitest";
import { render, screen } from "@testing-library/react";

vi.mock("next/navigation", () => ({ useRouter: () => ({ refresh: vi.fn() }) }));
vi.mock("@/features/user/actions/profile-actions", () => ({ uploadProfilePhotoAction: vi.fn(), removeProfilePhotoAction: vi.fn() }));
vi.mock("@/lib/notify", () => ({ notifySaved: vi.fn(), notifyError: vi.fn(), notifyDeleted: vi.fn() }));

const { ProfilePhotoEditor } = await import("@/features/user/components/profile-photo-editor");

const viewBoxes = (container) => [...container.querySelectorAll("svg[viewBox]")].map((svg) => svg.getAttribute("viewBox"));

describe("ProfilePhotoEditor placeholder", () => {
  it("shows the male portrait when there is no picture and the user is male", () => {
    const { container } = render(<ProfilePhotoEditor userId={1} version={null} gender="MALE" />);
    expect(viewBoxes(container)).toContain("0 0 122.88 116.22");
  });

  it("shows the female portrait when there is no picture and the user is female", () => {
    const { container } = render(<ProfilePhotoEditor userId={1} version={null} gender="FEMALE" />);
    expect(viewBoxes(container)).toContain("0 0 122.88 116.316");
  });

  it("keeps the neutral icon when gender is not set", () => {
    const { container } = render(<ProfilePhotoEditor userId={1} version={null} gender={null} />);
    expect(viewBoxes(container)).not.toContain("0 0 122.88 116.22");
    expect(viewBoxes(container)).not.toContain("0 0 122.88 116.316");
  });

  it("shows the uploaded picture instead of any placeholder", () => {
    const { container } = render(<ProfilePhotoEditor userId={7} version="7-abc.jpg" gender="MALE" />);
    expect(screen.getByAltText("Your profile picture").getAttribute("src")).toBe("/api/users/7/photo?v=7-abc.jpg");
    expect(viewBoxes(container)).not.toContain("0 0 122.88 116.22");
  });
});

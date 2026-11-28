// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { act, render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";

const { ProfileNav, PROFILE_SECTIONS_NAV, PROFILE_SECTIONS_NAV_WITH_LEAVE } = await import("@/features/profile/components/profile-nav");

const setup = () => userEvent.setup({ pointerEventsCheck: 0 });

beforeEach(() => {
  Element.prototype.scrollIntoView = vi.fn();
});
afterEach(() => {
  vi.unstubAllGlobals();
  document.body.innerHTML = "";
});

describe("ProfileNav", () => {
  it("has an anchor link for each section", () => {
    render(<ProfileNav />);
    const nav = screen.getByRole("navigation", { name: "Profile sections" });
    for (const [label, id] of [["Personal", "personal"], ["Contact", "contact"], ["Languages", "languages"], ["Verification", "verification"], ["Statutory", "statutory"], ["Bank", "bank"], ["Relatives", "relatives"], ["Qualifications", "qualifications"], ["Registrations", "registrations"], ["Experience", "experience"], ["Documents", "documents"]]) {
      expect(screen.getByRole("link", { name: label }).getAttribute("href")).toBe(`#${id}`);
      expect(nav.contains(screen.getByRole("link", { name: label }))).toBe(true);
    }
  });

  it("accepts a sections list, so a later plan can add its own", () => {
    render(<ProfileNav sections={[{ id: "personal", label: "Personal" }, { id: "education", label: "Education" }]} />);
    expect(screen.getByRole("link", { name: "Education" }).getAttribute("href")).toBe("#education");
    expect(screen.queryByRole("link", { name: "Contact" })).toBeNull();
  });

  it("an explicit sections list wins over withLeave", () => {
    render(<ProfileNav withLeave sections={[{ id: "personal", label: "Personal" }]} />);
    expect(screen.queryByRole("link", { name: "Leave" })).toBeNull();
    expect(screen.getByRole("link", { name: "Personal" })).toBeTruthy();
  });

  it("has no Leave anchor by default, and one after Documents with withLeave (the page passes the boolean, not the lists)", () => {
    const { unmount } = render(<ProfileNav />);
    expect(screen.queryByRole("link", { name: "Leave" })).toBeNull();
    unmount();
    expect(PROFILE_SECTIONS_NAV_WITH_LEAVE.map((section) => section.id)).toEqual([...PROFILE_SECTIONS_NAV.map((section) => section.id), "leave"]);
    render(<ProfileNav withLeave />);
    expect(screen.getByRole("link", { name: "Leave" }).getAttribute("href")).toBe("#leave");
    const links = screen.getByRole("navigation", { name: "Profile sections" }).querySelectorAll("a");
    expect(links[links.length - 2].textContent).toBe("Documents");
    expect(links[links.length - 1].textContent).toBe("Leave");
  });

  it("offers a drop-down on a small screen that jumps to the chosen section", async () => {
    const user = setup();
    render(
      <>
        <ProfileNav />
        <div id="contact" />
      </>,
    );
    await user.click(screen.getByRole("combobox", { name: "Jump to section" }));
    // With six or more sections the shared Select is a searchable box whose choices are buttons.
    for (const label of ["Personal", "Contact", "Languages", "Verification", "Statutory", "Bank", "Relatives", "Qualifications", "Registrations", "Experience", "Documents"]) {
      expect(screen.getByRole("button", { name: label })).toBeTruthy();
    }
    await user.click(screen.getByRole("button", { name: "Contact" }));
    // (the open list scrolls its own items too, so look for the call made on the section)
    expect(Element.prototype.scrollIntoView.mock.contexts.some((element) => element?.id === "contact")).toBe(true);
  });

  it("highlights the section that scrolls into view", () => {
    let report;
    vi.stubGlobal(
      "IntersectionObserver",
      class {
        constructor(callback) {
          report = callback;
        }
        observe() {}
        disconnect() {}
      },
    );
    render(
      <>
        <ProfileNav />
        <div id="personal" />
        <div id="languages" />
      </>,
    );
    expect(screen.getByRole("link", { name: "Personal" }).getAttribute("aria-current")).toBe("true");
    act(() => report([{ target: { id: "languages" }, isIntersecting: true }]));
    expect(screen.getByRole("link", { name: "Languages" }).getAttribute("aria-current")).toBe("true");
    expect(screen.getByRole("link", { name: "Personal" }).getAttribute("aria-current")).toBeNull();
  });
});

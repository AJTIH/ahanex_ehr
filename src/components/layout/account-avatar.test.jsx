// @vitest-environment jsdom
import { describe, expect, it } from "vitest";
import { render, screen } from "@testing-library/react";
import { AccountAvatar } from "@/components/layout/account-avatar";

const base = { displayName: "Anu Thomas", photoUrl: null };

// Portrait placeholders are decorative SVGs (aria-hidden); tell them apart by their viewBox.
const MALE_VIEWBOX = "0 0 122.88 116.22";
const FEMALE_VIEWBOX = "0 0 122.88 116.316";
const viewBoxes = (container) => [...container.querySelectorAll("svg")].map((svg) => svg.getAttribute("viewBox"));

describe("AccountAvatar", () => {
  it("shows the male portrait for a male user without a picture", () => {
    const { container } = render(<AccountAvatar user={{ ...base, gender: "MALE" }} />);
    expect(viewBoxes(container)).toEqual([MALE_VIEWBOX]);
    expect(screen.queryByText("AT")).toBeNull();
  });

  it("shows the female portrait for a female user without a picture", () => {
    const { container } = render(<AccountAvatar user={{ ...base, gender: "FEMALE" }} />);
    expect(viewBoxes(container)).toEqual([FEMALE_VIEWBOX]);
  });

  it("falls back to the initials when no gender is set", () => {
    const { container } = render(<AccountAvatar user={{ ...base, gender: null }} />);
    expect(viewBoxes(container)).toEqual([]);
    expect(screen.getByText("AT")).toBeTruthy();
  });

  it("passes the size class to the avatar", () => {
    const { container } = render(<AccountAvatar user={{ ...base, gender: null }} className="size-10" />);
    expect(container.firstElementChild.className).toContain("size-10");
  });
});

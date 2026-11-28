// @vitest-environment jsdom
import { describe, expect, it } from "vitest";
import { render } from "@testing-library/react";
import { BisIcon } from "@/components/icons/bis-icon";
import { DocumentsIcon } from "@/components/icons/documents-icon";
import { FemaleUserIcon } from "@/components/icons/female-user-icon";
import { InteliqoIcon } from "@/components/icons/inteliqo-icon";
import { MaleUserIcon } from "@/components/icons/male-user-icon";
import { MelioraIcon } from "@/components/icons/meliora-icon";
import { SettingsIcon } from "@/components/icons/settings-icon";
import { TaskIcon } from "@/components/icons/task-icon";

const ICONS = { BisIcon, DocumentsIcon, FemaleUserIcon, InteliqoIcon, MaleUserIcon, MelioraIcon, SettingsIcon, TaskIcon };

describe.each(Object.entries(ICONS))("%s", (_name, Icon) => {
  it("is a decorative, theme-coloured SVG that takes a className", () => {
    const { container } = render(<Icon className="size-9 text-primary" />);
    const svg = container.querySelector("svg");
    expect(svg.getAttribute("fill")).toBe("currentColor");
    expect(svg.getAttribute("aria-hidden")).toBe("true");
    expect(svg.getAttribute("viewBox")).toBeTruthy();
    expect(svg.getAttribute("class")).toBe("size-9 text-primary");
    expect(container.querySelectorAll("path").length).toBeGreaterThan(0);
  });

  it("forwards extra props such as data attributes", () => {
    const { container } = render(<Icon data-testid="x" />);
    expect(container.querySelector("svg").getAttribute("data-testid")).toBe("x");
  });

  it("uses no hard-coded colours", () => {
    const { container } = render(<Icon />);
    expect(container.innerHTML).not.toMatch(/#[0-9a-f]{3,6}/i);
  });
});

describe("DocumentsIcon", () => {
  it("cuts the sheets out with a mask that its group references", () => {
    const { container } = render(<DocumentsIcon />);
    const mask = container.querySelector("mask");
    expect(mask.id).toBeTruthy();
    expect(container.querySelector("g[mask]").getAttribute("mask")).toBe(`url(#${mask.id})`);
  });

  it("gives two icons on one page different mask ids", () => {
    const { container } = render(
      <>
        <DocumentsIcon />
        <DocumentsIcon />
      </>,
    );
    const ids = [...container.querySelectorAll("mask")].map((m) => m.id);
    expect(new Set(ids).size).toBe(2);
  });
});

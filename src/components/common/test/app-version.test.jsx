// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from "vitest";
import { render, screen } from "@testing-library/react";
import { AppVersion } from "@/components/common/app-version";

afterEach(() => vi.unstubAllEnvs());

describe("AppVersion", () => {
  it("shows version and build number from the environment set by next.config", () => {
    vi.stubEnv("NEXT_PUBLIC_APP_VERSION", "1.0.1");
    vi.stubEnv("NEXT_PUBLIC_APP_BUILD", "8");
    render(<AppVersion />);
    const label = screen.getByText("v1.0.1 · build 8");
    expect(label.getAttribute("title")).toBe("Version 1.0.1, build 8");
    expect(label.hasAttribute("data-app-version")).toBe(true);
  });

  it("renders nothing when there is no version (file missing or unreadable)", () => {
    vi.stubEnv("NEXT_PUBLIC_APP_VERSION", "");
    vi.stubEnv("NEXT_PUBLIC_APP_BUILD", "");
    const { container } = render(<AppVersion />);
    expect(container.innerHTML).toBe("");
  });

  it("passes a class through for placement", () => {
    vi.stubEnv("NEXT_PUBLIC_APP_VERSION", "2.0.0");
    vi.stubEnv("NEXT_PUBLIC_APP_BUILD", "9");
    render(<AppVersion className="hidden sm:inline" />);
    expect(screen.getByText("v2.0.0 · build 9").className).toMatch(/hidden sm:inline/);
  });
});

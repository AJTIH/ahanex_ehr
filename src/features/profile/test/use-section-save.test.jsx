// @vitest-environment jsdom
import { beforeEach, describe, expect, it, vi } from "vitest";
import { act, render, renderHook, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";

const refresh = vi.fn();
vi.mock("next/navigation", () => ({ useRouter: () => ({ push: vi.fn(), back: vi.fn(), refresh }) }));
vi.mock("@/lib/notify", () => ({ notifySaved: vi.fn(), notifyError: vi.fn() }));

const { useSectionSave, SECTION_CONFLICT_MESSAGE } = await import("@/features/profile/components/use-section-save");
const { SectionNotice } = await import("@/features/profile/components/section-notice");

const FIRST = "2026-05-01T10:00:00.000Z";
const SECOND = "2026-05-01T10:05:00.000Z";
const save = vi.fn();

const setup = (initial) => renderHook((props) => useSectionSave({ save, ...props }), { initialProps: initial });

beforeEach(() => {
  vi.clearAllMocks();
});

describe("useSectionSave: news from outside (a new server token)", () => {
  it("a CLEAN form takes it: new token, version up, no notice", () => {
    const { result, rerender } = setup({ updatedAt: FIRST, isDirty: false });
    expect(result.current.version).toBe(0);
    rerender({ updatedAt: SECOND, isDirty: false });
    expect(result.current.token).toBe(SECOND);
    expect(result.current.version).toBe(1);
    expect(result.current.conflict).toBe(false);
  });

  it("a DIRTY form keeps its edits: no reset (version unchanged), the old token is kept and the conflict notice shows", () => {
    const { result, rerender } = setup({ updatedAt: FIRST, isDirty: true });
    rerender({ updatedAt: SECOND, isDirty: true });
    expect(result.current.version).toBe(0);
    expect(result.current.token).toBe(FIRST);
    expect(result.current.conflict).toBe(true);
  });

  it("Reload on a dirty form that was kept takes the newer data: version up, notice gone", () => {
    const { result, rerender } = setup({ updatedAt: FIRST, isDirty: true });
    rerender({ updatedAt: SECOND, isDirty: true });
    act(() => result.current.reload());
    expect(result.current.version).toBe(1);
    expect(result.current.token).toBe(SECOND);
    expect(result.current.conflict).toBe(false);
  });

  it("a second token move while the notice shows still does not wipe the edits", () => {
    const { result, rerender } = setup({ updatedAt: FIRST, isDirty: true });
    rerender({ updatedAt: SECOND, isDirty: true });
    rerender({ updatedAt: "2026-05-01T10:09:00.000Z", isDirty: true });
    expect(result.current.version).toBe(0);
    expect(result.current.conflict).toBe(true);
  });

  it("the token of our own save is not outside news, even while the form is still dirty", async () => {
    save.mockResolvedValue({ updatedAt: SECOND });
    const { result, rerender } = setup({ updatedAt: FIRST, isDirty: true });
    await act(async () => {
      result.current.submit({ a: 1 });
    });
    rerender({ updatedAt: SECOND, isDirty: true });
    expect(result.current.version).toBe(0);
    expect(result.current.conflict).toBe(false);
  });
});

describe("SectionNotice", () => {
  it("is a shadcn Alert (role alert) with the conflict message and a Reload button that runs onReload and refreshes the page", async () => {
    const onReload = vi.fn();
    const user = userEvent.setup({ pointerEventsCheck: 0 });
    render(<SectionNotice conflict error={null} onReload={onReload} />);
    const alert = screen.getByRole("alert");
    expect(alert.getAttribute("data-slot")).toBe("alert");
    expect(alert.textContent).toContain(SECTION_CONFLICT_MESSAGE);
    await user.click(screen.getByRole("button", { name: "Reload" }));
    expect(onReload).toHaveBeenCalledTimes(1);
    expect(refresh).toHaveBeenCalledTimes(1);
  });

  it("shows another refusal as a role alert without a Reload button, and nothing when there is nothing to show", () => {
    const { rerender, container } = render(<SectionNotice conflict={false} error="Choose an active blood group." />);
    expect(screen.getByRole("alert").textContent).toContain("Choose an active blood group.");
    expect(screen.queryByRole("button", { name: "Reload" })).toBeNull();
    rerender(<SectionNotice conflict={false} error={null} />);
    expect(container.firstChild).toBeNull();
  });
});

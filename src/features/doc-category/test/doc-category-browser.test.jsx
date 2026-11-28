// @vitest-environment jsdom
import { beforeEach, describe, expect, it, vi } from "vitest";
import { render, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";

vi.mock("next/navigation", () => ({ useRouter: () => ({ push: vi.fn(), back: vi.fn(), refresh: vi.fn() }) }));
vi.mock("@/features/doc-category/actions/doc-category-actions", () => ({
  createDocCategoryAction: vi.fn(),
  updateDocCategoryAction: vi.fn(),
  moveDocCategoryAction: vi.fn(),
}));
vi.mock("@/lib/notify", () => ({ notifySaved: vi.fn(), notifyError: vi.fn() }));

const { DocCategoryBrowser, categoryCode } = await import("@/features/doc-category/components/doc-category-browser");

const category = (id, parentId, levelNo, name, extra = {}) => ({ id, parentId, levelNo, categoryNo: null, name, isActive: true, ...extra });

// The flat list docCategoryService.tree() returns: parents before children, in display order.
const CATEGORIES = [
  category(1, null, 1, "Land & Property", { categoryNo: 3 }),
  category(2, null, 1, "Insurance & Risk Management", { categoryNo: 12 }),
  category(3, null, 1, "Vehicles", { categoryNo: 15 }),
  category(11, 1, 2, "Title deeds"),
  category(12, 1, 2, "Land documents"),
  category(21, 2, 2, "Property"),
  category(121, 12, 3, "Land name / property address"),
  category(211, 21, 3, "Building insurance policies"),
];
const ENTITIES = [
  { code: "QMT", name: "Quilon Medical Trust" },
  { code: "RMT", name: "Royal Medical Trust" },
];

const NO_NESTED = /^No nested categories\. Most sub categories do not need a third level/;

// A row that can be picked is a button holding the name; the Edit button beside it is a different element.
const pick = (name) => screen.getByText(name, { selector: "li span" }).closest("button");
const rowOf = (name) => within(screen.getByText(name, { selector: "li span" }).closest("li"));
const shown = (name) => screen.queryByText(name, { selector: "li span" }) !== null;
const show = (props = {}) => render(<DocCategoryBrowser categories={CATEGORIES} entities={ENTITIES} canAdd canEdit {...props} />);

beforeEach(() => {
  vi.clearAllMocks();
});

describe("categoryCode", () => {
  it("puts the trust's code in front of the two-digit category number", () => {
    expect(categoryCode("QMT", 3) === "QMT-03").toBe(true);
    expect(categoryCode("QMT", 3)).toBe("QMT-03");
    expect(categoryCode("RMT", 15)).toBe("RMT-15");
    expect(categoryCode("QSSH", 1)).toBe("QSSH-01");
  });

  it("shows the bare number without a trust", () => {
    expect(categoryCode("", 12) === "12").toBe(true);
    expect(categoryCode("", 12)).toBe("12");
    expect(categoryCode("", 3)).toBe("03");
    expect(categoryCode(undefined, 7)).toBe("07");
  });

  it("keeps a number of three digits whole", () => {
    expect(categoryCode("QMT", 100)).toBe("QMT-100");
  });
});

describe("DocCategoryBrowser — browsing", () => {
  it("starts on the first master category and its first sub category", () => {
    show();
    expect(pick("Land & Property").getAttribute("aria-pressed")).toBe("true");
    expect(pick("Insurance & Risk Management").getAttribute("aria-pressed")).toBe("false");
    expect(shown("Title deeds")).toBe(true);
    expect(shown("Land documents")).toBe(true);
    expect(shown("Property")).toBe(false);
    expect(pick("Title deeds").getAttribute("aria-pressed")).toBe("true");
    expect(screen.getByText("in QMT-03 Land & Property")).toBeTruthy();
    expect(screen.getByText("in Title deeds")).toBeTruthy();
  });

  it("selecting a master category shows its sub categories, and the first one's nested categories", async () => {
    const user = userEvent.setup();
    show();
    await user.click(pick("Insurance & Risk Management"));
    expect(pick("Insurance & Risk Management").getAttribute("aria-pressed")).toBe("true");
    expect(pick("Land & Property").getAttribute("aria-pressed")).toBe("false");
    expect(shown("Property")).toBe(true);
    expect(shown("Title deeds")).toBe(false);
    expect(shown("Land documents")).toBe(false);
    expect(shown("Building insurance policies")).toBe(true);
    expect(screen.getByText("in QMT-12 Insurance & Risk Management")).toBeTruthy();
  });

  it("selecting a sub category shows its nested categories", async () => {
    const user = userEvent.setup();
    show();
    expect(shown("Land name / property address")).toBe(false);
    await user.click(pick("Land documents"));
    expect(pick("Land documents").getAttribute("aria-pressed")).toBe("true");
    expect(shown("Land name / property address")).toBe(true);
    expect(screen.getByText("in Land documents")).toBeTruthy();
    expect(screen.queryByText(NO_NESTED)).toBeNull();
  });

  it("picking another master category forgets the chosen sub category", async () => {
    const user = userEvent.setup();
    show();
    await user.click(pick("Land documents"));
    await user.click(pick("Insurance & Risk Management"));
    await user.click(pick("Land & Property"));
    expect(pick("Title deeds").getAttribute("aria-pressed")).toBe("true");
    expect(shown("Land name / property address")).toBe(false);
  });

  it("explains an empty third level instead of leaving it blank", () => {
    show();
    expect(screen.getByText(NO_NESTED)).toBeTruthy();
  });

  it("says what to do when a master category has no sub categories", async () => {
    const user = userEvent.setup();
    show();
    await user.click(pick("Vehicles"));
    expect(screen.getByText("No sub categories yet.")).toBeTruthy();
    expect(screen.getByText("Choose a sub category.")).toBeTruthy();
    expect(screen.queryByText(NO_NESTED)).toBeNull();
  });

  it("says so when there are no categories at all", () => {
    show({ categories: [] });
    expect(screen.getByText("No categories yet — add one to get started.")).toBeTruthy();
    expect(screen.getByText("Choose a master category.")).toBeTruthy();
    expect(screen.getByText("Choose a sub category.")).toBeTruthy();
  });

  it("nested categories are not selectable (there is no fourth level)", async () => {
    const user = userEvent.setup();
    show();
    await user.click(pick("Land documents"));
    expect(screen.getByText("Land name / property address", { selector: "li span" }).closest("button")).toBeNull();
  });

  it("counts the rows of each list and the children of each row", () => {
    show();
    expect(screen.getByText("Master categories").textContent).toMatch(/Master categories\s*3/);
    expect(screen.getByText("Sub categories").textContent).toMatch(/Sub categories\s*2/);
    expect(screen.getByText("Nested categories").textContent).toMatch(/Nested categories\s*0/);
    expect(pick("Land & Property").textContent).toMatch(/Land & Property2$/);
    expect(pick("Land documents").textContent).toMatch(/Land documents1$/);
  });

  it("marks an inactive category", () => {
    show({ categories: CATEGORIES.map((c) => (c.id === 12 ? { ...c, isActive: false } : c)) });
    expect(rowOf("Land documents").getByText("Inactive")).toBeTruthy();
    expect(rowOf("Title deeds").queryByText("Inactive")).toBeNull();
  });
});

describe("DocCategoryBrowser — the code prefix", () => {
  it("shows master category codes with the first trust's code, and only master categories have one", () => {
    show();
    expect(screen.getByRole("button", { name: "QMT" }).getAttribute("aria-pressed")).toBe("true");
    expect(screen.getByRole("button", { name: "RMT" }).getAttribute("aria-pressed")).toBe("false");
    expect(rowOf("Land & Property").getByText("QMT-03")).toBeTruthy();
    expect(rowOf("Insurance & Risk Management").getByText("QMT-12")).toBeTruthy();
    expect(rowOf("Vehicles").getByText("QMT-15")).toBeTruthy();
    expect(rowOf("Title deeds").queryByText(/QMT/)).toBeNull();
  });

  it("the prefix buttons change the code", async () => {
    const user = userEvent.setup();
    show();
    await user.click(screen.getByRole("button", { name: "RMT" }));
    expect(screen.getByRole("button", { name: "RMT" }).getAttribute("aria-pressed")).toBe("true");
    expect(screen.getByRole("button", { name: "QMT" }).getAttribute("aria-pressed")).toBe("false");
    expect(rowOf("Land & Property").getByText("RMT-03")).toBeTruthy();
    expect(rowOf("Insurance & Risk Management").getByText("RMT-12")).toBeTruthy();
    expect(screen.queryByText("QMT-03")).toBeNull();
    expect(screen.getByText("in RMT-03 Land & Property")).toBeTruthy();

    await user.click(screen.getByRole("button", { name: "QMT" }));
    expect(rowOf("Land & Property").getByText("QMT-03")).toBeTruthy();
    expect(screen.queryByText("RMT-03")).toBeNull();
  });

  it("changing the prefix keeps the chosen master category", async () => {
    const user = userEvent.setup();
    show();
    await user.click(pick("Insurance & Risk Management"));
    await user.click(screen.getByRole("button", { name: "RMT" }));
    expect(pick("Insurance & Risk Management").getAttribute("aria-pressed")).toBe("true");
    expect(shown("Property")).toBe(true);
  });

  it("without a trust the bare number is shown and no prefix buttons are offered", () => {
    show({ entities: [] });
    expect(screen.queryByText("Show codes for")).toBeNull();
    expect(rowOf("Land & Property").getByText("03")).toBeTruthy();
    expect(rowOf("Insurance & Risk Management").getByText("12")).toBeTruthy();
    expect(screen.getByText("in 03 Land & Property")).toBeTruthy();
  });
});

describe("DocCategoryBrowser — add and edit buttons follow the rights", () => {
  const addButtons = () => screen.queryAllByRole("button", { name: /^Add / }).map((b) => b.textContent);
  const editButtons = () => screen.queryAllByRole("button", { name: /^Edit / });

  it("offers Add on each list and Edit on each row to a user who may add and edit", () => {
    show();
    expect(addButtons()).toEqual(["Add master category", "Add sub category", "Add nested category"]);
    // 3 master categories + 2 sub categories of the first one; its first sub category has no nested ones.
    expect(editButtons().map((b) => b.getAttribute("aria-label"))).toEqual([
      "Edit Land & Property",
      "Edit Insurance & Risk Management",
      "Edit Vehicles",
      "Edit Title deeds",
      "Edit Land documents",
    ]);
  });

  it("hides every Add button without canAdd, keeping Edit", () => {
    show({ canAdd: false });
    expect(addButtons()).toEqual([]);
    expect(editButtons().length).toBe(5);
  });

  it("hides every Edit button without canEdit, keeping Add", () => {
    show({ canEdit: false });
    expect(editButtons()).toEqual([]);
    expect(addButtons()).toEqual(["Add master category", "Add sub category", "Add nested category"]);
  });

  it("a read-only user gets neither, but can still browse", async () => {
    const user = userEvent.setup();
    show({ canAdd: false, canEdit: false });
    expect(addButtons()).toEqual([]);
    expect(editButtons()).toEqual([]);
    await user.click(pick("Insurance & Risk Management"));
    expect(shown("Property")).toBe(true);
  });

  it("does not offer to add under an inactive category", async () => {
    const user = userEvent.setup();
    show({ categories: CATEGORIES.map((c) => (c.id === 1 || c.id === 21 ? { ...c, isActive: false } : c)) });
    // Master category 1 is inactive: no sub category can be added under it. Its sub category 11 is active.
    expect(addButtons()).toEqual(["Add master category", "Add nested category"]);
    // Master category 2 is active but its sub category 21 is not: no nested category under that one.
    await user.click(pick("Insurance & Risk Management"));
    expect(addButtons()).toEqual(["Add master category", "Add sub category"]);
  });

  it("does not offer a sub or nested category when there is nothing to put it under", () => {
    show({ categories: [] });
    expect(addButtons()).toEqual(["Add master category"]);
  });
});

describe("DocCategoryBrowser — opening the dialog", () => {
  it("Add sub category opens the dialog for the chosen master category", async () => {
    const user = userEvent.setup();
    show();
    await user.click(pick("Insurance & Risk Management"));
    await user.click(screen.getByRole("button", { name: "Add sub category" }));
    const dialog = within(await screen.findByRole("dialog"));
    expect(dialog.getByRole("heading", { name: "Add sub category" })).toBeTruthy();
    expect(dialog.getByText('It will be added under "Insurance & Risk Management".')).toBeTruthy();
    expect(dialog.getByLabelText("Name").value).toBe("");
  });

  it("Add master category opens it without a parent", async () => {
    const user = userEvent.setup();
    show();
    await user.click(screen.getByRole("button", { name: "Add master category" }));
    const dialog = within(await screen.findByRole("dialog"));
    expect(dialog.getByRole("heading", { name: "Add master category" })).toBeTruthy();
    expect(dialog.getByText("It gets the next category number when you save.")).toBeTruthy();
  });

  it("Edit opens it with the row's name and level, and Cancel closes it", async () => {
    const user = userEvent.setup();
    show();
    await user.click(screen.getByRole("button", { name: "Edit Land documents" }));
    const dialog = within(await screen.findByRole("dialog"));
    expect(dialog.getByRole("heading", { name: "Edit sub category" })).toBeTruthy();
    expect(dialog.getByLabelText("Name").value).toBe("Land documents");
    await user.click(dialog.getByRole("button", { name: "Cancel" }));
    expect(screen.queryByRole("dialog")).toBeNull();
  });
});

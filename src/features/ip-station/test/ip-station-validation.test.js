import { describe, expect, it } from "vitest";
import { createStationSchema, updateStationSchema } from "../validations/ip-station-validation.js";

describe("nursing station validation", () => {
  it("trims and upper-cases the code and trims the name", () => {
    const data = createStationSchema.parse({ code: " ns1 ", name: "  Ward A  ", departmentId: "4", roomIds: [] });
    expect(data).toMatchObject({ code: "NS1", name: "Ward A", departmentId: 4, isActive: true });
  });

  it("rejects an empty name and a missing department", () => {
    expect(createStationSchema.safeParse({ code: "NS1", name: "", departmentId: 4 }).success).toBe(false);
    expect(createStationSchema.safeParse({ code: "NS1", name: "Ward A" }).success).toBe(false);
  });

  it("reads room ids from strings, drops blanks and repeats", () => {
    const data = createStationSchema.parse({ code: "NS1", name: "Ward A", departmentId: 4, roomIds: ["3", 3, "", "7"] });
    expect(data.roomIds).toEqual([3, 7]);
    expect(createStationSchema.parse({ code: "NS1", name: "Ward A", departmentId: 4 }).roomIds).toEqual([]);
  });

  it("rejects a room id that is not a positive number", () => {
    expect(createStationSchema.safeParse({ code: "NS1", name: "Ward A", departmentId: 4, roomIds: ["abc"] }).success).toBe(false);
    expect(createStationSchema.safeParse({ code: "NS1", name: "Ward A", departmentId: 4, roomIds: [-2] }).success).toBe(false);
  });

  it("an update has no code", () => {
    expect(updateStationSchema.parse({ name: "Ward B", departmentId: 5, roomIds: [1], isActive: false })).toEqual({ name: "Ward B", departmentId: 5, roomIds: [1], isActive: false });
  });
});

import { describe, expect, it } from "vitest";
import { createRoomSchema, updateRoomSchema } from "@/features/room/validations/room-validation";

describe("createRoomSchema", () => {
  it("trims the name, coerces the floor id and takes no code (the server issues it)", () => {
    const parsed = createRoomSchema.parse({ floorId: "3", name: " Main ",  code: "HACK" });
    expect(parsed).toEqual({ floorId: 3, name: "Main",  });
  });

  it("rejects a blank name and an over-long name", () => {
    expect(createRoomSchema.safeParse({ floorId: "3", name: "  ",  }).success).toBe(false);
    expect(createRoomSchema.safeParse({ floorId: "3", name: "x".repeat(151),  }).success).toBe(false);
  });

  it("needs a floor", () => {
    expect(createRoomSchema.safeParse({ floorId: "", name: "X",  }).success).toBe(false);
  });
});

describe("updateRoomSchema", () => {
  it("needs the active flag and ignores a codeor floor", () => {
    expect(updateRoomSchema.safeParse({ name: "X",  }).success).toBe(false);
    const parsed = updateRoomSchema.parse({ name: "X",  isActive: false, code: "NEW", floorId: 9 });
    expect(parsed).toEqual({ name: "X",  isActive: false });
  });
});

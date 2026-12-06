import { expect, it } from "vitest";
import { CompanionPreferencesSchema, DefaultCompanionPreferences } from "../../src/shared/contracts.js";

it("requires a modified boss key and bounds window opacity", () => {
  const key = CompanionPreferencesSchema.shape.bossKey;
  expect(key.parse(" Ctrl+Alt+F8 ")).toBe("Ctrl+Alt+F8");
  for (const value of ["F8", "Alt+Alt+A", "Ctrl+F25", "Ctrl+", "Ctrl+Alt+Escape"]) {
    expect(key.safeParse(value).success).toBe(false);
  }
  expect(CompanionPreferencesSchema.parse(DefaultCompanionPreferences).bossEnabled).toBe(false);
  expect(CompanionPreferencesSchema.shape.opacity.safeParse(64).success).toBe(false);
  expect(CompanionPreferencesSchema.shape.opacity.safeParse(101).success).toBe(false);
});

import { z } from "zod";

export const TxtChapterRuleSchema = z.object({
  preset: z.enum(["default", "traditional", "numbered"]),
  expression: z.string().trim().min(1).max(256).refine((expression) => {
    try {
      new RegExp(expression, "u");
      return true;
    } catch {
      return false;
    }
  }, "正则表达式语法无效").optional(),
});

export type TxtChapterRule = z.infer<typeof TxtChapterRuleSchema>;

export const TxtCleanupSchema = z.object({
  removeControls: z.boolean(),
  script: z.enum(["original", "simplified", "traditional"]),
  replacementsEnabled: z.boolean(),
  replacements: z.array(z.object({
    from: z.string().min(1).max(256).regex(/^[^\r\n]+$/),
    to: z.string().max(256).regex(/^[^\r\n]*$/),
  })).max(32),
});
export type TxtCleanup = z.infer<typeof TxtCleanupSchema>;

export const TxtPreferencesSchema = z.object({
  rule: TxtChapterRuleSchema,
  cleanup: TxtCleanupSchema,
});
export type TxtPreferences = z.infer<typeof TxtPreferencesSchema>;
export const DefaultTxtPreferences: TxtPreferences = {
  rule: { preset: "default" },
  cleanup: { removeControls: false, script: "original", replacementsEnabled: false, replacements: [] },
};

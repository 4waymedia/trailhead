import { z } from "zod";

export const FeatureLifecycleStatusSchema = z.enum([
  "planned",
  "in_progress",
  "implemented",
  "verified",
  "awaiting_merge",
  "merged",
  "completed",
]);
export type FeatureLifecycleStatus = z.infer<typeof FeatureLifecycleStatusSchema>;

export const FeatureRegistryEntrySchema = z.object({
  feature_id: z.string().min(1),
  phase: z.number().nonnegative(),
  title: z.string().min(1),
  status: FeatureLifecycleStatusSchema,
  implementation_status: z.enum(["pending", "in_progress", "implemented"]),
  verification_status: z.enum(["unverified", "passed", "failed"]),
  merge_status: z.enum(["unmerged", "awaiting_merge", "merged"]),
  branch: z.string().nullable().default(null),
  pull_request: z.string().nullable().default(null),
  merged_commit: z.string().nullable().default(null),
  acceptance_criteria: z
    .array(
      z.object({
        id: z.string().min(1),
        description: z.string().min(1),
        passed: z.boolean().default(false),
      })
    )
    .default([]),
  completed_at: z.string().datetime().nullable().default(null),
});
export type FeatureRegistryEntry = z.infer<typeof FeatureRegistryEntrySchema>;

export const FeatureRegistrySchema = z.object({
  schema_version: z.literal(1),
  updated_at: z.string().datetime(),
  features: z.array(FeatureRegistryEntrySchema),
});
export type FeatureRegistry = z.infer<typeof FeatureRegistrySchema>;

/**
 * Core-Engine-only gate:
 * An AI agent may mark implementation_status = "implemented",
 * but ONLY the Core Engine may promote a feature to "completed" after
 * verifying implementation, passing verification, merge_status === "merged",
 * and all acceptance criteria passing.
 */
export function promoteFeatureToCompleted(
  entry: FeatureRegistryEntry,
  now = new Date().toISOString()
): FeatureRegistryEntry {
  if (entry.implementation_status !== "implemented") {
    throw new Error(`Cannot complete ${entry.feature_id}: implementation_status is ${entry.implementation_status}`);
  }
  if (entry.verification_status !== "passed") {
    throw new Error(`Cannot complete ${entry.feature_id}: verification_status is ${entry.verification_status}`);
  }
  if (entry.merge_status !== "merged") {
    throw new Error(`Cannot complete ${entry.feature_id}: merge_status is ${entry.merge_status}`);
  }
  const failingAc = entry.acceptance_criteria.filter((ac) => !ac.passed);
  if (failingAc.length > 0) {
    throw new Error(
      `Cannot complete ${entry.feature_id}: ${failingAc.length} acceptance criteria not passed`
    );
  }
  return {
    ...entry,
    status: "completed",
    completed_at: now,
  };
}

export function generateFeatureStatusBoardMarkdown(registry: FeatureRegistry): string {
  const lines = [
    "| Feature ID | Phase | Feature | Planned | Development | Tested | Merged | Status |",
    "| :--- | :---: | :--- | :---: | :---: | :---: | :---: | :--- |",
  ];
  for (const f of registry.features) {
    const dev = f.implementation_status === "implemented" ? "✅" : f.implementation_status === "in_progress" ? "⏳" : "—";
    const tested = f.verification_status === "passed" ? "✅" : f.verification_status === "failed" ? "❌" : "—";
    const merged = f.merge_status === "merged" ? "✅" : f.merge_status === "awaiting_merge" ? "⏳" : "—";
    lines.push(
      `| \`${f.feature_id}\` | ${f.phase} | ${f.title} | ✅ | ${dev} | ${tested} | ${merged} | \`${f.status}\` |`
    );
  }
  return lines.join("\n");
}

// Run from server: npx tsx --env-file=.env scripts/seed-problems.ts
import { readFile } from "node:fs/promises";
import { resolve } from "node:path";
import type { JudgeTest } from "../src/judge";

interface SeedTest {
  input: string;
  expected_output: string;
  is_sample: boolean;
}

interface SeedProblem {
  title: string;
  description: string;
  time_limit_ms: number;
  tests: SeedTest[];
  reference_solution_python: string;
}

const summary = { inserted: 0, skipped: 0, failed: 0 };

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function validationErrors(item: unknown): string[] {
  if (!isRecord(item)) return ["item must be an object"];
  const errors: string[] = [];
  for (const field of ["title", "description", "reference_solution_python"] as const) {
    if (typeof item[field] !== "string" || !item[field].trim()) {
      errors.push(`${field} must be a non-empty string`);
    }
  }
  if (typeof item.time_limit_ms !== "number" ||
      !Number.isSafeInteger(item.time_limit_ms) || item.time_limit_ms <= 0) {
    errors.push("time_limit_ms must be a positive integer");
  }
  if (!Array.isArray(item.tests)) {
    errors.push("tests must be an array");
    return errors;
  }

  let samples = 0;
  let hidden = 0;
  for (const [index, test] of item.tests.entries()) {
    if (!isRecord(test) || typeof test.input !== "string" ||
        typeof test.expected_output !== "string" || typeof test.is_sample !== "boolean") {
      errors.push(`tests[${index}] requires string input/expected_output and boolean is_sample`);
      continue;
    }
    if (test.is_sample) samples++;
    else hidden++;
  }
  if (samples < 2) errors.push("at least 2 valid sample tests are required");
  if (hidden < 4) errors.push("at least 4 valid hidden tests are required");
  return errors;
}

async function main(): Promise<void> {
  let items: unknown;
  try {
    items = JSON.parse(await readFile(resolve(__dirname, "../problems/problems.json"), "utf8"));
  } catch {
    summary.failed++;
    console.error("FAILED: Could not read or parse problems/problems.json.");
    return;
  }
  if (!Array.isArray(items)) {
    summary.failed++;
    console.error("FAILED: problems/problems.json must contain an array.");
    return;
  }

  const validProblems: SeedProblem[] = [];
  for (const [index, item] of items.entries()) {
    const errors = validationErrors(item);
    if (errors.length) {
      const label = isRecord(item) && typeof item.title === "string" && item.title.trim()
        ? item.title.trim()
        : `item ${index + 1}`;
      console.log(`SKIPPED: ${label}: ${errors.join("; ")}`);
      summary.skipped++;
      continue;
    }
    // Every required field and test has been checked above.
    const problem = item as SeedProblem;
    validProblems.push({ ...problem, title: problem.title.trim() });
  }
  if (!validProblems.length) return;

  // Load clients inside main so configuration failures are caught without
  // printing exception details, tokens, or environment values.
  const { judgeSubmission } = await import("../src/judge.js");
  const { supabaseAdmin } = await import("../src/db.js");

  for (const problem of validProblems) {
    const tests: JudgeTest[] = problem.tests.map((test) => ({
      input: test.input,
      expectedOutput: test.expected_output,
    }));
    let phase = "judge";
    let createdId: string | undefined;
    let saved = false;

    try {
      // Deliberately sequential: never judge two problems at the same time.
      const result = await judgeSubmission(
        "python", problem.reference_solution_python, tests, problem.time_limit_ms
      );
      if (result.status !== "accepted" || result.passedTests !== tests.length ||
          result.totalTests !== tests.length) {
        console.error(`FAILED: ${problem.title} ${result.status} ${result.passedTests}/${result.totalTests}`);
        summary.failed++;
        continue;
      }

      phase = "check existing title";
      const { data: existing, error: lookupError } = await supabaseAdmin
        .from("problems")
        .select("id")
        .eq("title", problem.title)
        .limit(1);
      if (lookupError) throw lookupError;
      if (existing?.length) {
        console.log(`SKIPPED: ${problem.title}: title already exists`);
        summary.skipped++;
        continue;
      }

      phase = "insert problem";
      const { data: row, error: problemError } = await supabaseAdmin
        .from("problems")
        .insert({
          title: problem.title,
          description: problem.description,
          difficulty: 1,
          time_limit_ms: problem.time_limit_ms,
        })
        .select("id")
        .single();
      if (problemError) throw problemError;
      if (!row || typeof row.id !== "string") throw new Error("Missing problem id");
      createdId = row.id;

      phase = "insert tests";
      const { error: testsError } = await supabaseAdmin
        .from("problem_test_cases")
        .insert(problem.tests.map((test) => ({
          problem_id: createdId,
          input: test.input,
          expected_output: test.expected_output,
          is_sample: test.is_sample,
        })));
      if (testsError) throw testsError;

      saved = true;
      summary.inserted++;
      console.log(`INSERTED: ${problem.title}`);
    } catch {
      summary.failed++;
      if (phase === "judge") {
        console.error(`FAILED: ${problem.title} judge_error 0/${tests.length}`);
      } else {
        console.error(`FAILED: ${problem.title}: could not ${phase}`);
      }
    } finally {
      if (createdId && !saved) {
        try {
          const { error } = await supabaseAdmin.from("problems").delete().eq("id", createdId);
          if (error) throw error;
        } catch {
          console.error(`CLEANUP FAILED: ${problem.title}: newly added problem row may remain`);
        }
      }
    }
  }
}

void main().catch(() => {
  summary.failed++;
  console.error("FAILED: Seeder could not initialize or complete.");
}).finally(() => {
  console.log(`Summary: inserted=${summary.inserted}, skipped=${summary.skipped}, failed=${summary.failed}`);
  if (summary.failed > 0) process.exitCode = 1;
});

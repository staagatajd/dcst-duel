// Throwaway test: runs the real judge on a few tiny programs.
// Usage (in the server folder): npx tsx --env-file=.env scripts/judge-test.ts
import { judgeSubmission, JudgeTest, SubmissionLanguage } from "../src/judge";

// The tests of the "Even or Odd" problem.
const tests: JudgeTest[] = [
  { input: "4", expectedOutput: "Even" },
  { input: "7", expectedOutput: "Odd" },
  { input: "0", expectedOutput: "Even" },
];

const cases: {
  name: string;
  language: SubmissionLanguage;
  code: string;
  expected: string;
}[] = [
  {
    name: "correct python",
    language: "python",
    code: 'n = int(input())\nprint("Even" if n % 2 == 0 else "Odd")',
    expected: "accepted 3/3",
  },
  {
    name: "wrong python",
    language: "python",
    code: 'print("Even")',
    expected: "wrong_answer 2/3",
  },
  {
    name: "c++ with a typo",
    language: "cpp",
    code: "int main( { return 0 }",
    expected: "compile_error",
  },
  {
    name: "python that crashes",
    language: "python",
    code: 'raise Exception("boom")',
    expected: "runtime_error 0/3",
  },
  {
    name: "python endless loop",
    language: "python",
    code: "while True:\n    pass",
    expected: "time_limit 0/3",
  },
  {
    name: "correct c++",
    language: "cpp",
    code: '#include <iostream>\nint main() { int n; std::cin >> n; std::cout << (n % 2 == 0 ? "Even" : "Odd") << "\\n"; }',
    expected: "accepted 3/3",
  },
];

async function main() {
  for (const c of cases) {
    const started = Date.now();
    try {
      const result = await judgeSubmission(c.language, c.code, tests, 1000);
      const seconds = ((Date.now() - started) / 1000).toFixed(1);
      console.log(`\n${c.name}  (${seconds}s)`);
      console.log(`  expected: ${c.expected}`);
      console.log(
        `  got:      ${result.status} ${result.passedTests}/${result.totalTests}`
      );
      if (result.message) console.log(`  message:  ${result.message}`);
    } catch (error) {
      console.log(`\n${c.name}: ERROR`, (error as Error).message);
    }
  }
}

main();
// Throwaway test: runs the real judge on a few tiny programs.
// Usage (in the server folder): npx tsx --env-file=.env scripts/judge-test.ts
import { judgeSubmission, type JudgeTest } from "../src/judge";
import type { SubmissionLanguage } from "../src/submission-result";

// A few tests of the "Digit Sum" problem (including a negative number and zero).
const tests: JudgeTest[] = [
  { input: "-5072", expectedOutput: "14", isSample: true },
  { input: "99", expectedOutput: "18", isSample: true },
  { input: "0", expectedOutput: "0", isSample: true },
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
    code: 'n = abs(int(input()))\nprint(sum(int(digit) for digit in str(n)))',
    expected: "accepted 3/3",
  },
  {
    name: "wrong python",
    language: "python",
    code: 'print(0)',
    expected: "wrong_answer 1/3",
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
    code: '#include <iostream>\nint main() { long long n; std::cin >> n; if (n < 0) n = -n; int sum = 0; while (n) { sum += n % 10; n /= 10; } std::cout << sum << "\\n"; }',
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
      if (result.compileError) console.log(`  message:  ${result.compileError.text}`);
    } catch (error) {
      console.log(`\n${c.name}: ERROR`, (error as Error).message);
    }
  }
}

main();

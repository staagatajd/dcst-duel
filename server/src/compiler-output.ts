export function compilerDiagnostic(output: string): string {
  const lines: string[] = [];
  for (const raw of output.split(/\r?\n/)) {
    const line = raw.trim().replace(/\x1b\[[0-9;]*m/g, "");
    const compiler = /^(?:.+?:(\d+)(?::\d+)?:\s*)?(?:fatal )?error:\s*(.+)$/.exec(line);
    const pythonLocation = /^File "[^"]+", line (\d+)$/.exec(line);
    const pythonError = /^(?:SyntaxError|IndentationError|TabError):\s*(.+)$/.exec(line);
    if (pythonLocation) lines.push("Line " + pythonLocation[1]);
    if (compiler || pythonError) {
      const message = (compiler?.[2] ?? pythonError?.[1] ?? "")
        .replace(/(["'])([^"'<>]*[\\/][^"'<>]*)\1/g, "[file]")
        .replace(/\S*[\\/]\S*/g, "[file]")
        .replace(/[\u0000-\u001f\u007f]/g, "")
        .slice(0, 240);
      lines.push(compiler?.[1] ? "Line " + compiler[1] + ": " + message : message);
    }
    if (lines.length >= 5) break;
  }
  return lines.join("\n") || "The compiler could not build this submission.";
}

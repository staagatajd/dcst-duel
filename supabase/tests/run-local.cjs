/* eslint-disable @typescript-eslint/no-require-imports -- PostgreSQL test runner uses cjs. */
// Create and remove a disposable PostgreSQL database. Never uses Supabase credentials.
// Override POSTGRES_BIN if PostgreSQL is installed elsewhere.
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const { spawnSync } = require("node:child_process");

const root = fs.mkdtempSync(path.join(os.tmpdir(), "dcst-duel-rating-"));
const data = path.join(root, "data");
const bin = process.env.POSTGRES_BIN || (process.platform === "win32" ? "C:/Program Files/PostgreSQL/18/bin" : "");
const repo = path.resolve(__dirname, "../..");
function run(name, args) {
  const executable = path.join(bin, name + (process.platform === "win32" ? ".exe" : ""));
  const output = path.join(root, "command.log");
  const fd = fs.openSync(output, "w");
  try {
    // File handles let pg_ctl exit without a background server holding open pipes.
    const result = spawnSync(executable, args, { stdio: ["ignore", fd, fd], windowsHide: true, timeout: 30000 });
    if (result.error || result.status !== 0) {
      throw new Error(result.error?.message || fs.readFileSync(output, "utf8"));
    }
  } finally {
    fs.closeSync(fd);
  }
}

let started = false;
try {
  run("initdb", ["-D", data, "-U", "postgres", "-A", "trust", "--no-locale", "-E", "UTF8"]);
  run("pg_ctl", ["-D", data, "-l", path.join(root, "postgres.log"), "-o", "-p 15439 -h 127.0.0.1", "-w", "start"]);
  started = true;
  const prelude = path.join(root, "bootstrap.sql");
  fs.writeFileSync(prelude, `CREATE ROLE anon; CREATE ROLE authenticated; CREATE ROLE service_role; CREATE ROLE supabase_auth_admin;
CREATE SCHEMA auth;
-- Existing room/rating fixtures omit email; give those local-only fixtures a valid default.
CREATE TABLE auth.users (id uuid PRIMARY KEY, raw_user_meta_data jsonb, email text DEFAULT '2300123@vsu.edu.ph');
GRANT USAGE ON SCHEMA auth, public TO supabase_auth_admin;
GRANT SELECT, INSERT, UPDATE ON auth.users TO supabase_auth_admin;
CREATE FUNCTION auth.uid() RETURNS uuid LANGUAGE SQL AS 'SELECT nullif(current_setting(''request.jwt.claim.sub'', true), '''')::uuid';
`);
  const files = [prelude,
    ...fs.readdirSync(path.join(repo, "supabase/migrations")).filter((file) => file.endsWith(".sql")).sort()
      .map((file) => "supabase/migrations/" + file),
    "supabase/tests/finish_match.sql", "supabase/tests/public_rooms.sql", "supabase/tests/active_problems.sql",
    "supabase/tests/signup_emails.sql", "supabase/tests/rating_abuse.sql", "supabase/tests/profile_privacy.sql"];
  for (const file of files) {
    if (path.basename(file) === "20261114030000_retire_even_or_odd.sql") {
      run("psql", ["-h", "127.0.0.1", "-p", "15439", "-U", "postgres", "-d", "postgres", "-v", "ON_ERROR_STOP=1",
        "-f", path.join(repo, "supabase/tests/retired_problem_fixture.sql")]);
    }
    run("psql", ["-h", "127.0.0.1", "-p", "15439", "-U", "postgres", "-d", "postgres", "-v", "ON_ERROR_STOP=1", "-f", path.resolve(repo, file)]);
    console.log(path.basename(file) + ": passed");
  }
  const concurrent = spawnSync(process.execPath, [path.join(repo, "supabase/tests/room-concurrency.cjs"),
    path.join(bin, "psql" + (process.platform === "win32" ? ".exe" : "")), "15439"],
    { encoding: "utf8", windowsHide: true, timeout: 15000 });
  if (concurrent.status !== 0) throw new Error(concurrent.stderr || concurrent.error?.message);
  console.log(concurrent.stdout.trim());
} catch (error) {
  console.error(error.message);
  process.exitCode = 1;
} finally {
  if (started || fs.existsSync(path.join(data, "postmaster.pid"))) {
    run("pg_ctl", ["-D", data, "-m", "fast", "-w", "stop"]);
  }
  // Validate the exact temporary fixture path before recursively removing it.
  if (path.dirname(root) !== os.tmpdir() || !path.basename(root).startsWith("dcst-duel-rating-")) {
    throw new Error("Unexpected cleanup path");
  }
  try {
    fs.rmSync(root, { recursive: true, force: true, maxRetries: 10, retryDelay: 300 });
  } catch (error) {
    console.error(`Could not remove local fixture ${root}: ${error.message}`);
    process.exitCode = 1;
  }
}

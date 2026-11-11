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
  fs.writeFileSync(prelude, `CREATE ROLE anon; CREATE ROLE authenticated; CREATE ROLE service_role;
CREATE SCHEMA auth;
CREATE TABLE auth.users (id uuid PRIMARY KEY, raw_user_meta_data jsonb);
CREATE FUNCTION auth.uid() RETURNS uuid LANGUAGE SQL AS 'SELECT NULL::uuid';
`);
  const files = [prelude,
    "supabase/migrations/20261021110617_init_schema.sql",
    "supabase/migrations/20261110125416_winner_and_rating.sql",
    "supabase/migrations/20261111000000_fix_rating_floor.sql",
    "supabase/migrations/20261111010000_draws_keep_rating.sql",
    "supabase/tests/finish_match.sql"];
  for (const file of files) {
    run("psql", ["-h", "127.0.0.1", "-p", "15439", "-U", "postgres", "-d", "postgres", "-v", "ON_ERROR_STOP=1", "-f", path.resolve(repo, file)]);
    console.log(path.basename(file) + ": passed");
  }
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

// Invoked only by run-local.cjs against its disposable PostgreSQL instance.
const { spawn, spawnSync } = require("node:child_process");
const assert = require("node:assert/strict");
const [psql, port] = process.argv.slice(2);
const args = ["-h", "127.0.0.1", "-p", port, "-U", "postgres", "-d", "postgres", "-v", "ON_ERROR_STOP=1", "-Atc"];
function sql(text) {
  const result = spawnSync(psql, [...args, text], { encoding: "utf8", windowsHide: true });
  assert.equal(result.status, 0, result.stderr);
  return result.stdout.trim();
}
function contender(player, code) {
  return new Promise((resolve) => {
    const child = spawn(psql, [...args, `BEGIN; SELECT (public.reserve_room_slot('${player}','${code}',TRUE)).id; SELECT pg_sleep(1); COMMIT;`], { windowsHide: true });
    let error = "";
    child.stdout.resume();
    child.stderr.on("data", (data) => { error += data; });
    child.on("error", (error) => { throw error; });
    child.on("close", (status) => resolve({ status, error }));
  });
}
(async () => {
  const ids = [1,2,3,4].map((n) => `20000000-0000-0000-0000-00000000000${n}`);
  sql(`INSERT INTO auth.users(id,raw_user_meta_data) VALUES ${ids.map((id,i) => `('${id}','{"username":"concurrent_${i}"}')`).join(",")};
    INSERT INTO public.problems(title,description,difficulty,time_limit_ms) VALUES('Concurrency','Test',1,1000);
    SELECT public.create_waiting_room('${ids[0]}','RACING','public');`);
  const outcomes = await Promise.all([contender(ids[1], "RACING"), contender(ids[2], "RACING")]);
  assert.equal(outcomes.filter((o) => o.status === 0).length, 1, JSON.stringify(outcomes));
  assert.match(outcomes.find((o) => o.status !== 0).error, /full or no longer available/);
  assert.equal(sql("SELECT count(*) FROM public.matches WHERE room_code='RACING' AND player2_id IS NOT NULL"), "1");
  sql(`SELECT public.release_waiting_room(id,player1_id) FROM public.matches WHERE room_code='RACING';
    SELECT public.create_waiting_room('${ids[0]}','ROOMAA','public');
    SELECT public.create_waiting_room('${ids[3]}','ROOMBB','public');`);
  const duplicate = await Promise.all([contender(ids[1], "ROOMAA"), contender(ids[1], "ROOMBB")]);
  assert.equal(duplicate.filter((o) => o.status === 0).length, 1, JSON.stringify(duplicate));
  assert.match(duplicate.find((o) => o.status !== 0).error, /already in a room/);
  console.log("PostgreSQL: competing final-slot joins and same-user cross-room joins passed");
})().catch((error) => { console.error(error); process.exitCode = 1; });

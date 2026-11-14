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
function contender(player, code, onReserved) {
  return new Promise((resolve) => {
    const child = spawn(psql, [...args, `BEGIN; SELECT (public.reserve_room_slot('${player}','${code}',TRUE)).id; SELECT pg_sleep(1); COMMIT;`], { windowsHide: true });
    let error = "";
    child.stdout.on("data", (data) => {
      if (/[0-9a-f]{8}-[0-9a-f-]{27}/.test(String(data))) onReserved?.();
    });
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
  sql(`SELECT public.release_waiting_room(id,player1_id) FROM public.matches WHERE status='waiting';
    SELECT public.create_waiting_room('${ids[0]}','JOINOK','public');
    UPDATE public.matches SET open_expires_at=clock_timestamp()+interval '400 milliseconds' WHERE room_code='JOINOK';`);
  let reserved;
  const locked = new Promise((resolve) => { reserved = resolve; });
  const winner = contender(ids[1], "JOINOK", reserved);
  await Promise.race([locked, winner.then((result) => { throw new Error(`Join did not acquire the slot: ${JSON.stringify(result)}`); })]);
  // Expiry sees the old committed deadline, then waits for the join's row lock.
  // After the join commits it must recheck player2_id/open_expires_at and skip it.
  await new Promise((resolve) => setTimeout(resolve, 450));
  sql("SELECT public.expire_waiting_rooms()");
  assert.equal((await winner).status, 0);
  assert.equal(sql("SELECT status || ':' || (player2_id IS NOT NULL)::text FROM public.matches WHERE room_code='JOINOK'"), "waiting:true");
  sql(`SELECT public.release_waiting_room(id,player1_id) FROM public.matches WHERE room_code='JOINOK';
    SELECT public.create_waiting_room('${ids[0]}','EXPIRE','public');
    UPDATE public.matches SET open_expires_at=now()-interval '1 second' WHERE room_code='EXPIRE';
    SELECT public.expire_waiting_rooms();`);
  assert.notEqual((await contender(ids[1], "EXPIRE")).status, 0);
  assert.equal(sql("SELECT status || ':' || (player2_id IS NULL)::text FROM public.matches WHERE room_code='EXPIRE'"), "finished:true");
  console.log("PostgreSQL: competing joins, same-user membership, and join-versus-expiry passed");
})().catch((error) => { console.error(error); process.exitCode = 1; });

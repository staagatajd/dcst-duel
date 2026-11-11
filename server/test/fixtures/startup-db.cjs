// Preloaded only by the entrypoint regression test. Never loads an .env file.
Object.assign(process.env, {
  SUPABASE_URL: "http://127.0.0.1:1", SUPABASE_SECRET_KEY: "test-placeholder",
  SUPABASE_PUBLISHABLE_KEY: "test-placeholder", JUDGE0_URL: "http://127.0.0.1:1",
  JUDGE0_AUTH_HEADER: "X-Test-Token", JUDGE0_AUTH_TOKEN: "test-placeholder",
});
const { supabaseAdmin } = require("../../src/db.ts");
supabaseAdmin.rpc = async () => ({ data: null, error: {
  code: "PGRST202", message: "Could not find public.expire_waiting_rooms in the schema cache",
  hint: "Apply public-room migration", details: "Function missing",
} });
supabaseAdmin.from = () => {
  const builder = {
    select() { return builder; }, eq() { return builder; }, order() { return builder; }, range() { return builder; },
    then(resolve, reject) { return Promise.resolve({ data: [], error: null }).then(resolve, reject); },
  };
  return builder;
};

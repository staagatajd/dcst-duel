import { createClient } from "@supabase/supabase-js";

const supabaseUrl = process.env.SUPABASE_URL;
const secretKey = process.env.SUPABASE_SECRET_KEY;

// Stop at startup if a value is missing, instead of failing later.
if (!supabaseUrl || !secretKey) {
  throw new Error("Missing SUPABASE_URL or SUPABASE_SECRET_KEY in server/.env");
}

// Admin client: skips the database safety rules. Server only.
export const supabaseAdmin = createClient(supabaseUrl, secretKey, {
  // The server has no user session, so don't save or refresh logins.
  auth: { persistSession: false, autoRefreshToken: false },
});
import { createClient } from "@supabase/supabase-js";

const url = process.env.SUPABASE_URL ?? "http://127.0.0.1:54321";
const serviceKey = process.env.SUPABASE_SERVICE_ROLE_KEY;
const email = process.env.CRYPTO_ADMIN_EMAIL ?? "tk1ll3r@local.test";
const password = process.env.CRYPTO_ADMIN_PASSWORD ?? "CryptoLocal!2026";

if (!serviceKey) {
  console.error("SUPABASE_SERVICE_ROLE_KEY is required. Use the local service_role key only.");
  process.exit(1);
}
if (!["127.0.0.1", "localhost", "[::1]"].includes(new URL(url).hostname)) {
  console.error("Refusing to seed a remote Supabase project. This script is local only.");
  process.exit(2);
}

const admin = createClient(url, serviceKey, { auth: { persistSession: false, autoRefreshToken: false } });

let user = null;
const { data: list, error: listError } = await admin.auth.admin.listUsers({ page: 1, perPage: 1000 });
if (listError) throw listError;
user = list.users.find(item => item.email?.toLowerCase() === email.toLowerCase()) ?? null;

if (!user) {
  const { data, error } = await admin.auth.admin.createUser({
    email,
    password,
    email_confirm: true,
    user_metadata: { display_name: "CryptoTrust Admin", timezone: "Asia/Ho_Chi_Minh" },
  });
  if (error) throw error;
  user = data.user;
  console.log(`created local auth user ${email}`);
} else {
  console.log(`local auth user already exists: ${email}`);
}

const { error: profileError } = await admin
  .from("profiles")
  .update({ username: "tk1ll3r", display_name: "CryptoTrust Admin" })
  .eq("id", user.id);
if (profileError) throw profileError;

const { error: roleError } = await admin
  .from("admin_roles")
  .upsert({ user_id: user.id, role: "crypto_admin", scope: "*" }, { onConflict: "user_id,role,scope" });
if (roleError) throw roleError;

console.log(JSON.stringify({ user_id: user.id, email, username: "tk1ll3r", password, role: "crypto_admin", scope: "*" }, null, 2));

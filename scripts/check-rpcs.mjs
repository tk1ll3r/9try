// Every `.rpc("name", { … })` in the app against the functions of the local database: the function exists, and
// each argument the code sends is one of its parameters, and no parameter without a default is left out.
// Read-only; refuses any database but the local one.  node scripts/check-rpcs.mjs
import { readFileSync, readdirSync, statSync } from "node:fs";
import { join } from "node:path";
import pg from "pg";

const url = process.env.LOCAL_DATABASE_URL ?? "postgresql://postgres:postgres@127.0.0.1:54322/postgres";
if (!/@(127\.0\.0\.1|localhost):/.test(url)) throw new Error("Refusing: only the local database.");
const files = [];
const walk = dir => { for (const name of readdirSync(dir)) { const path = join(dir, name); if (statSync(path).isDirectory()) walk(path); else if (/\.(ts|tsx)$/.test(name) && !/\.test\./.test(name)) files.push(path); } };
walk("src");
const calls = [];
for (const file of files) {
  const code = readFileSync(file, "utf8");
  // `.rpc("name", {…})`, and the repositories' own `call("name", {…})` helpers.
  for (const match of code.matchAll(/(?:\.rpc|\bcall)(?:<[^>(]*>)?\(\s*"([a-z_0-9]+)"\s*(,\s*\{)?/g)) {
    let args = [];
    if (match[2]) {
      // The argument object, up to its matching brace.
      let depth = 0, end = match.index + match[0].length - 1;
      for (; end < code.length; end++) { if (code[end] === "{") depth++; else if (code[end] === "}" && --depth === 0) break; }
      const body = code.slice(match.index + match[0].length, end);
      args = [...body.matchAll(/(?:^|[,{\s])(p_[a-z_0-9]+)\s*:/g)].map(m => m[1]);
      for (const short of body.matchAll(/(?:^|[,{\s])(p_[a-z_0-9]+)\s*(?=[,}]|$)/g)) if (!args.includes(short[1])) args.push(short[1]);
    }
    // An argument object built elsewhere (a variable, a condition) cannot be read here; only the name is checked.
    const opaque = !match[2] && /^\s*,/.test(code.slice(match.index + match[0].length));
    calls.push({ file, name: match[1], args, opaque });
  }
}
const client = new pg.Client({ connectionString: url });
await client.connect();
const { rows } = await client.query(`select p.proname, p.proargnames, p.pronargs, p.pronargdefaults from pg_proc p join pg_namespace n on n.oid = p.pronamespace where n.nspname = 'public'`);
await client.end();
const problems = [];
for (const call of calls) {
  const overloads = rows.filter(row => row.proname === call.name);
  if (!overloads.length) { problems.push(`${call.file}: ${call.name} does not exist`); continue; }
  if (call.opaque) continue;
  const fits = overloads.some(row => {
    const names = (row.proargnames ?? []).slice(0, row.pronargs);
    const required = names.slice(0, row.pronargs - row.pronargdefaults);
    return call.args.every(arg => names.includes(arg)) && required.every(name => call.args.includes(name));
  });
  if (!fits) problems.push(`${call.file}: ${call.name}(${call.args.join(", ")}) fits no overload`);
}
console.log(`${calls.length} calls checked, ${problems.length} problems`);
for (const problem of problems) console.log(`  ${problem}`);
process.exit(problems.length ? 1 : 0);

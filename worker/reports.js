// Content-Security-Policy violation reports (`report-uri /api/csp-report` in public/_headers).
// The browser posts one report per blocked thing; it is boiled down to what was blocked and by which rule,
// without query strings, and kept with the app's own error reports (public.report_client_error), where the
// admin page groups them. The answer is always 204: a browser does nothing with it.

const MAX_BODY = 16 * 1024;

/** Where a blocked thing came from, without its path or query: an origin, or a keyword such as "inline". */
export function blockedSource(value) {
  const text = String(value ?? "").trim();
  if (!text) return "unknown";
  if (/^(inline|eval|wasm-eval|trusted-types-policy|trusted-types-sink)$/.test(text)) return text;
  try {
    const url = new URL(text);
    return url.protocol === "http:" || url.protocol === "https:" || url.protocol === "wss:" || url.protocol === "ws:" ? url.origin : url.protocol.replace(/:$/, "");
  } catch {
    return text.slice(0, 40);
  }
}

function pathOf(value) {
  try { return new URL(String(value)).pathname.slice(0, 200); } catch { return null; }
}

/** The one report a browser sent, in either format: `{"csp-report": {...}}` (report-uri) or a Reporting API list. */
export function summarizeCspReport(body) {
  const report = body?.["csp-report"] ?? (Array.isArray(body) ? body.find(item => item?.type === "csp-violation")?.body : null);
  if (!report || typeof report !== "object") return null;
  const directive = String(report["effective-directive"] ?? report.effectiveDirective ?? report["violated-directive"] ?? "unknown").split(" ")[0].slice(0, 40);
  const blocked = blockedSource(report["blocked-uri"] ?? report.blockedURL);
  const source = report["source-file"] ?? report.sourceFile;
  const line = report["line-number"] ?? report.lineNumber;
  const where = source ? `${blockedSource(source)}${pathOf(source) ?? ""}${line ? `:${line}` : ""}` : null;
  return {
    p_kind: "csp",
    p_message: `${directive} ${blocked}`,
    p_stack: where,
    p_path: pathOf(report["document-uri"] ?? report.documentURL),
    p_release: null,
    p_agent: null,
  };
}

export async function handleCspReport(request, env, waitUntil, send = fetch) {
  if (request.method !== "POST") return new Response(null, { status: 405 });
  const declared = Number(request.headers.get("content-length") || 0);
  if (declared > MAX_BODY) return new Response(null, { status: 204 });
  let body;
  try {
    const text = await request.text();
    if (text.length > MAX_BODY) return new Response(null, { status: 204 });
    body = JSON.parse(text);
  } catch {
    return new Response(null, { status: 204 });
  }
  const summary = summarizeCspReport(body);
  if (summary && env?.SUPABASE_URL && env?.SUPABASE_PUBLISHABLE_KEY) {
    waitUntil(send(`${env.SUPABASE_URL.replace(/\/+$/, "")}/rest/v1/rpc/report_client_error`, {
      method: "POST",
      headers: { apikey: env.SUPABASE_PUBLISHABLE_KEY, "Content-Type": "application/json" },
      body: JSON.stringify(summary),
    }).catch(() => undefined));
  }
  return new Response(null, { status: 204 });
}

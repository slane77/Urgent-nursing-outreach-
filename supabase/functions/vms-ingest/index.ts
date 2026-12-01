// Day Webster - VMS Job Board - vms-ingest
// One door for jobs arriving from the agency portals (Retinue Bridge, Retinue
// Health, TempRE, PlusUs/Brookson, Patchwork, Magnit/e-tips, Litmus/LMS).
//
// Four ways in, all landing in the same normalised vms_jobs table:
//   1. email      Brevo Inbound Parsing webhook (?secret=...), the standing feed
//   2. api        POST {source_key, jobs:[{...}]} with ?secret=..., for a
//                 collector that already has portal access
//   3. paste      a signed-in consultant pastes an email into the board
//   4. collector  the bookmarklet, with ?collector=<token>: a consultant who is
//                 already logged into a portal sends the page they are looking
//                 at. This is the route for the portals that never email
//                 (Bridge, the TempRE board, Litmus). The token only ever buys
//                 the right to add jobs, and is rotatable on its own.
//
// Portal output is wildly inconsistent (one shift in prose, forty in an HTML
// table, or a whole page of portal furniture), so parsing is done by Claude
// against a fixed schema rather than a regex per portal. Every shift gets a
// stable dedupe_hash so the same requirement seen five times lands once.

import { createClient } from "npm:@supabase/supabase-js@2.57.4";

const SUPABASE_URL = Deno.env.get("SUPABASE_URL")!;
const SERVICE_KEY = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!;
const ANON_KEY = Deno.env.get("SUPABASE_ANON_KEY")!;
const ANTHROPIC_KEY = Deno.env.get("ANTHROPIC_API_KEY") ?? "";
const ENV_SECRET = Deno.env.get("VMS_INGEST_SECRET") ?? "";

const MODELS = ["claude-haiku-4-5-20251001", "claude-3-5-haiku-latest"];

const cors = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers": "authorization, x-client-info, apikey, content-type, x-vms-secret, x-vms-collector",
  "Access-Control-Allow-Methods": "POST, OPTIONS",
};
const json = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), { status, headers: { ...cors, "Content-Type": "application/json" } });

const sb = createClient(SUPABASE_URL, SERVICE_KEY);

function safeUrl(v: unknown): string | null {try { const u=new URL(String(v??"")); return ["http:","https:"].includes(u.protocol)?u.href.slice(0,1000):null; } catch {return null;}}
// ------------------------------- helpers -------------------------------

function stripHtml(html: string): string {
  return html
    .replace(/<style[\s\S]*?<\/style>/gi, " ")
    .replace(/<script[\s\S]*?<\/script>/gi, " ")
    .replace(/<\/(tr|p|div|h\d|li)>/gi, "\n")
    .replace(/<\/t[dh]>/gi, " | ")
    .replace(/<br\s*\/?>/gi, "\n")
    .replace(/<[^>]+>/g, " ")
    .replace(/&nbsp;/g, " ").replace(/&amp;/g, "&").replace(/&lt;/g, "<")
    .replace(/&gt;/g, ">").replace(/&quot;/g, '"').replace(/&#39;/g, "'")
    .replace(/[ \t]+/g, " ")
    .replace(/\n{3,}/g, "\n\n")
    .trim();
}

async function sha256(s: string): Promise<string> {
  const buf = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(s));
  return Array.from(new Uint8Array(buf)).map(b => b.toString(16).padStart(2, "0")).join("");
}

function norm(v: unknown): string {
  return String(v ?? "").toLowerCase().replace(/\s+/g, " ").trim();
}

function parseRate(txt: unknown): { rate: number | null; unit: string } {
  const s = String(txt ?? "");
  if (!s) return { rate: null, unit: "hour" };
  const m = s.replace(/,/g, "").match(/(\d+(?:\.\d{1,2})?)/);
  const rate = m ? parseFloat(m[1]) : null;
  let unit = "hour";
  if (/day|shift|sessional|session/i.test(s)) unit = "day";
  if (/week/i.test(s)) unit = "week";
  if (/annum|year|salar/i.test(s)) unit = "year";
  return { rate, unit };
}

function parseDate(v: unknown): string | null {
  const s = String(v ?? "").trim();
  if (!s) return null;
  if (/^\d{4}-\d{2}-\d{2}$/.test(s)) return s;
  const uk = s.match(/^(\d{1,2})[\/\-.](\d{1,2})[\/\-.](\d{2,4})$/);
  if (uk) {
    const d = uk[1], mo = uk[2], y = uk[3];
    const yr = y.length === 2 ? "20" + y : y;
    return yr + "-" + mo.padStart(2, "0") + "-" + d.padStart(2, "0");
  }
  const t = Date.parse(s);
  if (!isNaN(t)) return new Date(t).toISOString().slice(0, 10);
  return null;
}

const UK_POSTCODE = /\b([A-Z]{1,2}\d{1,2}[A-Z]?)\s*(\d[A-Z]{2})\b/i;
function parsePostcode(...candidates: unknown[]): string | null {
  for (const c of candidates) {
    const m = String(c ?? "").toUpperCase().match(UK_POSTCODE);
    if (m) return m[1] + " " + m[2];
  }
  return null;
}

const REGION_BY_AREA: Record<string, string> = {
  AB:"Scotland",DD:"Scotland",DG:"Scotland",EH:"Scotland",FK:"Scotland",G:"Scotland",HS:"Scotland",
  IV:"Scotland",KA:"Scotland",KW:"Scotland",KY:"Scotland",ML:"Scotland",PA:"Scotland",PH:"Scotland",
  TD:"Scotland",ZE:"Scotland",
  BT:"Northern Ireland",
  CF:"Wales",LD:"Wales",LL:"Wales",NP:"Wales",SA:"Wales",SY:"Wales",
  NE:"North East",SR:"North East",DH:"North East",DL:"North East",TS:"North East",
  BB:"North West",BL:"North West",CA:"North West",CH:"North West",CW:"North West",FY:"North West",
  L:"North West",LA:"North West",M:"North West",OL:"North West",PR:"North West",SK:"North West",WA:"North West",WN:"North West",
  BD:"Yorkshire",DN:"Yorkshire",HD:"Yorkshire",HG:"Yorkshire",HU:"Yorkshire",LS:"Yorkshire",
  S:"Yorkshire",WF:"Yorkshire",YO:"Yorkshire",
  DE:"East Midlands",LE:"East Midlands",LN:"East Midlands",NG:"East Midlands",NN:"East Midlands",
  B:"West Midlands",CV:"West Midlands",DY:"West Midlands",HR:"West Midlands",ST:"West Midlands",
  TF:"West Midlands",WR:"West Midlands",WS:"West Midlands",WV:"West Midlands",
  CB:"East of England",CM:"East of England",CO:"East of England",IP:"East of England",
  NR:"East of England",PE:"East of England",SG:"East of England",SS:"East of England",AL:"East of England",
  E:"London",EC:"London",N:"London",NW:"London",SE:"London",SW:"London",W:"London",WC:"London",
  BR:"London",CR:"London",DA:"London",EN:"London",HA:"London",IG:"London",KT:"London",
  RM:"London",SM:"London",TW:"London",UB:"London",WD:"London",
  BN:"South East",CT:"South East",GU:"South East",HP:"South East",ME:"South East",MK:"South East",
  OX:"South East",PO:"South East",RG:"South East",RH:"South East",SL:"South East",SO:"South East",TN:"South East",
  BA:"South West",BH:"South West",BS:"South West",DT:"South West",EX:"South West",GL:"South West",
  PL:"South West",SN:"South West",SP:"South West",TA:"South West",TQ:"South West",TR:"South West",
};
function regionFrom(postcode: string | null, location: unknown): string | null {
  if (postcode) {
    const area = postcode.match(/^([A-Z]{1,2})/);
    if (area && REGION_BY_AREA[area[1]]) return REGION_BY_AREA[area[1]];
  }
  const l = norm(location);
  if (/london/.test(l)) return "London";
  if (/manchester|liverpool|lancashire|cheshire|cumbria|crewe|northwich/.test(l)) return "North West";
  if (/leeds|york|sheffield|bradford|hull/.test(l)) return "Yorkshire";
  if (/newcastle|sunderland|durham|teesside/.test(l)) return "North East";
  if (/birmingham|coventry|wolverhampton|staffordshire/.test(l)) return "West Midlands";
  if (/nottingham|leicester|derby|lincoln|northampton/.test(l)) return "East Midlands";
  if (/norwich|cambridge|ipswich|essex|norfolk|suffolk/.test(l)) return "East of England";
  if (/bristol|exeter|plymouth|cornwall|devon|somerset|dorset/.test(l)) return "South West";
  if (/brighton|southampton|portsmouth|kent|surrey|sussex|oxford|reading/.test(l)) return "South East";
  if (/cardiff|swansea|wales|wrexham/.test(l)) return "Wales";
  if (/glasgow|edinburgh|scotland|aberdeen|dundee/.test(l)) return "Scotland";
  if (/belfast|northern ireland/.test(l)) return "Northern Ireland";
  return null;
}

// -------------------------- source identification ----------------------

type SourceRow = {
  key: string; name: string; division: string | null;
  sender_match: string[] | null; subject_match: string[] | null; active: boolean;
};

async function identifySource(sender: string, subject: string, body: string, hint?: string): Promise<SourceRow | null> {
  const { data } = await sb.from("vms_sources").select("key,name,division,sender_match,subject_match,active");
  const sources = (data ?? []) as SourceRow[];
  if (hint) {
    const direct = sources.find(s => s.key === hint);
    if (direct) return direct;
  }
  const hay = norm(sender) + " " + norm(subject) + " " + norm(body).slice(0, 4000);
  for (const s of sources) {
    for (const frag of s.sender_match ?? []) {
      if (frag && norm(sender).includes(norm(frag))) return s;
    }
  }
  for (const s of sources) {
    for (const frag of s.sender_match ?? []) {
      if (frag && frag.length > 4 && hay.includes(norm(frag))) return s;
    }
  }
  return null;
}

// ----------------------------- AI extraction ---------------------------

const EXTRACT_SCHEMA = '{\n  "jobs": [\n    {\n      "external_ref": string|null,\n      "title": string|null,\n      "profession": string|null,\n      "grade": string|null,\n      "specialty": string|null,\n      "client": string|null,\n      "department": string|null,\n      "location": string|null,\n      "postcode": string|null,\n      "shift_date": string|null,\n      "end_date": string|null,\n      "shift_time": string|null,\n      "hours": number|null,\n      "rate_text": string|null,\n      "vacancies": number|null,\n      "closes_at": string|null,\n      "url": string|null,\n      "description": string|null\n    }\n  ]\n}';

async function callClaude(prompt: string): Promise<string> {
  let lastErr = "";
  for (const model of MODELS) {
    const res = await fetch("https://api.anthropic.com/v1/messages", {
      method: "POST",
      headers: {
        "x-api-key": ANTHROPIC_KEY,
        "anthropic-version": "2023-06-01",
        "Content-Type": "application/json",
      },
      body: JSON.stringify({ model, max_tokens: 8000, messages: [{ role: "user", content: prompt }] }),
    });
    if (res.ok) {
      const d = await res.json();
      return (d?.content ?? []).map((b: { type: string; text?: string }) => (b.type === "text" ? b.text : "")).join("");
    }
    lastErr = model + ": " + res.status + " " + (await res.text()).slice(0, 200);
  }
  throw new Error("Claude extraction failed - " + lastErr);
}

async function extractJobs(sourceName: string, subject: string, sender: string, body: string, fromPage: boolean) {
  const today = new Date().toISOString().slice(0, 10);
  const origin = fromPage
    ? 'This text was captured from a logged-in page of a hospital-staffing portal ("' + sourceName + '"), so it will contain navigation, filter controls, column headings, paging text and other page furniture around the actual shift list. Ignore all of that and return only the real shifts.'
    : 'This is an email sent to a UK healthcare staffing agency by a hospital-staffing portal ("' + sourceName + '"). It advertises shifts, locum bookings or vacancies the agency can fill.';

  const prompt = [
    "You are extracting bookable shifts for a UK healthcare staffing agency.",
    "",
    origin,
    "",
    "Return ONLY a JSON object matching this shape, with no markdown fences and no commentary:",
    EXTRACT_SCHEMA,
    "",
    "Field notes:",
    "- external_ref: the portal's own job/shift/requisition reference",
    "- profession: one of Nursing, Medical, AHP, HSS, Social Care, Admin, Other",
    '- grade: e.g. "Band 5", "ST3+", "Consultant"',
    "- shift_date / end_date / closes_at: YYYY-MM-DD",
    "- rate_text: the pay rate exactly as written",
    '- shift_time: e.g. "08:00-20:00", "Night", "Long day"',
    "",
    "Rules:",
    "- There are often MANY shifts, frequently as a table turned into pipe-separated rows. Return one object per distinct shift or vacancy. If one row covers a date range or several identical shifts, use shift_date and end_date and set vacancies.",
    "- Use null for anything not stated. NEVER invent, infer or guess a value, especially not rates, postcodes, dates or trust names.",
    "- Today is " + today + '; resolve relative dates ("tomorrow", "next Tuesday") against that, and assume UK day-first order for numeric dates.',
    '- If there are no actual shifts or vacancies here (a newsletter, a password reset, a timesheet or invoice reminder, an empty search result, a login or error page), return {"jobs": []}.',
    "- Do not treat the agency's own staff, signature or the portal's own menu labels as a client.",
    "",
    "Subject: " + subject,
    "From: " + sender,
    "",
    "Content:",
    body.slice(0, 24000),
  ].join("\n");

  const raw = await callClaude(prompt);
  const cleaned = raw.replace(/^```json\s*/i, "").replace(/^```\s*/i, "").replace(/```\s*$/, "").trim();
  let parsed: { jobs?: unknown[] };
  try {
    parsed = JSON.parse(cleaned);
  } catch {
    const s = cleaned.indexOf("{"), e = cleaned.lastIndexOf("}");
    if (s === -1 || e === -1) throw new Error("Could not parse extraction output");
    parsed = JSON.parse(cleaned.slice(s, e + 1));
  }
  return Array.isArray(parsed.jobs) ? parsed.jobs as Record<string, unknown>[] : [];
}

// -------------------------- normalise + insert -------------------------

async function buildRow(src: SourceRow | null, j: Record<string, unknown>, method: string, raw: unknown) {
  const postcode = parsePostcode(j.postcode, j.location, j.description);
  const rateInfo = parseRate(j.rate_text);
  const location = j.location ? String(j.location) : null;
  const sourceKey = src?.key ?? null;

  const refPart = j.external_ref ? "ref:" + norm(j.external_ref) : "";
  const fingerprint = [
    sourceKey ?? "unknown",
    refPart,
    refPart ? "" : norm(j.client),
    refPart ? "" : norm(j.title),
    refPart ? "" : norm(j.department),
    refPart ? "" : (parseDate(j.shift_date) ?? ""),
    refPart ? "" : norm(j.shift_time),
    refPart ? "" : norm(location),
  ].filter(Boolean).join("|");

  return {
    source_key: sourceKey,
    external_ref: j.external_ref ? String(j.external_ref).slice(0, 200) : null,
    dedupe_hash: await sha256(fingerprint),
    title: j.title ? String(j.title).slice(0, 300) : null,
    profession: j.profession ? String(j.profession).slice(0, 80) : (src?.division ?? null),
    grade: j.grade ? String(j.grade).slice(0, 80) : null,
    specialty: j.specialty ? String(j.specialty).slice(0, 160) : null,
    client: j.client ? String(j.client).slice(0, 240) : null,
    department: j.department ? String(j.department).slice(0, 240) : null,
    location,
    postcode,
    region: regionFrom(postcode, location),
    shift_date: parseDate(j.shift_date),
    end_date: parseDate(j.end_date),
    shift_time: j.shift_time ? String(j.shift_time).slice(0, 120) : null,
    hours: typeof j.hours === "number" ? j.hours : null,
    rate: rateInfo.rate,
    rate_text: j.rate_text ? String(j.rate_text).slice(0, 200) : null,
    rate_unit: rateInfo.unit,
    vacancies: typeof j.vacancies === "number" && j.vacancies > 0 ? Math.round(j.vacancies) : 1,
    closes_at: parseDate(j.closes_at) ? parseDate(j.closes_at) + "T23:59:59Z" : null,
    url: safeUrl(j.url),
    description: j.description ? String(j.description).slice(0, 4000) : null,
    ingest_method: method,
    raw: raw as Record<string, unknown>,
    posted_at: new Date().toISOString(),
  };
}

function dedupeBatch(rows: Record<string, unknown>[]) {
  const seen = new Set<string>();
  const out: Record<string, unknown>[] = [];
  for (const r of rows) {
    const h = String(r.dedupe_hash);
    if (seen.has(h)) continue;
    seen.add(h);
    out.push(r);
  }
  return out;
}

async function insertJobs(rows: Record<string, unknown>[]) {
  const clean = dedupeBatch(rows);
  if (!clean.length) return { found: 0, ids: [] as string[] };
  const { data, error } = await sb.from("vms_jobs")
    .upsert(clean, { onConflict: "dedupe_hash", ignoreDuplicates: true }).select("id");
  if (error) throw new Error(error.message);
  return { found: clean.length, ids: (data ?? []).map((d: { id: string }) => d.id) };
}

async function queueAlerts(ids: string[]) {
  if (!ids.length) return;
  const {error} = await sb.functions.invoke("vms-alerts", { body: { job_ids: ids } });
  if(error) console.error("Job alerts queued for scheduled recovery:",error.message);
}

// ---------------------------- payload adapters -------------------------

function adaptBrevo(p: Record<string, any>) {
  if (!Array.isArray(p?.items)) return null;
  const it = p.items[0] ?? {};
  const toAddr = Array.isArray(it.To) ? (it.To[0]?.Address ?? "") : (it.To?.Address ?? "");
  return {
    sender: it.From?.Address ?? it.From?.address ?? "",
    to: toAddr,
    subject: it.Subject ?? "",
    text: it.RawTextBody ?? it.ExtractedMarkdownMessage ?? "",
    html: it.RawHtmlBody ?? "",
  };
}

// -------------------------------- handler ------------------------------

async function secretOk(secret: string): Promise<boolean> {
  if (!secret) return false;
  if (ENV_SECRET && secret === ENV_SECRET) return true;
  const { data } = await sb.rpc("vms_check_secret", { p_secret: secret });
  return data === true;
}

async function collectorOk(token: string): Promise<boolean> {
  if (!token) return false;
  const { data } = await sb.rpc("vms_check_collector", { p_token: token });
  return data === true;
}

Deno.serve(async (req) => {
  if (req.method === "OPTIONS") return new Response("ok", { headers: cors });
  if (req.method !== "POST") return json({ error: "Method not allowed" }, 405);

  const url = new URL(req.url);
  const secret = url.searchParams.get("secret") ?? req.headers.get("x-vms-secret") ?? "";
  const collector = url.searchParams.get("collector") ?? req.headers.get("x-vms-collector") ?? "";

  let authorised = false;
  let actor = "webhook";
  let viaCollector = false;

  if (await secretOk(secret)) {
    authorised = true;
  } else if (await collectorOk(collector)) {
    authorised = true;
    viaCollector = true;
    actor = "collector";
  } else {
    const authHeader = req.headers.get("Authorization");
    if (authHeader) {
      const r = await fetch(SUPABASE_URL + "/auth/v1/user", { headers: { Authorization: authHeader, apikey: ANON_KEY } });
      if (r.ok) {
        const u = await r.json();
        const { data: profile, error: profileError } = await sb.from("user_profiles").select("user_id,role,activity_archived").eq("user_id",u.id).maybeSingle();
        authorised = !profileError && !!profile && ["admin","user"].includes(profile.role) && !profile.activity_archived;
        actor = u?.email ?? "user";
      }
    }
  }
  if (!authorised) return json({ error: "Not authorised" }, 401);

  let payload: Record<string, any>;
  try { payload = await req.json(); } catch { return json({ error: "Body must be JSON" }, 400); }

  if (JSON.stringify(payload).length > 250000) return json({error:"Email is too large. Paste only the vacancy details."},413);
  const logRow: Record<string, unknown> = { ok: true };

  try {
    // Route 1: a collector posting already-structured jobs
    if (Array.isArray(payload.jobs)) {
      if(payload.jobs.length>200)return json({error:"Maximum 200 jobs per batch"},400);
      const src = await identifySource("", "", "", payload.source_key);
      if (!src && payload.source_key) return json({ error: 'Unknown source_key "' + payload.source_key + '"' }, 400);
      const rows = [];
      for (const j of payload.jobs) rows.push(await buildRow(src, j, "api", j));
      const res = await insertJobs(rows);
      await sb.from("vms_ingest_log").insert({
        ...logRow, method: "api", source_key: src?.key ?? null,
        subject: "API post by " + actor, jobs_found: res.found, jobs_new: res.ids.length,
      });
      await queueAlerts(res.ids);
      return json({ ok: true, source: src?.key ?? null, found: res.found, inserted: res.ids.length });
    }

    // Routes 2-4: an email, a pasted email, or a captured portal page
    const brevo = adaptBrevo(payload);
    const sender = brevo?.sender ?? payload.from ?? payload.sender ?? "";
    const subject = brevo?.subject ?? payload.subject ?? "";
    const rawText = brevo?.text ?? payload.text ?? "";
    const rawHtml = brevo?.html ?? payload.html ?? "";
    const pageUrl = payload.page_url ?? "";
    const method = brevo ? "email" : (viaCollector ? "collector" : (payload.method ?? "paste"));
    const fromPage = method === "collector";

    let body = String(rawText || "").trim();
    if ((!body || body.length < 80) && rawHtml) body = stripHtml(String(rawHtml));
    if (/<html|<table|<div/i.test(body)) body = stripHtml(body);

    if (!body && !subject) {
      await sb.from("vms_ingest_log").insert({ ...logRow, method, ok: false, error: "Empty body" });
      return json({ error: "Nothing readable in that payload" }, 400);
    }

    // The collector knows which portal it was on from the page URL, which is a
    // far stronger signal than anything in the page text.
    const src = await identifySource(sender || pageUrl, subject, body, payload.source_key);
    const sourceName = src?.name ?? "an NHS staffing portal";

    const extracted = await extractJobs(sourceName, subject, sender || pageUrl, body, fromPage);
    if (!extracted.length) {
      await sb.from("vms_ingest_log").insert({
        ...logRow, method, source_key: src?.key ?? null, subject, sender: sender || pageUrl,
        jobs_found: 0, jobs_new: 0,
      });
      return json({ ok: true, source: src?.key ?? null, found: 0, inserted: 0, note: "No shifts found in that content" });
    }

    const rows = [];
    for (const j of extracted) {
      const row = await buildRow(src, j, method, { subject, sender, page_url: pageUrl, job: j });
      // a shift captured off a portal page keeps a link back to where it came from
      if (!row.url && pageUrl) row.url = safeUrl(pageUrl);
      rows.push(row);
    }
    const res = await insertJobs(rows);

    await sb.from("vms_ingest_log").insert({
      ...logRow, method, source_key: src?.key ?? null, subject, sender: sender || pageUrl,
      jobs_found: res.found, jobs_new: res.ids.length,
    });

    await queueAlerts(res.ids);

    return json({
      ok: true, source: src?.key ?? null, source_identified: !!src,
      found: res.found, inserted: res.ids.length,
    });
  } catch (e) {
    await sb.from("vms_ingest_log").insert({ ...logRow, ok: false, error: String(e).slice(0, 2000) });
    return json({ error: String(e) }, 500);
  }
});

// Day Webster - VMS Job Board - vms-alerts
// Matches newly ingested jobs against each consultant's own match rules and
// emails them what fits their desk.
//
//   POST {job_ids:[...]}   fired by vms-ingest the moment jobs land (instant)
//   POST {} or ?sweep=1    cron safety net: catch anything not yet matched
//   POST {mode:"digest"}   cron: send the queued digest to digest-mode users
//   POST {dry_run:true}    report what WOULD match, writing and sending nothing
//
// Alerts are recorded one row per (job, consultant) with a unique constraint,
// so a job re-swept or re-ingested never produces a second email.
//
// This endpoint sends email, so it is not left open: callers must present the
// shared ingest secret, or the project's service-role key (which is how
// vms-ingest invokes it internally).

import { createClient } from "npm:@supabase/supabase-js@2.57.4";

const SUPABASE_URL = Deno.env.get("SUPABASE_URL")!;
const SERVICE_KEY = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!;
const BREVO_KEY = Deno.env.get("BREVO_API_KEY") ?? "";
const SENDER_EMAIL = Deno.env.get("VMS_SENDER_EMAIL") ?? Deno.env.get("CANDIDATE_SENDER_EMAIL") ?? "compliance@daywebster.com";
const SENDER_NAME = Deno.env.get("VMS_SENDER_NAME") ?? "Day Webster Job Board";
// Defaults to the board served from this same project, so there is nothing to
// configure; set VMS_BOARD_URL once the board lives on the outreach site.
const BOARD_URL = Deno.env.get("VMS_BOARD_URL") ?? "https://urgent-nursing-outreach.vercel.app/live-jobs.html";
const ENV_SECRET = Deno.env.get("VMS_INGEST_SECRET") ?? "";
const SWEEP_HOURS = Number(Deno.env.get("VMS_SWEEP_HOURS") ?? "48");

const sb = createClient(SUPABASE_URL, SERVICE_KEY);
const json = (b: unknown, s = 200) => new Response(JSON.stringify(b), { status: s, headers: { "Content-Type": "application/json" } });

const JOB_COLS = "id,source_key,title,profession,grade,specialty,client,department,location,postcode,region,shift_date,end_date,shift_time,rate,rate_text,rate_unit,vacancies,url,description,created_at,status,closes_at";

type Job = Record<string, any>;
type Rule = Record<string, any>;
type Consultant = { id: string; name: string; email: string; alert_mode: string; alerts_enabled: boolean };

function norm(v: unknown): string {
  return String(v ?? "").toLowerCase().replace(/\s+/g, " ").trim();
}

async function authorised(req: Request): Promise<boolean> {
  const url = new URL(req.url);
  const secret = url.searchParams.get("secret") ?? req.headers.get("x-vms-secret") ?? "";
  const bearer = (req.headers.get("Authorization") ?? "").replace(/^Bearer\s+/i, "");
  if (bearer && bearer === SERVICE_KEY) return true;
  if (!secret) return false;
  if (ENV_SECRET && secret === ENV_SECRET) return true;
  const { data } = await sb.rpc("vms_check_secret", { p_secret: secret });
  return data === true;
}

// Returns a short human reason when the job fits the rule, else null.
function matches(job: Job, rule: Rule): string | null {
  if(!["new","working"].includes(job.status))return null;
  const today=new Date().toISOString().slice(0,10);
  if((job.end_date || job.shift_date) && (job.end_date || job.shift_date)<today)return null;
  if(job.closes_at && new Date(job.closes_at).getTime()<Date.now())return null;
  const text = [job.title, job.specialty, job.description, job.department, job.grade, job.client]
    .map(norm).join(" | ");

  const excl: string[] = rule.exclude_keywords ?? [];
  if (excl.some(k => k && text.includes(norm(k)))) return null;

  const why: string[] = [];

  const kw: string[] = rule.keywords ?? [];
  if (kw.length) {
    const hit = kw.find(k => k && text.includes(norm(k)));
    if (!hit) return null;
    why.push(hit);
  }

  const profs: string[] = rule.professions ?? [];
  if (profs.length) {
    const p = norm(job.profession);
    if (!p) return null;
    const hit = profs.find(x => x && (p.includes(norm(x)) || norm(x).includes(p)));
    if (!hit) return null;
    why.push(hit);
  }

  const grades: string[] = rule.grades ?? [];
  if (grades.length) {
    const g = norm(job.grade) + " " + norm(job.title);
    const hit = grades.find(x => x && g.includes(norm(x)));
    if (!hit) return null;
    why.push(hit);
  }

  const regions: string[] = rule.regions ?? [];
  if (regions.length) {
    const r = norm(job.region) + " " + norm(job.location);
    const hit = regions.find(x => x && r.includes(norm(x)));
    if (!hit) return null;
    why.push(hit);
  }

  const clients: string[] = rule.clients ?? [];
  if (clients.length) {
    const c = norm(job.client);
    const hit = clients.find(x => x && c.includes(norm(x)));
    if (!hit) return null;
    why.push(hit);
  }

  const srcs: string[] = rule.source_keys ?? [];
  if (srcs.length && !srcs.includes(job.source_key)) return null;

  const prefixes: string[] = rule.postcode_prefixes ?? [];
  if (prefixes.length) {
    const pc = String(job.postcode ?? "").toUpperCase().replace(/\s+/g, "");
    if (!pc) return null;
    const hit = prefixes.find(x => x && pc.startsWith(String(x).toUpperCase().replace(/\s+/g, "")));
    if (!hit) return null;
    why.push(hit);
  }

  // The rule is explicitly hourly. Unknown and non-hourly rates cannot satisfy it.
  if (rule.min_rate != null && (job.rate == null || !["hour","hourly"].includes(job.rate_unit) || Number(job.rate) < Number(rule.min_rate))) return null;

  return why.length ? why.slice(0, 3).join(", ") : (rule.label || "desk match");
}

function esc(s: unknown): string {
  return String(s ?? "").replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g,"&quot;").replace(/\x27/g,"&#39;");
}

function safeUrl(v: unknown): string {try { const u=new URL(String(v??"")); return ["http:","https:"].includes(u.protocol)?u.href:""; } catch {return "";}}

function fmtDate(d: string | null): string {
  if (!d) return "";
  const dt = new Date(d + "T00:00:00Z");
  if (isNaN(dt.getTime())) return String(d);
  return dt.toLocaleDateString("en-GB", { weekday: "short", day: "numeric", month: "short", timeZone: "UTC" });
}

function jobCard(job: Job, why: string, srcName: string): string {
  const bits: string[] = [];
  if (job.client) bits.push(esc(job.client));
  if (job.department) bits.push(esc(job.department));
  if (job.location) bits.push(esc(job.location));

  const when: string[] = [];
  if (job.shift_date) {
    when.push(fmtDate(job.shift_date) +
      (job.end_date && job.end_date !== job.shift_date ? " to " + fmtDate(job.end_date) : ""));
  }
  if (job.shift_time) when.push(esc(job.shift_time));

  const chips: string[] = [];
  if (job.grade) chips.push(esc(job.grade));
  if (job.profession) chips.push(esc(job.profession));
  if (job.vacancies && Number(job.vacancies) > 1) chips.push(job.vacancies + " posts");

  const heading = job.title || [job.grade, job.specialty].filter(Boolean).join(" ") || "New requirement";

  return [
    '<tr><td style="padding:14px 16px;border:1px solid #e5e7eb;border-radius:10px;background:#fff">',
    '<div style="font-size:15px;font-weight:600;color:#111827">' + esc(heading) + "</div>",
    bits.length ? '<div style="font-size:13px;color:#4b5563;margin-top:3px">' + bits.join(" &middot; ") + "</div>" : "",
    when.length ? '<div style="font-size:13px;color:#111827;margin-top:6px"><strong>' + when.join(" &middot; ") + "</strong></div>" : "",
    job.rate_text ? '<div style="font-size:13px;color:#047857;margin-top:3px">' + esc(job.rate_text) + "</div>" : "",
    chips.length ? '<div style="margin-top:8px">' + chips.map(c =>
      '<span style="display:inline-block;font-size:11px;color:#374151;background:#f3f4f6;border-radius:999px;padding:2px 9px;margin-right:5px">' + c + "</span>").join("") + "</div>" : "",
    '<div style="font-size:11px;color:#9ca3af;margin-top:9px">' + esc(srcName) +
      (why ? " &middot; matched on " + esc(why) : "") + "</div>",
    safeUrl(job.url) ? '<div style="margin-top:8px"><a href="' + esc(safeUrl(job.url)) + '" style="font-size:12px;color:#2563eb">Open on the portal</a></div>' : "",
    '</td></tr><tr><td style="height:10px"></td></tr>',
  ].join("");
}

function buildEmail(name: string, items: { job: Job; why: string; srcName: string }[]): string {
  const n = items.length;
  const head = n === 1 ? "1 new job matches your desk" : n + " new jobs match your desk";
  const first = (name || "there").split(" ")[0];
  return [
    '<div style="font-family:-apple-system,Segoe UI,Roboto,Helvetica,Arial,sans-serif;background:#f9fafb;padding:22px">',
    '<div style="max-width:640px;margin:0 auto">',
    '<div style="font-size:18px;font-weight:650;color:#111827">' + esc(head) + "</div>",
    '<div style="font-size:13px;color:#6b7280;margin:4px 0 16px">Hi ' + esc(first) +
      ", these came off the agency portals just now.</div>",
    '<table cellpadding="0" cellspacing="0" style="width:100%">',
    items.map(i => jobCard(i.job, i.why, i.srcName)).join(""),
    "</table>",
    '<div style="margin-top:6px"><a href="' + esc(BOARD_URL) +
      '" style="display:inline-block;background:#111827;color:#fff;text-decoration:none;font-size:13px;font-weight:600;padding:10px 18px;border-radius:8px">Open the job board</a></div>',
    '<div style="font-size:11px;color:#9ca3af;margin-top:18px;line-height:1.5">You are getting this because of your match rules on the Day Webster job board. Change them, or switch them off, on the board under My alerts.</div>',
    "</div></div>",
  ].join("");
}

async function sendBrevo(to: string, toName: string, subject: string, html: string) {
  if (!BREVO_KEY) return { ok: false, error: "BREVO_API_KEY not set" };
  const res = await fetch("https://api.brevo.com/v3/smtp/email", {
    method: "POST",
    headers: { "api-key": BREVO_KEY, "Content-Type": "application/json", Accept: "application/json" },
    body: JSON.stringify({
      sender: { email: SENDER_EMAIL, name: SENDER_NAME },
      to: [{ email: to, name: toName }],
      subject, htmlContent: html,
    }),
  });
  if (!res.ok) return { ok: false, error: "brevo " + res.status + ": " + (await res.text()).slice(0, 300) };
  return { ok: true };
}

function subjectFor(items: { job: Job }[]): string {
  if (items.length === 1) {
    const j = items[0].job;
    const what = j.title || [j.grade, j.specialty].filter(Boolean).join(" ") || "requirement";
    return "New job: " + what + (j.client ? " - " + j.client : "");
  }
  return items.length + " new jobs for your desk";
}


Deno.serve(async (req) => {
  if(req.method!=="POST")return json({error:"Method not allowed"},405);
  if(!(await authorised(req)))return json({error:"Not authorised"},401);
  let body: Record<string,any>={};
  try{body=await req.json();}catch{}
  const mode=body.mode==="digest"?"digest":"match", dryRun=body.dry_run===true;
  try {
    const sourceResult=await sb.from("vms_sources").select("key,name");
    const consultantResult=await sb.from("vms_consultants").select("id,user_id,name,email,alert_mode,alerts_enabled").eq("active",true);
    const ruleResult=await sb.from("vms_match_rules").select("*").eq("active",true);
    const staffResult=await sb.from("user_profiles").select("user_id").in("role",["admin","user"]).not("activity_archived","is",true);
    for(const r of [sourceResult,consultantResult,ruleResult,staffResult])if(r.error)throw r.error;
    const staff=new Set((staffResult.data??[]).map(p=>p.user_id));
    const consultants=(consultantResult.data??[]).filter(c=>staff.has(c.user_id));
    const rules=ruleResult.data??[],sources=Object.fromEntries((sourceResult.data??[]).map(s=>[s.key,s.name]));
    const own=(id:string)=>rules.filter(r=>r.consultant_id===id);
    let matched=0,emailed=0,failed=0,suppressed=0;
    const preview: any[]=[];
    if(mode==="match"){
      let query=sb.from("vms_jobs").select(JOB_COLS).in("status",["new","working"]).order("created_at",{ascending:false});
      if(Array.isArray(body.job_ids)&&body.job_ids.length)query=query.in("id",body.job_ids.slice(0,200));
      else query=query.gte("created_at",new Date(Date.now()-SWEEP_HOURS*3600000).toISOString());
      // Supabase caps each page. Page through the sweep so a busy inbox is not silently truncated.
      let offset=0;
      while(true){
        const {data:jobs,error}=await query.range(offset,offset+499);
        if(error)throw error;
        if(!jobs?.length)break;
        const pending:any[]=[];
        for(const c of consultants){
          if(!c.alerts_enabled||c.alert_mode==="off")continue;
          for(const job of jobs){
            const rule=own(c.id).find(r=>matches(job,r));
            if(!rule)continue;
            if(dryRun){preview.push({consultant:c.email,job:job.title,client:job.client,matched_on:matches(job,rule)});continue;}
            pending.push({job_id:job.id,consultant_id:c.id,rule_id:rule.id,matched_on:matches(job,rule),send_status:"pending"});
          }
        }
        if(pending.length){
          const result=await sb.from("vms_alerts").upsert(pending,{onConflict:"job_id,consultant_id",ignoreDuplicates:true}).select("id");
          if(result.error)throw result.error;matched+=(result.data??[]).length;
        }
        if(jobs.length<500)break;offset+=500;
      }
    }
    if(dryRun)return json({ok:true,mode,dry_run:true,would_match:preview.length,preview:preview.slice(0,50)});
    // Atomic claims cover both new notifications and confirmed failed sends.
    for(const c of consultants){
      const claim=await sb.rpc("vms_claim_alerts",{p_consultant:c.id,p_mode:mode});
      if(claim.error)throw claim.error;
      const batch: Array<{id:string;job_id:string;matched_on:string|null}>=claim.data??[];if(!batch.length)continue;
      const result=await sb.from("vms_jobs").select(JOB_COLS).in("id",batch.map(p=>p.job_id));
      if(result.error)throw result.error;
      const byId=Object.fromEntries((result.data??[]).map(j=>[j.id,j]));
      const valid=batch.filter(p=>byId[p.job_id] && own(c.id).some(r=>matches(byId[p.job_id],r)));
      const stale=batch.filter(p=>!valid.some(v=>v.id===p.id));
      if(stale.length){
        const r=await sb.from("vms_alerts").update({send_status:"suppressed",send_error:"Job closed or no longer matches",sent_at:null}).in("id",stale.map(p=>p.id));
        if(r.error)throw r.error;suppressed+=stale.length;
      }
      if(!valid.length)continue;
      const items=valid.map(p=>({job:byId[p.job_id],why:p.matched_on||"",srcName:sources[byId[p.job_id].source_key]||"Job email"}));
      let delivery: {ok:boolean;error?:string;uncertain?:boolean};
      try { delivery=await sendBrevo(c.email,c.name,subjectFor(items),buildEmail(c.name,items)); }
      catch { delivery={ok:false,error:"Delivery outcome uncertain. Review provider logs before retrying.",uncertain:true}; }
      const update=await sb.from("vms_alerts").update({
        send_status:delivery.ok?"sent":delivery.uncertain?"uncertain":"failed",
        sent_at:delivery.ok?new Date().toISOString():null,
        send_error:delivery.ok?null:delivery.error,
        next_attempt_at:new Date(Date.now()+300000).toISOString()
      }).in("id",valid.map(p=>p.id));
      if(update.error)throw update.error;
      if(delivery.ok)emailed+=valid.length;else failed+=valid.length;
    }
    return json({ok:true,mode,matched,emailed,failed,suppressed});
  }catch(e){console.error("VMS alerts",e);return json({error:String(e)},500);}
});

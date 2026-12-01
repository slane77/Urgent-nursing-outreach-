
var CFG = {url:window.CONFIG.SUPABASE_URL,key:window.CONFIG.SUPABASE_ANON_KEY};
var sb = window.supabase.createClient(CFG.url,CFG.key);
var REST = CFG.url + "/rest/v1";
var FUNCS = CFG.url + "/functions/v1";
var LS_SESSION = "dw_vms_session_unused";
var LS_SEEN = "dw_vms_lastseen";

var session = null, me = null, SOURCES = [], JOBS = [], RULES = [];
var sortBy = "created_at", sortDir = "desc";
var activeSources = new Set();
var lastSeen = 0, pollTimer = null;

var $ = function (s) { return document.querySelector(s); };
var $$ = function (s) { return Array.prototype.slice.call(document.querySelectorAll(s)); };
function esc(s) {
  return String(s == null ? "" : s).replace(/[&<>"']/g, function (c) {
    return { "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c];
  });
}
function store(k, v) { try { v === null ? localStorage.removeItem(k) : localStorage.setItem(k, JSON.stringify(v)); } catch (e) {} }
function recall(k) { try { var r = localStorage.getItem(k); return r ? JSON.parse(r) : null; } catch (e) { return null; } }

var toastT;
function toast(m, ms) {
  var t = $("#toast"); t.textContent = m; t.classList.add("on");
  clearTimeout(toastT); toastT = setTimeout(function () { t.classList.remove("on"); }, ms || 2800);
}
function csv(a) { return (Array.isArray(a) ? a : []).join(", "); }
function parseCsv(s) { return String(s || "").split(",").map(function (x) { return x.trim(); }).filter(Boolean); }

function fmtDate(d) {
  if (!d) return "";
  var dt = new Date(d + "T00:00:00");
  if (isNaN(dt)) return String(d);
  return dt.toLocaleDateString("en-GB", { weekday: "short", day: "numeric", month: "short" });
}
function fmtAgo(ts) {
  if (!ts) return "";
  var s = Math.max(0, (Date.now() - new Date(ts).getTime()) / 1000);
  if (s < 60) return "just now";
  if (s < 3600) return Math.floor(s / 60) + "m ago";
  if (s < 86400) return Math.floor(s / 3600) + "h ago";
  var d = Math.floor(s / 86400);
  return d === 1 ? "yesterday" : d + "d ago";
}
function fmtRate(j) {
  if (j.rate_text) return j.rate_text;
  if (j.rate == null) return "-";
  var u = j.rate_unit === "day" ? "/day" : j.rate_unit === "week" ? "/wk" : j.rate_unit === "year" ? "/yr" : "/hr";
  var n = Number(j.rate);
  return "£" + (n % 1 === 0 ? String(n) : n.toFixed(2)) + u;
}
function sourceName(k) {
  for (var i = 0; i < SOURCES.length; i++) if (SOURCES[i].key === k) return SOURCES[i].name;
  return k || "Unknown";
}


async function authFetch(path,opts,retry) {
  opts=opts||{};
  var current=await sb.auth.getSession();
  if(current.error)throw current.error;
  session=current.data.session;
  if(!session)throw new Error("Please sign in to outreach.");
  var headers=Object.assign({apikey:CFG.key,"Content-Type":"application/json"},opts.headers||{});
  headers.Authorization="Bearer "+session.access_token;
  var res=await fetch(path,Object.assign({},opts,{headers:headers}));
  if(res.status===401 && retry!==false){
    var fresh=await sb.auth.refreshSession();
    if(fresh.error||!fresh.data.session)throw new Error("Session expired. Please sign in again.");
    return authFetch(path,opts,false);
  }
  return res;
}
function api(table,query,opts) {
  return authFetch(REST+"/"+table+(query?"?"+query:""),opts).then(async function(res){
    var txt=await res.text(),data=null;
    try{data=txt?JSON.parse(txt):null;}catch(e){}
    if(!res.ok)throw new Error(data&&data.message || data&&data.error || "Request failed ("+res.status+")");
    return data;
  });
}
function rpc(name,params){return api("rpc/"+name,"",{method:"POST",body:JSON.stringify(params||{})});}
async function signIn(email,password){
 var r=await sb.auth.signInWithPassword({email:email,password:password});
 if(r.error)throw r.error; session=r.data.session; $("#password").value="";
}
function showLogin(){
 session=null;me=null;JOBS=[];RULES=[];clearInterval(pollTimer);
 $("#app").style.display="none";$("#login").style.display="grid";
 closeDrawer();$("#rows").innerHTML="";$("#rules").innerHTML="";$("#drBody").innerHTML="";$("#drFoot").innerHTML="";
}
async function signOut(){var r=await sb.auth.signOut({scope:"local"});if(r.error)return toast(r.error.message);showLogin();}
function safeUrl(value){try{var u=new URL(String(value||""));return ["http:","https:"].includes(u.protocol)?u.href:"";}catch(e){return "";}}
function jobTitle(j){return j.title || [j.grade,j.specialty||j.profession,j.department].filter(Boolean).join(" ") || "Job details pending";}


function loadMe(){return rpc("vms_my_profile").then(function(r){return Array.isArray(r)?r[0]:r;});}
var loading=false, startedFor=null, rulesDirty=false;
async function loadJobs(){
 var out=[],offset=0;
 var since=new Date(Date.now()-90*864e5).toISOString();
 while(true){
   var rows=await api("vms_jobs","select=id,source_key,external_ref,title,profession,grade,specialty,client,department,location,postcode,region,shift_date,end_date,shift_time,hours,rate,rate_text,rate_unit,vacancies,closes_at,url,description,status,owner_id,owner_name,claimed_at,status_note,ingest_method,created_at&created_at=gte."+encodeURIComponent(since)+"&order=created_at.desc,id.asc&limit=500&offset="+offset);
   out=out.concat(rows); if(rows.length<500)break; offset+=500;
   if(offset>=20000)throw new Error("More than 20,000 recent jobs. Contact your administrator to narrow the feed.");
 }
 return out;
}
async function loadAll(silent){
 if(loading)return;loading=true;
 try{
   var result=await Promise.all([api("vms_sources","select=key,name,portal_url,division,active&active=eq.true&order=name"),loadJobs()]);
   SOURCES=result[0];JOBS=result[1];
   fillSelects();renderSources();renderStats();renderBoard();
   if(!rulesDirty && !document.querySelector("#view-alerts.on")){
     RULES=me?await api("vms_match_rules","select=*&consultant_id=eq."+me.id+"&order=created_at"):[];
     renderRules();
   }
   $("#feedLine").textContent=JOBS.length+" jobs received in the last 90 days";
   $("#loadState").textContent="Updated "+new Date().toLocaleTimeString("en-GB")+" · refreshes every 30 seconds";
   if($("#view-feed").classList.contains("on"))renderFeed();
   if(!silent)toast("Board refreshed");
 }catch(e){$("#loadState").textContent="Refresh failed. Existing results may be out of date.";toast(e.message,6000);}
 finally{loading=false;}
}

function fillSelects() {
  var profs = [], regions = [];
  JOBS.forEach(function (j) {
    if (j.profession && profs.indexOf(j.profession) < 0) profs.push(j.profession);
    if (j.region && regions.indexOf(j.region) < 0) regions.push(j.region);
  });
  profs.sort(); regions.sort();
  function keep(sel, list, allLabel) {
    var cur = sel.value;
    sel.innerHTML = '<option value="">' + allLabel + "</option>" + list.map(function (v) {
      return '<option value="' + esc(v) + '">' + esc(v) + "</option>";
    }).join("");
    if (list.indexOf(cur) >= 0) sel.value = cur;
  }
  keep($("#fProf"), profs, "All professions");
  keep($("#fRegion"), regions, "All regions");
  var ps = $("#pasteSource");
  if (ps.options.length <= 1) {
    ps.innerHTML = '<option value="">Work it out</option>' + SOURCES.map(function (s) {
      return '<option value="' + esc(s.key) + '">' + esc(s.name) + "</option>";
    }).join("");
  }
}

function renderSources() {
  var counts = {};
  JOBS.forEach(function (j) { counts[j.source_key] = (counts[j.source_key] || 0) + 1; });
  $("#srcbar").innerHTML = SOURCES.map(function (s) {
    return '<button class="pill" data-src="' + esc(s.key) + '" aria-pressed="' +
      (activeSources.has(s.key) ? "true" : "false") + '">' + esc(s.name) +
      '<span class="n">' + (counts[s.key] || 0) + "</span></button>";
  }).join("");
  $$("#srcbar .pill").forEach(function (b) {
    b.onclick = function () {
      var k = b.dataset.src;
      activeSources.has(k) ? activeSources.delete(k) : activeSources.add(k);
      renderSources(); renderBoard();
    };
  });
}

function renderStats() {
  var open = JOBS.filter(function (j) { return j.status === "new" || j.status === "working"; });
  var unclaimed = open.filter(function (j) { return !j.owner_id; }).length;
  var mine = me ? JOBS.filter(function (j) { return j.owner_id === me.user_id; }).length : 0;
  var fresh = JOBS.filter(function (j) { return new Date(j.created_at).getTime() > lastSeen; }).length;
  var today = new Date().toISOString().slice(0, 10);
  var wk = new Date(Date.now() + 7 * 864e5).toISOString().slice(0, 10);
  var soon = open.filter(function (j) { return j.shift_date && j.shift_date >= today && j.shift_date <= wk; }).length;
  var cards = [["Open", open.length, ""], ["New since last visit", fresh, fresh ? "hot" : ""],
    ["Unclaimed", unclaimed, ""], ["Next 7 days", soon, ""], ["Mine", mine, ""]];
  $("#stats").innerHTML = cards.map(function (c) {
    return '<div class="stat ' + c[2] + '"><b>' + c[1] + "</b><span>" + c[0] + "</span></div>";
  }).join("");
}

function filtered() {
  var q = $("#q").value.trim().toLowerCase();
  var prof = $("#fProf").value, region = $("#fRegion").value, st = $("#fStatus").value;
  var mineOnly = $("#fMine").checked, unclaimed = $("#fUnclaimed").checked;
  var out = JOBS.filter(function (j) {
    if (activeSources.size && !activeSources.has(j.source_key)) return false;
    if (prof && j.profession !== prof) return false;
    if (region && j.region !== region) return false;
    if (st === "open") { if (j.status !== "new" && j.status !== "working") return false; }
    else if (st && j.status !== st) return false;
    if (mineOnly && (!me || j.owner_id !== me.user_id)) return false;
    if (unclaimed && j.owner_id) return false;
    if (q) {
      var hay = [j.title, j.client, j.department, j.location, j.postcode, j.specialty,
        j.grade, j.external_ref, j.description, j.region].join(" ").toLowerCase();
      if (hay.indexOf(q) < 0) return false;
    }
    return true;
  });
  var dir = sortDir === "asc" ? 1 : -1;
  out.sort(function (a, b) {
    var x = a[sortBy], y = b[sortBy];
    if (sortBy === "rate") { x = x == null ? -1 : +x; y = y == null ? -1 : +y; }
    else { x = String(x == null ? "" : x); y = String(y == null ? "" : y); }
    return x < y ? -dir : x > y ? dir : 0;
  });
  return out;
}

function renderBoard() {
  var list = filtered(), tb = $("#rows"), empty = $("#boardEmpty");
  if (!list.length) {
    tb.innerHTML = "";
    empty.style.display = "block";
    empty.innerHTML = JOBS.length
      ? "<b>Nothing matches those filters</b>Widen the search or clear a filter."
      : "<b>No jobs on the board yet</b>Forward a portal email to the ingest address, or paste one in under <em>Add jobs</em>.";
    return;
  }
  empty.style.display = "none";
  tb.innerHTML = list.map(function (j) {
    var fresh = new Date(j.created_at).getTime() > lastSeen;
    var when = j.shift_date
      ? fmtDate(j.shift_date) + (j.end_date && j.end_date !== j.shift_date ? " → " + fmtDate(j.end_date) : "")
      : "-";
    var owner = j.owner_id ? '<div class="sub">' + esc(j.owner_name || "claimed") + "</div>" : "";
    return '<tr data-id="' + j.id + '"' + (fresh ? ' class="isnew"' : "") + ">" +
      '<td data-l="Role"><div class="role">' + esc(jobTitle(j)) + "</div>" +
        '<div class="sub">' + esc([j.grade, j.profession].filter(Boolean).join(" · ")) +
        (j.vacancies > 1 ? " · " + j.vacancies + " posts" : "") + "</div></td>" +
      '<td data-l="Client"><div>' + esc(j.client || "-") + "</div>" +
        (j.department ? '<div class="sub">' + esc(j.department) + "</div>" : "") + "</td>" +
      '<td data-l="Location"><div>' + esc(j.location || "-") + "</div>" +
        '<div class="sub">' + esc([j.postcode, j.region].filter(Boolean).join(" · ")) + "</div></td>" +
      '<td data-l="When"><div class="when">' + esc(when) + "</div>" +
        (j.shift_time ? '<div class="sub">' + esc(j.shift_time) + "</div>" : "") + "</td>" +
      '<td data-l="Rate"><div class="rate">' + esc(fmtRate(j)) + "</div></td>" +
      '<td data-l="Source"><span class="tag src">' + esc(sourceName(j.source_key)) + "</span>" +
        '<div class="sub">' + fmtAgo(j.created_at) + "</div></td>" +
      '<td data-l="Status"><span class="tag ' + esc(j.status) + '">' + esc(j.status) + "</span>" + owner + "</td></tr>";
  }).join("");
  $$("#rows tr").forEach(function (tr) { tr.onclick = function () { openDrawer(tr.dataset.id); }; });
}

function openDrawer(id) {
  var j = null;
  for (var i = 0; i < JOBS.length; i++) if (JOBS[i].id === id) j = JOBS[i];
  if (!j) return;
  $("#drTitle").textContent = jobTitle(j);
  $("#drSub").textContent = [sourceName(j.source_key), j.external_ref].filter(Boolean).join(" · ");
  var rows = [
    ["Client", j.client], ["Department", j.department], ["Specialty", j.specialty],
    ["Grade", j.grade], ["Profession", j.profession],
    ["Location", [j.location, j.postcode].filter(Boolean).join(", ")], ["Region", j.region],
    ["Date", j.shift_date ? fmtDate(j.shift_date) + (j.end_date && j.end_date !== j.shift_date ? " → " + fmtDate(j.end_date) : "") : null],
    ["Time", j.shift_time], ["Hours", j.hours], ["Rate", fmtRate(j)],
    ["Posts", j.vacancies > 1 ? j.vacancies : null],
    ["Closes", j.closes_at ? fmtDate(String(j.closes_at).slice(0, 10)) : null],
    ["Reference", j.external_ref],
    ["Arrived", fmtAgo(j.created_at) + " · " + (j.ingest_method || "")],
    ["Owner", j.owner_name], ["Note", j.status_note],
  ].filter(function (r) { return r[1] !== null && r[1] !== undefined && r[1] !== "" && r[1] !== "-"; });

  $("#drBody").innerHTML =
    "<dl class='kv'>" + rows.map(function (r) { return "<dt>" + esc(r[0]) + "</dt><dd>" + esc(r[1]) + "</dd>"; }).join("") + "</dl>" +
    (j.description ? "<p style='font-size:13.5px;line-height:1.6;color:var(--ink-2)'>" + esc(j.description) + "</p>" : "") +
    (safeUrl(j.url) ? "<p><a href='" + esc(safeUrl(j.url)) + "' target='_blank' rel='noopener'>Open on the portal</a></p>" : "") +
    "<label class='fld' style='margin-top:14px'><span>Working note</span>" +
    "<input class='inp' id='drNote' value='" + esc(j.status_note || "") + "' placeholder='e.g. 3 CVs out, waiting on compliance'></label>";

  var mineAlready = me && j.owner_id === me.user_id;
  var statuses = ["new", "working", "submitted", "filled", "lost"];
  $("#drFoot").innerHTML =
    (me ? '<button class="btn ' + (mineAlready ? "" : "primary") + '" id="drClaim">' +
      (mineAlready ? "Release" : "Claim this") + "</button>" : "") +
    statuses.filter(function (s) { return s !== j.status; }).map(function (s) {
      return '<button class="btn sm" data-st="' + s + '">Mark ' + s + "</button>";
    }).join("") + '<button class="btn sm" id="drSaveNote">Save note</button>';
  $("#drSaveNote").onclick=function(){changeJob(j,"note");};
  if (me) $("#drClaim").onclick = function () { claim(j, !mineAlready); };
  $$("#drFoot [data-st]").forEach(function (b) { b.onclick = function () { setStatus(j, b.dataset.st); }; });

  $("#scrim").classList.add("on");
  $("#drawer").classList.add("on");
  $("#drawer").setAttribute("aria-hidden", "false");
}
function closeDrawer() {
  $("#scrim").classList.remove("on");
  $("#drawer").classList.remove("on");
  $("#drawer").setAttribute("aria-hidden", "true");
}

async function changeJob(j,action,status) {
 var note=$("#drNote");var controls=$$("#drFoot button");controls.forEach(b=>b.disabled=true);
 try{
   var updated=await rpc("vms_update_job",{p_id:j.id,p_action:action,p_status:status||null,p_note:note?note.value:null});
   if(Array.isArray(updated))updated=updated[0];
   Object.assign(j,updated);renderBoard();renderStats();closeDrawer();toast("Saved");
 }catch(e){toast(e.message,6000);await loadAll(true);}
 finally{controls.forEach(b=>b.disabled=false);}
}
function claim(j,take){return changeJob(j,take?"claim":"release");}
function setStatus(j,status){return changeJob(j,"status",status);}

function blankRule() {
  return { id: null, label: "", keywords: [], exclude_keywords: [], professions: [], grades: [],
    regions: [], clients: [], source_keys: [], postcode_prefixes: [], min_rate: null, active: true };
}
function renderRules() {
  if (!me) {
    $("#rules").innerHTML = "<p class='mutednote'>Your consultant record isn't set up yet, so rules can't be saved. " +
      "Ask Scott to add you and this page will pick it up.</p>";
    $("#ruleCount").textContent = "";
    return;
  }
  $("#alertMode").value = me.alert_mode || "instant";
  $("#myDivision").value = me.division || "";
  $("#whoName").textContent = me.name;
  if (!RULES.length) RULES = [blankRule()];
  $("#rules").innerHTML = RULES.map(function (r, i) {
    if(r._delete)return "";
    function f(lbl, key, ph) {
      return "<label class='fld'><span>" + lbl + "</span><input class='inp' data-i='" + i +
        "' data-k='" + key + "' value='" + esc(csv(r[key])) + "' placeholder='" + esc(ph) + "'></label>";
    }
    return "<div class='rule" + (r.active ? "" : " off") + "'>" +
      "<div class='rule-head'>" +
        "<input class='name' data-i='" + i + "' data-k='label' value='" + esc(r.label || "") +
          "' placeholder='Name this rule, e.g. Physio - North West'>" +
        "<label class='chk'><input type='checkbox' data-i='" + i + "' data-k='active'" +
          (r.active ? " checked" : "") + ">On</label>" +
        "<button class='btn sm' data-del='" + i + "'>Remove</button>" +
      "</div><div class='grid2'>" +
        f("Must mention any of", "keywords", "theatre, scrub, ODP") +
        f("Never if it mentions", "exclude_keywords", "paediatric, bank") +
        f("Professions", "professions", "Nursing, AHP") +
        f("Grades", "grades", "Band 5, Band 6") +
        f("Regions", "regions", "North West, Yorkshire") +
        f("Clients", "clients", "UHNM, Mid Cheshire") +
        f("Postcode starts with", "postcode_prefixes", "CW, M, SK") +
        "<label class='fld'><span>Minimum rate (£/hr)</span><input class='inp' type='number' step='0.25' min='0' " +
          "data-i='" + i + "' data-k='min_rate' value='" + (r.min_rate == null ? "" : r.min_rate) + "' placeholder='any'></label>" +
        "<label class='fld'><span>Only these portals</span><select class='inp' multiple size='4' data-i='" + i +
          "' data-k='source_keys' style='height:auto'>" +
          SOURCES.map(function (s) {
            return "<option value='" + esc(s.key) + "'" +
              ((r.source_keys || []).indexOf(s.key) >= 0 ? " selected" : "") + ">" + esc(s.name) + "</option>";
          }).join("") + "</select></label>" +
      "</div></div>";
  }).join("");

  $$("#rules [data-del]").forEach(function (b) {
    b.onclick = function () {
      var i = +b.dataset.del, r = RULES[i];
      if (r.id) r._delete = true; else RULES.splice(i, 1);
      rulesDirty=true;
      if (!RULES.filter(function (x) { return !x._delete; }).length) RULES.push(blankRule());
      renderRules();
    };
  });
  $$("#rules [data-k]").forEach(function (el) {
    el.onchange = function () {
      rulesDirty=true;
      var r = RULES[+el.dataset.i], k = el.dataset.k;
      if (k === "active") r.active = el.checked;
      else if (k === "label") r.label = el.value;
      else if (k === "min_rate") r.min_rate = el.value === "" ? null : +el.value;
      else if (k === "source_keys") r.source_keys = Array.prototype.slice.call(el.selectedOptions).map(function (o) { return o.value; });
      else r[k] = parseCsv(el.value);
      if (k === "active") renderRules();
    };
  });
  var live = RULES.filter(function (r) { return !r._delete && r.active; }).length;
  $("#ruleCount").textContent = live
    ? live + (live === 1 ? " rule is" : " rules are") + " live. A job matching any of them emails you."
    : "No live rules - you won't get any alerts.";
}

function saveRules() {
  if (!me) return toast("No consultant record to save against");
  if(RULES.some(r=>!r._delete && r.min_rate!=null && (!Number.isFinite(r.min_rate)||r.min_rate<0)))return toast("Minimum rate must be zero or above.");
  var btn = $("#saveRules"); btn.disabled = true;
  var chain = Promise.resolve();
  RULES.forEach(function (r) {
    chain = chain.then(function () {
      var body = {
        consultant_id: me.id, label: r.label || null,
        keywords: r.keywords || [], exclude_keywords: r.exclude_keywords || [],
        professions: r.professions || [], grades: r.grades || [], regions: r.regions || [],
        clients: r.clients || [], source_keys: r.source_keys || [],
        postcode_prefixes: r.postcode_prefixes || [], min_rate: r.min_rate, active: !!r.active,
      };
      var isBlank = !body.label && !body.keywords.length && !body.professions.length &&
        !body.grades.length && !body.regions.length && !body.clients.length &&
        !body.source_keys.length && !body.postcode_prefixes.length && body.min_rate == null;
      if (r._delete && r.id) return api("vms_match_rules", "id=eq." + r.id, { method: "DELETE" });
      if (r.id) return api("vms_match_rules", "id=eq." + r.id, { method: "PATCH", body: JSON.stringify(body) });
      if (!isBlank) return api("vms_match_rules", "", { method: "POST", body: JSON.stringify(body) });
    });
  });
  chain.then(function () {
    return api("vms_match_rules", "select=*&consultant_id=eq." + me.id + "&order=created_at");
  }).then(function (rules) {
    RULES = rules; rulesDirty=false; renderRules(); toast("Rules saved");
  }).catch(function (e) { toast("Couldn't save rules: " + e.message, 5000); })
    .then(function () { btn.disabled = false; });
}

function savePrefs() {
  if (!me) return toast("No consultant record to save against");
  var mode = $("#alertMode").value, div = $("#myDivision").value || null;
  api("vms_consultants", "id=eq." + me.id, {
    method: "PATCH",
    body: JSON.stringify({ alert_mode: mode, division: div, alerts_enabled: mode !== "off" }),
  }).then(function () { me.alert_mode = mode; me.division = div; me.alerts_enabled=mode!=="off"; toast("Saved"); })
    .catch(function (e) { toast("Couldn't save: " + e.message, 5000); });
}

function pasteIngest() {
  var body = $("#pasteBody").value.trim();
  if (!body) return toast("Paste an email in first");
  var btn = $("#pasteGo"), st = $("#pasteStatus");
  btn.disabled = true; st.innerHTML = '<span class="spin"></span> Reading it...';
  authFetch(FUNCS + "/vms-ingest", {
    method: "POST",
    body: JSON.stringify({
      text: body,
      subject: $("#pasteSubject").value || ("Pasted by " + ((me && me.name) || "a consultant")),
      source_key: $("#pasteSource").value || undefined,
      method: "paste",
    }),
  }).then(function (res) {
    return res.json().then(function (d) {
      if (!res.ok) throw new Error(d.error || "Ingest failed");
      st.textContent = d.found
        ? d.found + " job" + (d.found === 1 ? "" : "s") + " read · " + d.inserted + " added to the board" +
          (d.found - d.inserted > 0 ? " · " + (d.found - d.inserted) + " already there" : "") +
          (d.source ? " · " + sourceName(d.source) : "")
        : "No jobs found in that text.";
      if (d.inserted) { $("#pasteBody").value = ""; return loadAll(true); }
    });
  }).catch(function (e) {
    st.textContent = "";
    toast("Couldn't read that: " + e.message, 6000);
  }).then(function () { btn.disabled = false; });
}

function renderFeed() {
  var last = {}, counts = {};
  JOBS.forEach(function (j) {
    if (!last[j.source_key] || j.created_at > last[j.source_key]) last[j.source_key] = j.created_at;
    counts[j.source_key] = (counts[j.source_key] || 0) + 1;
  });
  $("#sourceHealth").innerHTML = SOURCES.map(function (s) {
    var seen = last[s.key], label, colour;
    if (!seen) { label = "No imports"; colour = "var(--ink-3)"; }
    else { label = "Imported"; colour = "var(--brand)"; }
    return "<div class='logrow'><span class='s' style='color:" + colour + "'>" + label + "</span>" +
      "<span class='m'><strong>" + esc(s.name) + "</strong>" +
      (safeUrl(s.portal_url) ? " · <a href='" + esc(safeUrl(s.portal_url)) + "' target='_blank' rel='noopener'>portal</a>" : "") +
      "</span><span class='t'>" + (counts[s.key] || 0) + " jobs" + (seen ? " · last " + fmtAgo(seen) : "") + "</span></div>";
  }).join("");

  api("vms_ingest_log", "select=created_at,source_key,method,subject,jobs_found,jobs_new,ok,error&order=created_at.desc&limit=40")
    .then(function (log) {
      $("#ingestLog").innerHTML = log.length ? log.map(function (l) {
        return "<div class='logrow'><span class='t'>" + new Date(l.created_at).toLocaleString("en-GB",
          { day: "numeric", month: "short", hour: "2-digit", minute: "2-digit" }) + "</span>" +
          "<span class='s' style='color:" + (l.ok ? "var(--good)" : "var(--bad)") + "'>" +
            (l.ok ? l.jobs_new + " new" : "failed") + "</span>" +
          "<span class='m'>" + esc(l.subject || "(no subject)") +
            (l.source_key ? " · " + esc(sourceName(l.source_key)) : " · unmatched portal") +
            (l.error ? " · " + esc(String(l.error).slice(0, 120)) : "") + "</span>" +
          "<span class='t'>" + esc(l.method || "") + "</span></div>";
      }).join("") : "<p class='mutednote'>Nothing has come in yet.</p>";
    }).catch(function () {
      $("#ingestLog").innerHTML = "<p class='mutednote'>Couldn't load the log.</p>";
    });
}

$("#loginForm").onsubmit = function (ev) {
  ev.preventDefault();
  var m = $("#loginMsg"), btn = $("#loginBtn");
  m.className = "msg"; btn.disabled = true; btn.innerHTML = '<span class="spin"></span> Signing in...';
  signIn($("#email").value.trim(), $("#password").value)
    .then(start)
    .catch(function (e) { m.className = "msg err"; m.textContent = e.message; })
    .then(function () { btn.disabled = false; btn.textContent = "Sign in"; });
};
$("#signOut").onclick = function () { signOut(); };
$("#refresh").onclick = function () { loadAll(); };
$("#scrim").onclick = closeDrawer;
$("#drClose").onclick = closeDrawer;
document.addEventListener("keydown", function (e) { if (e.key === "Escape") closeDrawer(); });
["q", "fProf", "fRegion", "fStatus", "fMine", "fUnclaimed"].forEach(function (id) {
  $("#" + id).addEventListener(id === "q" ? "input" : "change", renderBoard);
});
$$("thead th.sortable").forEach(function (th) {
  th.onclick = function () {
    var s = th.dataset.s;
    if (sortBy === s) sortDir = sortDir === "asc" ? "desc" : "asc";
    else { sortBy = s; sortDir = s === "rate" ? "desc" : "asc"; }
    renderBoard();
  };
});
$$("nav.tabs button").forEach(function (b) {
  b.onclick = function () {
    $$("nav.tabs button").forEach(function (x) { x.setAttribute("aria-selected", String(x === b)); });
    $$(".view").forEach(function (v) { v.classList.toggle("on", v.id === "view-" + b.dataset.view); });
    if (b.dataset.view === "feed") renderFeed();
  };
});
$("#addRule").onclick = function () { rulesDirty=true; RULES.push(blankRule()); renderRules(); };
$("#saveRules").onclick = saveRules;
$("#savePrefs").onclick = savePrefs;
$("#pasteGo").onclick = pasteIngest;


async function start(){
 if(!session || startedFor===session.user.id)return;
 startedFor=session.user.id;
 try{
   me=await loadMe();if(!me||!me.active)throw new Error("Your consultant account is inactive. Contact Scott.");
   $("#login").style.display="none";$("#app").style.display="flex";
   LS_SEEN="dw_vms_lastseen_"+session.user.id;lastSeen=recall(LS_SEEN)||0;
   $("#whoName").textContent=me.name;
   $("#feedSetup").textContent="The automatic inbox feed has not yet been confirmed. Contact Scott to connect the mailbox that receives your job emails.";
   await loadAll(true);store(LS_SEEN,Date.now());
   clearInterval(pollTimer);pollTimer=setInterval(function(){if(!document.hidden)loadAll(true);},30000);
 }catch(e){
   startedFor=null;$("#login").style.display="grid";$("#app").style.display="none";
   $("#loginMsg").className="msg err";$("#loginMsg").textContent=e.message;
 }
}
sb.auth.onAuthStateChange(function(event,next){
 session=next;
 if(!next){startedFor=null;showLogin();}
 else if(event==="SIGNED_IN")setTimeout(start,0);
});
sb.auth.getSession().then(function(r){if(r.error)throw r.error;session=r.data.session;if(session)return start();})
 .catch(function(e){$("#loginMsg").className="msg err";$("#loginMsg").textContent=e.message;});
document.addEventListener("visibilitychange",function(){if(!document.hidden&&session)loadAll(true);});

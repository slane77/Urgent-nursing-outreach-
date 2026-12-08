export const AHP_SPECIALTIES = new Set(["occupational_therapy","physiotherapy","radiography","speech_language","podiatry","pharmacy","dietetics","orthoptics","art_therapy","paramedic","prosthetics","audiology","biomedical_science","sterile_services","mental_health","camhs","operating_theatres"]);

export function resolveSender(profile, user, options = {}, rows = [], contact = {}) {
  const fallback = {email:profile.sender_email || user.email || 'scott.lane@daywebster.com', name:profile.sender_name || profile.full_name || 'Day Webster Group'};
  if(options.audience === 'candidates') return fallback;
  if(user.email?.trim().toLowerCase() === 'chris.shine@daywebster.com') return {...fallback,email:'chris.shine@daywebster.com'};
  const lookup=(source,sub)=>rows.find(s=>s.source===source && sub && s.sub_source===sub) || rows.find(s=>s.source===source && !s.sub_source);
  let resolved;
  if(options.fromEmail) return {email:String(options.fromEmail),name:String(options.fromName || options.fromEmail)};
  if(['ahp','nhs_scotland'].includes(options.source)) {
    if(options.subSource) resolved=lookup(options.source,options.subSource);
    if(!resolved) {
      const dept=String(contact.department || '').trim(),notes=String(contact.notes || '');
      if(AHP_SPECIALTIES.has(dept)) resolved=lookup('ahp',dept);
      else if(dept==='Advanced Nurse Practitioner' || /Source:\s*ANP/i.test(notes)) resolved=lookup('anp',null);
      else if(dept==='Emergency Nurse Practitioner' || /Source:\s*ENP/i.test(notes)) resolved=lookup('enp',null);
      else if(/Source:\s*FOI/i.test(notes)) resolved=lookup('foi',null);
      else if(/Source:\s*GP Surgery/i.test(notes)) resolved=lookup('gp_surgery',null);
    }
  } else if(options.source==='foi') resolved=lookup('foi',null);
  return resolved ? {email:resolved.email,name:resolved.name || fallback.name} : fallback;
}

export function messageContext(audience, recipient, sender, jobDetails, complexCareLink='') {
  if(audience==='candidates') return {
    ...recipient, org:'', region:recipient.county || recipient.town,
    department:recipient.specialty, _senderName:sender.name,
    _jobDetails:jobDetails || null, _complexCareLink:complexCareLink
  };
  return {...recipient, _senderName:sender.name, _jobDetails:jobDetails || null};
}

const SPECIALTY_LABELS                         = {
  occupational_therapy: "Occupational Therapy",
  physiotherapy:        "Physiotherapy",
  radiography:          "Radiography",
  speech_language:      "Speech & Language Therapy",
  podiatry:             "Podiatry",
  pharmacy:             "Pharmacy",
  dietetics:            "Dietetics",
  orthoptics:           "Orthoptics",
  art_therapy:          "Art Therapy",
  paramedic:            "Paramedic",
  prosthetics:          "Prosthetics & Orthotics",
  audiology:            "Audiology",
  biomedical_science:   "Biomedical Science",
  sterile_services:     "Sterile Services",
  mental_health:        "Mental Health",
  camhs:                "CAMHS",
  operating_theatres:   "Operating Theatres",
};

                      
                                                                   
                                                             
                                                     
 

function specialtyLabel(dept         )         {
  const d = (dept == null ? "" : String(dept)).trim();
  if (!d) return "";
  if (SPECIALTY_LABELS[d]) return SPECIALTY_LABELS[d];
  return d.replace(/_/g, " ").replace(/\b\w/g, (ch) => ch.toUpperCase());
}

function jobSummary(j                        )         {
  if (!j) return "";
  const parts           = [];
  if (j.job_title) parts.push(j.job_title);
  if (j.ward_or_department) parts.push(j.ward_or_department);
  if (j.town_or_location || j.postcode) parts.push([j.town_or_location, j.postcode].filter(Boolean).join(" "));
  if (j.days) parts.push(j.days);
  if (j.hours) parts.push(j.hours);
  if (j.rate) parts.push(j.rate);
  if (j.start_date) parts.push("Starting " + j.start_date);
  return parts.join(" · ");
}

// Raw (no-fallback) value for a token name — used to decide whether an optional [[...]] segment survives.
export function contactGreeting(contact) {
  const name = String(contact.first_name || '').trim();
  const recipient = !name || /^(?:team|there|n\/?a|unknown|not known|none|null|-+)$/i.test(name) ? 'team' : name;
  return `Dear ${recipient},`;
}

function rawVal(name        , c                         )         {
  const s = (x         ) => (x == null ? "" : String(x).trim());
  const j = (c._jobDetails || {})              ;
  switch (name) {
    case "Greeting":     return contactGreeting(c);
    case "ComplexCareLink": return s(c._complexCareLink);
    case "FirstName":    return s(c.first_name);
    case "LastName":     return s(c.last_name);
    case "Name":         return [s(c.first_name), s(c.last_name)].filter(Boolean).join(" ");
    case "Title":        return s(c.title);
    case "Org":
    case "Surgery":      return s(c.org);
    case "Group":        return s(c.care_group);
    case "Town":         return s(c.town);
    case "Region":       return s(c.region);
    case "VacancyTitle":
    case "Vacancy":
    case "Role":         return s(c.vacancy_title);
    case "JobTitle":     return s(c.job_title);
    case "Band":         return s(c.band_requested);
    case "Specialty":    return specialtyLabel(c.department);
    case "SenderName":   return s(c._senderName);
    case "JobPostcode":  return s(j.postcode);
    case "JobTown":      return s(j.town_or_location);
    case "JobWard":      return s(j.ward_or_department);
    case "JobDays":      return s(j.days);
    case "JobHours":     return s(j.hours);
    case "JobRate":      return s(j.rate);
    case "JobStartDate": return s(j.start_date);
    case "JobNotes":     return s(j.notes);
    case "JobSummary":   return jobSummary(j);
    default:             return "";
  }
}

export function personalize(text        , c                         )         {
  if (!text) return "";
  const v = (x         , fallback = "") => (x == null || String(x).trim() === "" ? fallback : String(x).trim());
  const j = (c._jobDetails || {})              ;

  // Optional [[ ... ]] segments: drop the whole segment if ANY token inside has no value.
  text = String(text).replace(/\[\[([\s\S]*?)\]\]/g, (_m        , inner        ) => {
    const names           = [];
    inner.replace(/\{\{(\w+)\}\}|«(\w+)»/g, (mm        , a         , b         ) => {
      const nm = a || b;
      if (nm) names.push(nm);
      return mm;
    });
    return names.some((n) => rawVal(n, c) === "") ? "" : inner;
  });

  const first    = v(c.first_name, "there");
  const fullName = [v(c.first_name, ""), v(c.last_name, "")].filter(Boolean).join(" ") || "there";
  const vacancy  = v(c.vacancy_title, "the role you're advertising");
  const org      = v(c.org, "your organisation");
  const group    = v(c.care_group);
  const lastName = v(c.last_name);
  const title    = v(c.title);
  const town     = v(c.town, "your area");
  const region   = v(c.region, "your area");
  const jobTitle = v(c.job_title, vacancy);

  return text
    .replaceAll("{{Greeting}}", contactGreeting(c)).replaceAll("«Greeting»", contactGreeting(c))
    .replaceAll("{{ComplexCareLink}}", v(c._complexCareLink)).replaceAll("«ComplexCareLink»", v(c._complexCareLink))
    .replaceAll("{{FirstName}}",    first).replaceAll("«FirstName»", first)
    .replaceAll("{{LastName}}",     lastName).replaceAll("«LastName»", lastName)
    .replaceAll("{{Name}}",         fullName)
    .replaceAll("{{Title}}",        title).replaceAll("«Title»", title)
    .replaceAll("{{Org}}",          org).replaceAll("«Org»", org)
    .replaceAll("{{Surgery}}",      v(c.org, "your surgery"))
    .replaceAll("{{Group}}",        group).replaceAll("«Group»", group)
    .replaceAll("{{Town}}",         town).replaceAll("«Town»", town)
    .replaceAll("{{Region}}",       region).replaceAll("«Region»", region)
    .replaceAll("{{VacancyTitle}}", vacancy)
    .replaceAll("{{Vacancy}}",      vacancy)
    .replaceAll("{{Role}}",         vacancy)
    .replaceAll("{{JobTitle}}",     jobTitle).replaceAll("«JobTitle»", jobTitle)
    .replaceAll("{{Band}}",         v(c.band_requested))
    .replaceAll("{{Specialty}}",    specialtyLabel(c.department))
    .replaceAll("{{SenderName}}",   v(c._senderName, "Day Webster Group"))
    .replaceAll("{{JobPostcode}}",  v(j.postcode))
    .replaceAll("{{JobTown}}",      v(j.town_or_location))
    .replaceAll("{{JobWard}}",      v(j.ward_or_department))
    .replaceAll("{{JobDays}}",      v(j.days))
    .replaceAll("{{JobHours}}",     v(j.hours))
    .replaceAll("{{JobRate}}",      v(j.rate))
    .replaceAll("{{JobStartDate}}", v(j.start_date))
    .replaceAll("{{JobNotes}}",     v(j.notes))
    .replaceAll("{{JobSummary}}",   jobSummary(j));
}

export function toHtml(text        )         {
  const escaped = text.replaceAll("&","&amp;").replaceAll("<","&lt;").replaceAll(">","&gt;").replaceAll('"',"&quot;").replaceAll("'","&#39;");
  // Turn bare URLs into real links — Outlook does not auto-link plain text inside HTML bodies.
  // Trailing punctuation (.,;:!?) and closing brackets are left outside the link.
  const linked = escaped.replace(/https?:\/\/[^\s<]+/g, (m) => {
    const t = m.match(/[.,;:!?)\]]+$/);
    const url = t ? m.slice(0, -t[0].length) : m;
    const tail = t ? t[0] : "";
    return `<a href="${url}">${url}</a>${tail}`;
  });
  return linked.replaceAll("\n","<br>");
}


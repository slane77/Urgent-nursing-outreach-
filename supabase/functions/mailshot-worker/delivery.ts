import { personalize, toHtml, resolveSender, messageContext } from '../_shared/email-message.mjs';
import { deliveryBlockReason } from './delivery-health.mjs';
import { mayDispatch, matchesContactSource, hasContactSourceAccess } from './safety.mjs';
import { hasComplexCareLink, createComplexCareLink } from './complex-care-link.mjs';
// send-mailshot v27 — FOI campaigns (source 'foi') send from the dedicated FOI
// mailbox held in sender_addresses (source='foi'), so trust replies land there.
// v26 — adds job-detail tokens ({{JobDays}}, {{JobHours}}, {{JobRate}},
// {{JobWard}}, {{JobPostcode}}, {{JobTown}}, {{JobStartDate}}, {{JobNotes}},
// {{JobSummary}}) sourced from an optional `jobDetails` object in the request body.
// These come from the job-email drag-and-drop feature (extract-job-email function)
// so a send that started from "find candidates near this job" can drop the
// extracted shift info straight into the template.
// v25 — candidate sends expose {{Specialty}} (candidates.specialty,
// e.g. "Mental Health", "ITU / Critical Care") alongside {{JobTitle}} (RMN, ITU...).
// v13 — adds locked-down CANDIDATE audience support.
// audience:'candidates' + candidateIds: sends to the candidates table (practice
// nurses etc.), access-checked against user_profiles.candidate_sectors (admins
// bypass). Candidate sends always go from the SIGNED-IN person's own address,
// log to candidate_sends, and stamp candidates.last_emailed_at. do_not_use and
// unsubscribed candidates are skipped server-side.
// v12: camhs added to AHP_SPECIALTIES (routes to Talking Therapies group inbox)
// and to SPECIALTY_LABELS ({{Specialty}} renders "CAMHS").
// Also: {{Group}} (care_group), «...» merge-field style, and [[ ... ]] optional
// segments that vanish when any token inside is blank.
import { createClient } from "https://esm.sh/@supabase/supabase-js@2";

const corsHeaders = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers": "authorization, x-client-info, apikey, content-type",
};

export async function deliverRecipient(req: Request, user: {id: string; email?: string}, snapshot: {subject: string; body: string}, attachments: Array<{name:string;content:string}> = []) {
  if (req.method === "OPTIONS") return new Response("ok", { headers: corsHeaders });
  if (req.method !== "POST") return new Response(JSON.stringify({ error: "Method not allowed" }), {
    status: 405, headers: { ...corsHeaders, "Content-Type": "application/json" }
  });

  try {
    const SUPABASE_URL  = Deno.env.get("SUPABASE_URL")!;
    const SERVICE_KEY   = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!;
    const ANON_KEY      = Deno.env.get("SUPABASE_ANON_KEY")!;
    const BREVO_API_KEY = Deno.env.get("BREVO_API_KEY");

    if (!BREVO_API_KEY) return new Response(JSON.stringify({
      error: "BREVO_API_KEY not set in Supabase secrets."
    }), { status: 500, headers: { ...corsHeaders, "Content-Type": "application/json" } });

    const admin = createClient(SUPABASE_URL, SERVICE_KEY);
    const body  = await req.json();
    const { templateId, contactIds, batchId, audience, candidateIds, jobDetails } = body;

    if(hasComplexCareLink(snapshot?.subject) || (hasComplexCareLink(snapshot?.body) && audience!=='candidates'))
      return new Response(JSON.stringify({error:'ComplexCareLink is supported only in candidate email bodies'}),{status:400});

    // ── Signed-in sender (the person actually sending) ──
    const { data: userProfile } = await admin
      .from('user_profiles')
      .select('sender_email, sender_name, full_name, role, candidate_sectors, allowed_sources')
      .eq('user_id', user.id)
      .single();
    if (!userProfile) return new Response(JSON.stringify({error: 'Authorised profile required'}), {status:403});
    const fallbackEmail = userProfile?.sender_email || user.email || 'scott.lane@daywebster.com';
    const fallbackName  = userProfile?.sender_name  || userProfile?.full_name || 'Day Webster Group';

    // ════════════════════════════════════════════════════════════════════
    //  CANDIDATES AUDIENCE — locked-down candidate database sends
    // ════════════════════════════════════════════════════════════════════
    if (audience === 'candidates') {
      if (!templateId || !Array.isArray(candidateIds) || candidateIds.length === 0)
        return new Response(JSON.stringify({ error: "templateId and candidateIds required" }), {
          status: 400, headers: { ...corsHeaders, "Content-Type": "application/json" }
        });
      if (candidateIds.length > 300)
        return new Response(JSON.stringify({ error: "Max 300 per batch" }), {
          status: 400, headers: { ...corsHeaders, "Content-Type": "application/json" }
        });

      const isAdmin = userProfile?.role === 'admin';
      const mySectors: string[] = Array.isArray(userProfile?.candidate_sectors) ? userProfile!.candidate_sectors : [];
      if (!isAdmin && mySectors.length === 0)
        return new Response(JSON.stringify({ error: "No candidate access" }), {
          status: 403, headers: { ...corsHeaders, "Content-Type": "application/json" }
        });

      const template = snapshot;
      if (!template) return new Response(JSON.stringify({ error: "Template not found" }), {
        status: 404, headers: { ...corsHeaders, "Content-Type": "application/json" }
      });

      const { data: cands } = await admin.from("candidates").select("*").in("id", candidateIds);
      if (!cands) return new Response(JSON.stringify({ error: "Failed to load candidates" }), {
        status: 500, headers: { ...corsHeaders, "Content-Type": "application/json" }
      });

      const theBatchId = batchId || `cand_batch_${Date.now()}`;
      const results: { candidateId: string; ok: boolean; error?: string }[] = [];
      const sendLog: Record<string, unknown>[] = [];
      const sentIds: string[] = [];

      for (const cand of cands) {
        if (!isAdmin && !mySectors.includes(cand.sector)) {
          results.push({ candidateId: cand.id, ok: false, error: "no access" });
          continue;
        }
        if (!cand.email || !cand.email.includes("@") || cand.unsubscribed || cand.status === 'do_not_use') {
          results.push({ candidateId: cand.id, ok: false, error: "skipped" });
          continue;
        }

        let complexCareLink = '';
        if(hasComplexCareLink(template.body)) {
          try {
            const link = await createComplexCareLink(admin,cand,user.id);
            if(!link){results.push({candidateId:cand.id,ok:false,error:'skipped'});continue;}
            complexCareLink=link;
          } catch {results.push({candidateId:cand.id,ok:false,error:'Personal invitation could not be created; no email sent'});continue;}
        }
        const pseudo = messageContext('candidates',cand,{email:fallbackEmail,name:fallbackName},jobDetails,complexCareLink);
        const subject  = personalize(template.subject, pseudo);
        const textBody = personalize(template.body,    pseudo);
        const htmlBody = toHtml(textBody);

        try {
          if(!await mayDispatch(admin,body,cand.id)) {results.push({candidateId:cand.id,ok:false,error:'cancelled'});continue;}
          const blocked = await deliveryBlockReason(admin,cand.email);
          if(blocked) {results.push({candidateId:cand.id,ok:false,error:'delivery blocked: '+blocked});continue;}
          const brevoRes = await fetch("https://api.brevo.com/v3/smtp/email", {
            method: "POST",
            signal: AbortSignal.timeout(15000),
            headers: { "api-key": BREVO_API_KEY, "Content-Type": "application/json", "Accept": "application/json" },
            body: JSON.stringify({
              sender: { email: fallbackEmail, name: fallbackName },
              to: [{
                email: cand.email,
                name:  [cand.first_name, cand.last_name].filter(Boolean).join(" ") || cand.email,
              }],
              subject,
              ...(attachments.length ? {attachment:attachments} : {}),
              htmlContent: htmlBody,
              textContent: textBody,
              tags: [theBatchId, "candidates", templateId],
              replyTo: { email: fallbackEmail, name: fallbackName },
            }),
          });

          if (brevoRes.ok) {
            results.push({ candidateId: cand.id, ok: true });
            sendLog.push({ candidate_id: cand.id, template_id: templateId, batch_id: theBatchId, status: "sent", sent_by: user.id });
            sentIds.push(cand.id);
          } else {
            const errText = await brevoRes.text();
            results.push({ candidateId: cand.id, ok: false, error: `Brevo ${brevoRes.status}: ${errText.slice(0,100)}` });
          }
        } catch (e) {
          results.push({ candidateId: cand.id, ok: false, error: String(e) });
        }
        await new Promise(r => setTimeout(r, 120));
      }

      if (sendLog.length > 0) { const {error} = await admin.from("candidate_sends").insert(sendLog); if (error) throw new Error("Delivery accepted but audit insert failed"); }
      if (sentIds.length > 0) {
        await admin.from("candidates").update({ last_emailed_at: new Date().toISOString() }).in("id", sentIds);
      }

      return new Response(JSON.stringify({
        sent:   results.filter(r => r.ok).length,
        failed: results.filter(r => !r.ok).length,
        total:  results.length,
        from:   [`${fallbackName} <${fallbackEmail}>`],
        results,
      }), { status: 200, headers: { ...corsHeaders, "Content-Type": "application/json" } });
    }

    // ════════════════════════════════════════════════════════════════════
    //  CONTACTS AUDIENCE (existing behaviour)
    // ════════════════════════════════════════════════════════════════════
    if (!templateId || !Array.isArray(contactIds) || contactIds.length === 0)
      return new Response(JSON.stringify({ error: "templateId and contactIds required" }), {
        status: 400, headers: { ...corsHeaders, "Content-Type": "application/json" }
      });
    if (contactIds.length > 300)
      return new Response(JSON.stringify({ error: "Max 300 per batch" }), {
        status: 400, headers: { ...corsHeaders, "Content-Type": "application/json" }
      });

    if(!hasContactSourceAccess(userProfile,body.source)) return new Response(JSON.stringify({error:'Source outside your permitted access'}),{status:403});

    // ── Team sender mappings (AHP specialty inboxes) ──
    const { data: senderRows } = await admin
      .from('sender_addresses')
      .select('email, name, source, sub_source');
    const senderList = senderRows || [];

    const template = snapshot;
    if (!template) return new Response(JSON.stringify({ error: "Template not found" }), {
      status: 404, headers: { ...corsHeaders, "Content-Type": "application/json" }
    });

    const { data: contacts } = await admin.from("contacts").select("*").in("id", contactIds);
    if (!contacts) return new Response(JSON.stringify({ error: "Failed to load contacts" }), {
      status: 500, headers: { ...corsHeaders, "Content-Type": "application/json" }
    });

    const theBatchId = batchId || `batch_${Date.now()}`;
    const results: { contactId: string; ok: boolean; error?: string }[] = [];
    const sendLog: Record<string, unknown>[] = [];
    const sentContactIds: string[] = [];
    const fromsUsed = new Set<string>();

    for (const contact of contacts) {
      if (contact.outreach_protected || !contact.email || !contact.email.includes("@") || !["lead", "live"].includes(contact.status) || (body.source === "hcp" && (!["lead", "live"].includes(contact.status) || contact.hcp_outreach_status !== "ready"))) {
        results.push({ contactId: contact.id, ok: false, error: "skipped" });
        continue;
      }

      if(!matchesContactSource(contact,body.source,body.subSource)) {
        results.push({contactId:contact.id,ok:false,error:'skipped'}); continue;
      }
      // Resolve the "send from" for THIS contact.
      const resolved = resolveSender(userProfile,user,body,senderList,contact);
      const fromEmail = resolved.email;
      const fromName = resolved.name;
      fromsUsed.add(`${fromName} <${fromEmail}>`);

      const contactWithSender = messageContext('contacts',contact,resolved,jobDetails);
      const subject  = personalize(template.subject, contactWithSender);
      const textBody = personalize(template.body,    contactWithSender);
      const htmlBody = toHtml(textBody);

      try {
        if(!await mayDispatch(admin,body,contact.id)) {results.push({contactId:contact.id,ok:false,error:'cancelled'});continue;}
        const blocked = await deliveryBlockReason(admin,contact.email);
        if(blocked) {results.push({contactId:contact.id,ok:false,error:'delivery blocked: '+blocked});continue;}
        const brevoRes = await fetch("https://api.brevo.com/v3/smtp/email", {
          method: "POST",
          signal: AbortSignal.timeout(15000),
          headers: { "api-key": BREVO_API_KEY, "Content-Type": "application/json", "Accept": "application/json" },
          body: JSON.stringify({
            sender: { email: fromEmail, name: fromName },
            to: [{
              email: contact.email,
              name:  [contact.first_name, contact.last_name].filter(Boolean).join(" ") || contact.email,
            }],
            subject,
            ...(attachments.length ? {attachment:attachments} : {}),
            htmlContent: htmlBody,
            textContent: textBody,
            customId: contact.id,
            tags: [theBatchId, templateId],
            replyTo: { email: fromEmail, name: fromName },
          }),
        });

        if (brevoRes.ok) {
          results.push({ contactId: contact.id, ok: true });
          sendLog.push({ contact_id: contact.id, template_id: templateId, batch_id: theBatchId, status: "sent", sent_by: user.id });
          sentContactIds.push(contact.id);
        } else {
          const errText = await brevoRes.text();
          results.push({ contactId: contact.id, ok: false, error: `Brevo ${brevoRes.status}: ${errText.slice(0,100)}` });
        }
      } catch (e) {
        results.push({ contactId: contact.id, ok: false, error: String(e) });
      }
      await new Promise(r => setTimeout(r, 120));
    }

    if (sendLog.length > 0) { const {error} = await admin.from("email_sends").insert(sendLog); if (error) throw new Error("Delivery accepted but audit insert failed"); }

    if (sentContactIds.length > 0) {
      const followUpDate = new Date();
      followUpDate.setDate(followUpDate.getDate() + 14);
      await admin.from("contacts").update({
        stage: "contacted",
        follow_up_date: followUpDate.toISOString().split("T")[0]
      }).in("id", sentContactIds).eq("stage", "new");
    }

    return new Response(JSON.stringify({
      sent:   results.filter(r => r.ok).length,
      failed: results.filter(r => !r.ok).length,
      total:  results.length,
      from:   Array.from(fromsUsed),
      results,
    }), { status: 200, headers: { ...corsHeaders, "Content-Type": "application/json" } });

  } catch (e) {
    return new Response(JSON.stringify({ error: "Unexpected error: " + String(e) }), {
      status: 500, headers: { ...corsHeaders, "Content-Type": "application/json" }
    });
  }
}


import { createClient } from 'jsr:@supabase/supabase-js@2';

const SUPABASE_URL = Deno.env.get('SUPABASE_URL')!;
const SUPABASE_SERVICE_KEY = Deno.env.get('SUPABASE_SERVICE_ROLE_KEY')!;

const CORS = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Headers': 'content-type',
  'Content-Type': 'application/json',
};

const EVENT_MAP: Record<string, string> = {
  'request': 'sent', 'sent': 'sent', 'delivered': 'delivered',
  'opened': 'opened', 'open': 'opened', 'uniqueOpened': 'opened', 'unique_opened': 'opened', 'proxy_open': 'opened', 'first_opening': 'opened',
  'click': 'clicked', 'clicked': 'clicked',
  'soft_bounce': 'soft_bounce', 'softBounce': 'soft_bounce', 'soft-bounce': 'soft_bounce',
  'hard_bounce': 'hard_bounce', 'hardBounce': 'hard_bounce', 'hard-bounce': 'hard_bounce',
  'unsubscribe': 'unsubscribed', 'unsubscribed': 'unsubscribed',
  'spam': 'complaint', 'complaint': 'complaint',
  'invalid_email': 'hard_bounce', 'blocked': 'hard_bounce', 'deferred': 'deferred',
  'reply': 'replied', 'error': 'error', 'list_addition': 'list_addition',
};

function parseEventDate(event: Record<string, unknown>): string {
  const raw = event.ts_event ?? event.ts ?? event.date ?? event['date_event'] ?? event['date_sent'] ?? null;
  if (raw == null) return new Date().toISOString();
  if (typeof raw === 'number' || (typeof raw === 'string' && /^\d+$/.test(String(raw).trim()))) {
    let n = Number(raw);
    if (n < 1e12) n = n * 1000;
    const d = new Date(n);
    if (!isNaN(d.getTime())) return d.toISOString();
  }
  if (typeof raw === 'string') {
    let d = new Date(raw);
    if (!isNaN(d.getTime())) return d.toISOString();
    d = new Date(raw.replace(' ', 'T'));
    if (!isNaN(d.getTime())) return d.toISOString();
  }
  return new Date().toISOString();
}

Deno.serve(async (req: Request) => {
  if (req.method === 'OPTIONS') return new Response(null, { headers: CORS });

  const sb = createClient(SUPABASE_URL, SUPABASE_SERVICE_KEY);

  let parsed: unknown = null;
  try {
    parsed = await req.json();
  } catch {
    return new Response(JSON.stringify({ error: 'Invalid JSON' }), { status: 200, headers: CORS });
  }

  const events: Record<string, unknown>[] = Array.isArray(parsed)
    ? parsed as Record<string, unknown>[]
    : (parsed ? [parsed as Record<string, unknown>] : []);

  let processed = 0;
  const errors: string[] = [];

  for (const event of events) {
    try {
      // Preview copies have their own audit and must not change outreach metrics or contacts.
      const tags = [event.tag,event.tags].flatMap(value=>Array.isArray(value)?value:typeof value==='string'?[value]:[]);
      if(tags.includes('outreach-test')) {processed++;continue;}
      const email      = String(event.email || event.to || event['recipient'] || '').toLowerCase().trim();
      const brevoEvent = String(event.event || event['type'] || event['status'] || 'unknown');
      const eventType  = EVENT_MAP[brevoEvent] ?? brevoEvent;
      const occurredAt = parseEventDate(event);
      const batchId    = String(event.tag || (event.tags as string[])?.[0] || '');
      const linkUrl    = String(event.link || event.url || '');
      // Brevo sends the bounce/block detail in 'reason' (sometimes 'error')
      const reason     = String(event.reason || event['error'] || '').trim();
      const subject    = String(event.subject || '').trim();

      if (!email) { errors.push('missing email for event ' + brevoEvent); continue; }

      const { data: contact } = await sb
        .from('contacts').select('id, status, stage, notes').eq('email', email).maybeSingle();
      const contactId = contact?.id || null;

      const { error: insErr } = await sb.from('email_events').insert({
        contact_id: contactId, email, event_type: eventType,
        batch_id: batchId || null, link_url: linkUrl || null,
        occurred_at: occurredAt, event_data: event,
      });
      if (insErr) { errors.push('insert(' + eventType + '): ' + insErr.message); continue; }

      if (contactId && contact) {
        const today = new Date().toISOString().split('T')[0];
        const reasonSuffix = reason ? ` (${reason})` : '';
        if (eventType === 'unsubscribed') {
          await sb.from('contacts').update({ status: 'unsubscribed', stage: 'opted_out', notes: (contact.notes ? contact.notes + ' | ' : '') + `Unsubscribed via Brevo: ${today}` }).eq('id', contactId);
        } else if (eventType === 'hard_bounce') {
          await sb.from('contacts').update({ status: 'bounced', notes: (contact.notes ? contact.notes + ' | ' : '') + `Hard bounce ${today}${reasonSuffix}` }).eq('id', contactId);
        } else if (eventType === 'soft_bounce') {
          await sb.from('contacts').update({ notes: (contact.notes ? contact.notes + ' | ' : '') + `Soft bounce ${today}${reasonSuffix}` }).eq('id', contactId);
        } else if (eventType === 'complaint') {
          await sb.from('contacts').update({ status: 'unsubscribed', stage: 'opted_out', notes: (contact.notes ? contact.notes + ' | ' : '') + `Spam complaint via Brevo: ${today}` }).eq('id', contactId);
        } else if (eventType === 'opened' && contact.stage === 'new') {
          await sb.from('contacts').update({ stage: 'contacted' }).eq('id', contactId);
        } else if (eventType === 'clicked') {
          await sb.from('contacts').update({ stage: 'responded' }).eq('id', contactId).in('stage', ['new', 'contacted']);
        }
      }
      processed++;
    } catch (e) { errors.push(String(e)); }
  }

  return new Response(JSON.stringify({ processed, errors }), { status: 200, headers: CORS });
});


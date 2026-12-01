export function normaliseEmail(value) { return String(value || '').trim().toLowerCase(); }

export function invalidEmailReason(value) {
  const email = normaliseEmail(value);
  if (!/^[a-z0-9.!#$%&'*+/=?^_`{|}~-]+@[a-z0-9](?:[a-z0-9.-]*[a-z0-9])?\.[a-z]{2,63}$/i.test(email) || email.includes('..')) return 'Invalid email address';
  const domain = email.split('@')[1];
  if (email.startsWith('.') || email.includes('.@') || domain.split('.').some(label=>!label || label.length>63 || label.startsWith('-') || label.endsWith('-'))) return 'Invalid email address';
  if (/(^|\.)(import|invalid|test|localhost|example)$/.test(domain) || /(^|\.)example\.(com|org|net)$/.test(domain)) return 'Placeholder email address';
  return null;
}

export function eventBlockReason(permanent, recent) {
  if (permanent?.length) return 'Previous hard bounce, unsubscribe or complaint';
  const last = recent?.[0];
  if (last?.event_type === 'soft_bounce') return 'Recent soft bounce; review delivery reason before retrying';
  return null;
}

// Fail closed if delivery history cannot be checked. Applies to contacts and candidates.
export async function deliveryBlockReason(admin, value, now = Date.now()) {
  const invalid = invalidEmailReason(value);
  if (invalid) return invalid;
  const email = normaliseEmail(value);
  const [permanent, recent] = await Promise.all([
    admin.from('email_events').select('event_type').eq('email',email).in('event_type',['hard_bounce','unsubscribed','complaint']).limit(1),
    admin.from('email_events').select('event_type,occurred_at').eq('email',email).in('event_type',['soft_bounce','delivered']).gte('occurred_at',new Date(now-30*86400000).toISOString()).order('occurred_at',{ascending:false}).order('event_type',{ascending:false}).limit(1)
  ]);
  if (permanent.error || recent.error) return 'Delivery history unavailable; nothing sent';
  return eventBlockReason(permanent.data, recent.data);
}

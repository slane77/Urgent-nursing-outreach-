// Conservative classification of the recipient's recorded remit, not eligibility.
// Notes and earlier marketing copy are deliberately excluded from automatic matching.
export function textAge(value) {
  const text=String(value||'').toLowerCase();
  const adult=/\badults?\b|\bolder (?:people|adults?)\b/.test(text);
  const cyp=/\bb?cyp(?:cc)?\b|\bchildren(?:s|'s|’s)?\b|\bchild\b|\bpa?ediatric\w*\b|\bcamhs\b|\byoung people\b/.test(text);
  const all=/\ball[\s-]*ages?\b|\baacc\b/.test(text);
  if(adult && cyp)return 'all_ages';
  // A CYP or adult specialist can work within a wider all-age department.
  if(cyp)return 'cyp';
  if(adult)return 'adult';
  if(all)return 'all_ages';
  return null;
}

export function mailboxAge(email) {
  const local=String(email||'').toLowerCase().split('@')[0];
  const adult=/(?:^|[._+-])adults?(?:[._+-]|socialcare|commissioning|care|services|$)|olderpeoples/.test(local);
  const cyp=/children|paediatr|pediatr|(?:^|[._+-])(?:b?cyp(?:cc|tcp|cic|continuing|team|commissioning)?|camhs)|ciccypduty|scypscontinuing|nwlcamhspc/.test(local);
  if(adult && cyp)return 'all_ages';
  if(cyp)return 'cyp';
  if(adult)return 'adult';
  if(/all[._+-]?ages?/.test(local))return 'all_ages';
  // Only general AACC routes; MH/LD subteams need their own age evidence.
  if(/(?:^|[._+-])aacc[c]?[._+-]?(?:brokerage|commissioning|contracts|sourcing|placementofficer|referralsandenquiries)/.test(local))return 'all_ages';
  return null;
}

export function classifyHcpAge(c) {
  const email=mailboxAge(c.email);
  const role=textAge(c.job_title || c.title);
  const org=textAge(c.org);
  const group=textAge(c.group_name);
  const result=(age,basis,value)=>({age,evidence:`${basis}: ${value}`});
  if(email && role && email!==role && email!=='all_ages' && role!=='all_ages')
    return result('unconfirmed','Conflicting mailbox and role',`${c.email}; ${c.job_title||c.title}`);
  if(email && email!=='all_ages')return result(email,'Mailbox wording',c.email);
  if(role && /\bcyp\s*(?:and|&)\s*chc\b/i.test(c.job_title||c.title||''))
    return result('unconfirmed','Role needs age-scope confirmation',c.job_title||c.title);
  if(role==='all_ages' && org && org!=='all_ages')
    return result('unconfirmed','Broad role and narrower recorded service',`${c.job_title||c.title}; ${c.org}`);
  if(role)return result(role,'Recorded role',c.job_title||c.title);
  if(email)return result(email,'General mailbox wording',c.email);
  if(org==='all_ages' && /mental health|section 117/i.test(c.job_title||c.title||''))
    return result('unconfirmed','Specialist subteam within an all-age department',`${c.job_title||c.title}; ${c.org}`);
  if(org)return result(org,'Recorded service/team name',c.org);
  if(group && /^(?:HCP - Case management - |HCP - Priority children|HCP - Children's commissioning|HCP - MH discharge home - (adult|CYP))/.test(c.group_name||''))
    return result(group,'Existing specific audience group',c.group_name);
  return result('unconfirmed','Review result','No explicit age remit in the mailbox, recorded role or specific service/team label. Generic CHC, brokerage, LD and mental health labels do not establish an age range.');
}

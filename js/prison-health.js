// Prison Health coverage and role filters. Contact IDs and send history are shared.
const PRISON_ROLES=['Head of Healthcare','Deputy Head of Healthcare','Pharmacy leadership','Regional / service leadership'];
const prisonHealth={sites:[],members:[],loadedFor:null,error:null};
async function loadPrisonHealthData(force=false){
 if(!force && prisonHealth.loadedFor===state.user?.id)return;
 const user=state.user?.id;
 const results=await Promise.all([sb.from('prison_health_sites').select('*').order('name'),sb.from('prison_health_members').select('*')]);
 if(state.user?.id!==user)return;
 const error=results.find(r=>r.error)?.error;
 if(error){prisonHealth.error=error.message;prisonHealth.sites=[];prisonHealth.members=[];return;}
 prisonHealth.sites=results[0].data||[];prisonHealth.members=results[1].data||[];prisonHealth.loadedFor=user;prisonHealth.error=null;
}
function applyPrisonHealthFilters(query){
 if((state.prisonRoleFilter&&state.prisonRoleFilter!=='all')||(state.prisonSiteFilter&&state.prisonSiteFilter!=='all')){
  const ids=prisonHealth.members.filter(m=>(!state.prisonRoleFilter||state.prisonRoleFilter==='all'||m.role_group===state.prisonRoleFilter)&&(!state.prisonSiteFilter||state.prisonSiteFilter==='all'||m.site_names.includes(state.prisonSiteFilter))).map(m=>m.contact_id);
  return query.in('id',ids.length?ids:['00000000-0000-0000-0000-000000000000']);
 }
 return query;
}
function prisonHealthContactSummary(c){const m=prisonHealth.members.find(m=>m.contact_id===c.id);return m?[m.site_names.join(' / ')||'Regional remit - see notes',m.role_group,m.evidence_status].filter(Boolean).join(' � '):c.job_title||'Role to confirm';}
function prisonSiteMembers(name,role){return prisonHealth.members.filter(m=>m.site_names.includes(name)&&(!role||m.role_group===role));}
function renderPrisonHealthPanel(){
 if(prisonHealth.error)return '<p class="db-intake" role="alert">Prison coverage could not be loaded. '+esc(prisonHealth.error)+'</p>';
 const covered=prisonHealth.sites.filter(s=>prisonSiteMembers(s.name).length).length;
 const cell=(s,role)=>{const a=prisonSiteMembers(s.name,role);return a.length?a.length+' contact'+(a.length===1?'':'s')+' � '+(a.every(m=>m.evidence_status==='Public source checked')?'source checked':'review notes'):'Not yet found';};
 return `<section class="db-intake" aria-label="Prison Health coverage"><p><strong>${prisonHealth.sites.length} establishments tracked � ${covered} with named contacts � ${prisonHealth.members.length} contacts recorded</strong></p><p>England and Wales prisons, young offender institutions and immigration removal centres. Public-source checks confirm published details; roles and email delivery still need confirmation.</p><div class="db-searchbar"><label>Role <select id="prison-role" class="select">${dbOptions([['all','All healthcare roles'],...PRISON_ROLES.map(r=>[r,r])],state.prisonRoleFilter||'all')}</select></label><label>Establishment <select id="prison-site" class="select">${dbOptions([['all','All establishments'],...prisonHealth.sites.map(s=>[s.name,s.name])],state.prisonSiteFilter||'all')}</select></label><button class="btn" id="prison-coverage-toggle" aria-expanded="${!!state.prisonCoverageOpen}">${state.prisonCoverageOpen?'Hide':'Show'} site coverage</button></div>${state.prisonCoverageOpen?`<div class="db-table-wrap" style="max-height:420px;overflow:auto"><table class="table"><thead><tr><th>Establishment</th><th>Provider / source</th><th>Head</th><th>Deputy</th><th>Pharmacy</th></tr></thead><tbody>${prisonHealth.sites.map(s=>`<tr><td><strong>${esc(s.name)}</strong><br>${esc(s.site_type)} � ${esc(s.country)}${s.operational_note?'<br>'+esc(s.operational_note):''}</td><td>${esc(s.provider||'Provider to confirm')}<br><a href="${esc(dbSafeUrl(s.provider_source||s.inventory_source))}" target="_blank" rel="noopener">Source ?</a></td>${PRISON_ROLES.slice(0,3).map(r=>'<td>'+esc(cell(s,r))+'</td>').join('')}</tr>`).join('')}</tbody></table></div>`:''}</section>`;
}
function bindPrisonHealth(){
 for(const [id,key] of [['prison-role','prisonRoleFilter'],['prison-site','prisonSiteFilter']]){const el=document.getElementById(id);if(el)el.onchange=async()=>{state[key]=el.value;state.page=1;state.selected=new Set();await loadContactsPage();render();};}
 const toggle=document.getElementById('prison-coverage-toggle');if(toggle)toggle.onclick=()=>{state.prisonCoverageOpen=!state.prisonCoverageOpen;render();};
}

const test=require('node:test');const assert=require('node:assert/strict');const fs=require('node:fs');const vm=require('node:vm');const path=require('node:path');
const root=path.resolve(__dirname,'..');
test('Prison Health is distinct from GP and respects assigned source access',async()=>{
 const {matchesContactSource,hasContactSourceAccess}=await import('../supabase/functions/mailshot-worker/safety.mjs');
 const c={notes:'Source: Prison Health | Source: NHS Jobs AHP',department:'pharmacy'};
 assert.equal(matchesContactSource(c,'prison_health'),true);assert.equal(matchesContactSource(c,'gp_surgery'),false);assert.equal(matchesContactSource(c,'ahp'),true);
 assert.equal(matchesContactSource({notes:'Source: NHS Jobs AHP'},'prison_health'),false);
 assert.equal(hasContactSourceAccess({role:'user',allowed_sources:['ahp']},'prison_health'),false);
 assert.equal(hasContactSourceAccess({role:'user',allowed_sources:['prison_health']},'prison_health'),true);
 assert.equal(hasContactSourceAccess({role:'admin'},'prison_health'),true);
});
test('Prison role and establishment filters intersect and empty results fail closed',()=>{
 const context=vm.createContext({state:{prisonRoleFilter:'Pharmacy leadership',prisonSiteFilter:'Bristol'},console});
 vm.runInContext(fs.readFileSync(path.join(root,'js/prison-health.js'),'utf8'),context);
 vm.runInContext("prisonHealth.members=[{contact_id:'pharm',role_group:'Pharmacy leadership',site_names:['Bristol','Leyhill']},{contact_id:'head',role_group:'Head of Healthcare',site_names:['Bristol']}];",context);
 context.query={in:(key,ids)=>({key,ids})};
 let result=vm.runInContext('applyPrisonHealthFilters(query)',context);assert.equal(result.key,'id');assert.deepEqual([...result.ids],['pharm']);
 context.state.prisonSiteFilter='No match';result=vm.runInContext('applyPrisonHealthFilters(query)',context);assert.deepEqual([...result.ids],['00000000-0000-0000-0000-000000000000']);
 context.state.prisonRoleFilter='all';context.state.prisonSiteFilter='all';assert.equal(vm.runInContext('applyPrisonHealthFilters(query)',context),context.query);
});
test('All filter entry points include Prison Health and source resets clear role/site',()=>{
 const app=fs.readFileSync(path.join(root,'js/app.js'),'utf8');const db=fs.readFileSync(path.join(root,'js/database-workspace.js'),'utf8');
 assert.match(app,/applyPrisonHealthFilters\(query.ilike/);assert.match(app,/prison_health: 'Source: Prison Health'/);assert.match(app,/await loadPrisonHealthData\(\)/);
 assert.match(app,/prisonRoleFilter:'all',prisonSiteFilter:'all',sourceFilter:source/);assert.match(db,/prisonRoleFilter:'all',prisonSiteFilter:'all',outreachCampaign/);
 assert.match(fs.readFileSync(path.join(root,'index.html'),'utf8'),/prison-health.js/);
});

import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, rm, readdir } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { updateData } from '../scripts/lib/pipeline.mjs';
import { readJson, writeJson, readWeeks } from '../scripts/lib/storage.mjs';
async function fixture(t){const root=await mkdtemp(path.join(os.tmpdir(),'skills-weekly-test-'));t.after(()=>rm(root,{recursive:true,force:true}));await writeJson(path.join(root,'config/repositories.json'),{include:['test/alpha','test/beta'],exclude:[],discovery:{enabled:false,threshold:65,maxNewPerRun:2,maxTracked:100,queries:[]}});return root;}
function fakeGet({stars=100,fail='',activityFail=false}={}){return async p=>{
 const name=p.split('/').slice(2,4).join('/');if(name===fail)throw new Error('simulated repository failure');
 if(p.endsWith('/readme'))return{content:Buffer.from('Install SKILL.md for Claude Code Agent Skills').toString('base64')};
 if(p.includes('/git/trees/'))return{tree:[{type:'blob',path:'skills/test/SKILL.md'}]};
 if(p.includes('/commits?')){if(activityFail)throw new Error('simulated activity failure');return[{commit:{committer:{date:'2026-02-04T12:00:00Z'}}}];}
 return{full_name:name,owner:{login:'test'},name:name.split('/')[1],description:'Agent Skills',topics:['agent-skills'],language:'JavaScript',stargazers_count:stars,forks_count:10,default_branch:'main',pushed_at:'2026-02-04T12:00:00Z'};
};}
const run=(root,at,get)=>updateData({root,now:new Date(at),clock:()=>new Date(at),get,discover:false,log:()=>{}});
test('midweek bootstrap makes a catalog but never invents historical growth',async t=>{const root=await fixture(t);await run(root,'2026-02-04T12:00:00Z',fakeGet());assert.equal((await readWeeks(root)).length,0);assert.equal((await readJson(path.join(root,'data/catalog.json'))).repositories.length,2);await assert.rejects(readdir(path.join(root,'data/boundaries')),{code:'ENOENT'});});
test('two complete Monday boundaries produce a real ranking; retries are idempotent',async t=>{
 const root=await fixture(t);await run(root,'2026-02-02T00:17:00Z',fakeGet());assert.equal((await readWeeks(root)).length,0);
 await run(root,'2026-02-09T00:17:00Z',fakeGet({stars:160}));const first=await readWeeks(root);assert.equal(first.length,1);assert.equal(first[0].rows[0].stars_delta,60);assert.equal(first[0].start,'2026-02-02');
 const all=await readJson(path.join(root,'data/all-time.json'));await run(root,'2026-02-09T01:00:00Z',fakeGet({stars:200}));assert.deepEqual(await readWeeks(root),first);assert.deepEqual(await readJson(path.join(root,'data/all-time.json')),all);
});
test('failed repository is skipped, no fabricated zero, and can recover on boundary rerun',async t=>{
 const root=await fixture(t);await run(root,'2026-02-02T00:17:00Z',fakeGet());const report=await run(root,'2026-02-09T00:17:00Z',fakeGet({stars:170,fail:'test/beta'}));assert.equal(report.warnings.length,1);assert.equal((await readWeeks(root))[0].rows.length,1);
 await run(root,'2026-02-09T01:17:00Z',fakeGet({stars:175}));const rows=(await readWeeks(root))[0].rows;assert.equal(rows.length,2);assert.equal(rows.find(r=>r.full_name==='test/alpha').stars_delta,70);assert.equal(rows.find(r=>r.full_name==='test/beta').stars_delta,75);
});
test('missing full week, late run and activity failures cannot produce fake rankings',async t=>{
 const root=await fixture(t);await run(root,'2026-02-02T00:17:00Z',fakeGet());await run(root,'2026-02-09T07:00:00Z',fakeGet({stars:160}));assert.equal((await readWeeks(root)).length,0);
 await run(root,'2026-02-16T00:17:00Z',fakeGet({stars:200}));assert.equal((await readWeeks(root)).length,0);
 await run(root,'2026-02-23T00:17:00Z',fakeGet({stars:240,activityFail:true}));assert.equal((await readWeeks(root)).length,0);
});
test('all API failures preserve existing files and signal job failure',async t=>{
 const root=await fixture(t);await run(root,'2026-02-02T00:17:00Z',fakeGet());const catalog=await readJson(path.join(root,'data/catalog.json'));await assert.rejects(run(root,'2026-02-09T00:17:00Z',async()=>{throw new Error('outage');}),/No repositories/);assert.deepEqual(await readJson(path.join(root,'data/catalog.json')),catalog);
});
test('manual exclude wins over include and persisted pool',async t=>{
 const root=await fixture(t);await run(root,'2026-02-02T00:17:00Z',fakeGet());const config=await readJson(path.join(root,'config/repositories.json'));config.exclude=['TEST/BETA'];await writeJson(path.join(root,'config/repositories.json'),config);await run(root,'2026-02-09T00:17:00Z',fakeGet({stars:160}));assert.equal((await readJson(path.join(root,'data/catalog.json'))).repositories.length,1);assert.equal((await readWeeks(root))[0].rows.length,1);
});

test('historical and collected weeks share cumulative scores and consecutive rank changes',async t=>{
 const root=await fixture(t);
 await writeJson(path.join(root,'data/weeks/2026-01-26.json'),{start:'2026-01-26',end:'2026-02-02',source_kind:'backfill',rows:[{full_name:'test/alpha',rank:1,heat_score:99}]});
 await run(root,'2026-02-02T00:17:00Z',fakeGet());
 assert.equal((await readJson(path.join(root,'data/all-time.json'))).repositories[0].weeks_ranked,1);
 await run(root,'2026-02-09T00:17:00Z',fakeGet({stars:160}));
 const all=(await readJson(path.join(root,'data/all-time.json'))).repositories;
 assert.equal(all.find(r=>r.full_name==='test/alpha').weekly_scores.length,2);
 assert.equal(all.find(r=>r.full_name==='test/alpha').current_streak,2);
 const rows=(await readWeeks(root)).find(w=>w.start==='2026-02-02').rows;
 assert.equal(rows.find(r=>r.full_name==='test/alpha').rank_change,0);
 assert.equal(rows.find(r=>r.full_name==='test/beta').rank_change,null);
});

test('in-progress week refreshes daily, stays provisional on Sunday and settles once Monday succeeds',async t=>{
 const root=await fixture(t);
 await run(root,'2026-02-02T00:17:00Z',fakeGet());
 await run(root,'2026-02-06T00:17:00Z',fakeGet({stars:140}));
 let current=await readJson(path.join(root,'data/current-week.json'));
 assert.equal(current.status,'in_progress');assert.equal(current.start,'2026-02-02');assert.equal(current.rows[0].stars_delta,40);
 assert.equal((await readWeeks(root)).length,0);assert.equal((await readJson(path.join(root,'data/all-time.json'))).repositories.length,0);
 await run(root,'2026-02-08T00:17:00Z',fakeGet({stars:150}));
 current=await readJson(path.join(root,'data/current-week.json'));assert.equal(current.rows[0].stars_delta,50);assert.equal(current.status,'in_progress');
 await run(root,'2026-02-09T00:17:00Z',fakeGet({stars:160}));
 assert.equal((await readWeeks(root))[0].rows[0].stars_delta,60);
 current=await readJson(path.join(root,'data/current-week.json'));assert.equal(current.start,'2026-02-09');assert.equal(current.rows[0].stars_delta,0);
 const all=await readJson(path.join(root,'data/all-time.json'));
 await run(root,'2026-02-10T00:17:00Z',fakeGet({stars:180}));
 assert.deepEqual(await readJson(path.join(root,'data/all-time.json')),all);
 assert.equal((await readJson(path.join(root,'data/current-week.json'))).rows[0].stars_delta,20);
});

test('metadata 404 retains last observation, reports unavailable separately, and recovers next day',async t=>{
 const root=await fixture(t);await run(root,'2026-02-02T00:17:00Z',fakeGet());
 const before=(await readJson(path.join(root,'data/catalog.json'))).repositories.find(r=>r.full_name==='test/alpha');
 const get=async p=>{if(p==='/repos/test/alpha'){const e=new Error('not found');e.status=404;throw e;}return fakeGet({stars:150})(p);};
 const report=await run(root,'2026-02-04T00:17:00Z',get);
 assert.deepEqual(report.warnings,[]);assert.deepEqual(report.unavailable_repositories,['test/alpha']);
 let record=(await readJson(path.join(root,'data/catalog.json'))).repositories.find(r=>r.full_name==='test/alpha');
 assert.equal(record.availability,'unavailable');assert.equal(record.stars,before.stars);assert.equal(record.last_updated,before.last_updated);
 assert.ok(!(await readJson(path.join(root,'data/current-week.json'))).rows.some(r=>r.full_name==='test/alpha'));
 await run(root,'2026-02-05T00:17:00Z',fakeGet({stars:180}));
 record=(await readJson(path.join(root,'data/catalog.json'))).repositories.find(r=>r.full_name==='test/alpha');assert.equal(record.availability,undefined);assert.equal(record.stars,180);
});

test('transient source read errors retain last successful fields and clear after recovery',async t=>{
 const root=await fixture(t);
 await run(root,'2026-02-02T00:17:00Z',fakeGet());
 const catalog=()=>readJson(path.join(root,'data/catalog.json'));
 const original=(await catalog()).repositories.find(r=>r.full_name==='test/beta');
 const first=await run(root,'2026-02-03T00:17:00Z',fakeGet({stars:170,fail:'test/beta'}));
 assert.deepEqual(first.unavailable_repositories,['test/beta']);
 assert.equal(first.warnings.length,1);
 const failed=(await catalog()).repositories.find(r=>r.full_name==='test/beta');
 assert.equal(failed.availability_reason,'source_read_error');
 assert.equal(failed.last_updated,original.last_updated);
 assert.equal(failed.stars,original.stars);
 await run(root,'2026-02-04T00:17:00Z',fakeGet({stars:180,fail:'test/beta'}));
 const stillFailed=(await catalog()).repositories.find(r=>r.full_name==='test/beta');
 assert.equal(stillFailed.unavailable_since,failed.unavailable_since);
 assert.notEqual(stillFailed.availability_checked_at,failed.availability_checked_at);
 await run(root,'2026-02-05T00:17:00Z',fakeGet({stars:190}));
 const recovered=(await catalog()).repositories.find(r=>r.full_name==='test/beta');
 assert.equal(recovered.availability,undefined);
 assert.equal(recovered.stars,190);
});

test('a dated deprecation preserves settled weeks but excludes future rankings',async t=>{
 const root=await fixture(t);
 await run(root,'2026-02-02T00:17:00Z',fakeGet());
 await run(root,'2026-02-09T00:17:00Z',fakeGet({stars:150}));
 const prior=(await readWeeks(root))[0];
 assert.ok(prior.rows.some(r=>r.full_name==='test/beta'));
 await writeJson(path.join(root,'config/editorial.json'),{'test/beta':{status:'deprecated',ranking_excluded_from:'2026-02-09'}});
 await run(root,'2026-02-10T00:17:00Z',fakeGet({stars:175}));
 const current=await readJson(path.join(root,'data/current-week.json'));
 assert.deepEqual(current.rows.map(r=>r.full_name),['test/alpha']);
 await run(root,'2026-02-16T00:17:00Z',fakeGet({stars:200}));
 const weeks=await readWeeks(root);
 assert.deepEqual(weeks.find(w=>w.start===prior.start),prior);
 assert.deepEqual(weeks.find(w=>w.start==='2026-02-09').rows.map(r=>r.full_name),['test/alpha']);
 assert.ok((await readJson(path.join(root,'data/catalog.json'))).repositories.some(r=>r.full_name==='test/beta'));
 const stats=(await readJson(path.join(root,'data/all-time.json'))).repositories.find(r=>r.full_name==='test/beta');
 assert.deepEqual(stats.weekly_scores.map(r=>r.week),[prior.start]);
});

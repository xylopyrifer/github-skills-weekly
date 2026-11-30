import {rankNewcomers} from './lib/newcomers.mjs';
import {currentWeekRanking} from './lib/current-week.mjs';
import assert from 'node:assert/strict';
import {readdir,readFile} from 'node:fs/promises';
import path from 'node:path';
import {fileURLToPath} from 'node:url';
import {readJson,readWeeks} from './lib/storage.mjs';
import {weeklyRanking,aggregateAllTime} from './lib/scoring.mjs';
export function validateRecords(catalog,weeks,all,report,{fresh=false,now=new Date()}={}){
 const unique=rows=>{const names=rows.map(r=>r.full_name.toLowerCase());assert.equal(new Set(names).size,names.length,'Duplicate repository records');};
 assert.ok(Array.isArray(catalog.repositories)&&catalog.repositories.length,'Empty catalog');unique(catalog.repositories);assert.ok(Number.isFinite(Date.parse(catalog.updated_at)),'Invalid collection timestamp');
 assert.equal(report.tracked_repositories,catalog.repositories.length,'Report/catalog count mismatch');assert.equal(report.updated_at,catalog.updated_at,'Report/catalog timestamp mismatch');assert.ok(report.successful_repositories>0&&report.successful_repositories<=catalog.repositories.length,'Invalid successful count');assert.ok(Array.isArray(report.warnings),'Invalid warnings');
 const unavailable=catalog.repositories.filter(r=>r.availability==='unavailable');
 assert.deepEqual((report.unavailable_repositories||[]).slice().sort(),unavailable.map(r=>r.full_name).sort(),'Unavailable source report mismatch');
 for(const r of unavailable){assert.ok(['github_404','source_read_error'].includes(r.availability_reason),'Invalid unavailable reason');assert.equal(r.availability_checked_at,report.updated_at);assert.ok(Number.isFinite(Date.parse(r.unavailable_since)));assert.ok(Date.parse(r.last_updated)<=Date.parse(r.availability_checked_at));}
 if(fresh){const age=+now-Date.parse(catalog.updated_at);assert.ok(age>=-300000&&age<18*3600000,'Collection is not fresh');}
 for(const r of catalog.repositories){assert.match(r.full_name,/^[A-Za-z0-9_.-]+\/[A-Za-z0-9_.-]+$/);for(const k of ['stars','forks'])assert.ok(Number.isSafeInteger(r[k])&&r[k]>=0,'Invalid '+k+' for '+r.full_name);assert.ok(Number.isFinite(Date.parse(r.last_updated)),'Missing observation time');assert.equal(new Set((r.system_tags||[]).map(t=>t.id)).size,(r.system_tags||[]).length,'Duplicate system tag');}
 for(const w of weeks){unique(w.rows);assert.equal(Date.parse(w.end)-Date.parse(w.start),7*86400000,'Invalid week length');assert.equal(new Date(w.start).getUTCDay(),1,'Week must begin Monday');const previous=weeks.find(p=>p.end===w.start);const calculated=weeklyRanking(w.rows,previous?.rows||[]);assert.deepEqual(w.anchors,calculated.anchors,'Scoring anchors mismatch');for(let i=0;i<w.rows.length;i++){const row=w.rows[i],expected=calculated.rows[i];assert.equal(row.full_name,expected.full_name,'Incorrect ranking order');for(const k of ['rank','rank_change','heat_score','components'])assert.deepEqual(row[k],expected[k],'Incorrect '+k+' in '+w.start);if(w.source_kind!=='backfill'){const hours=(Date.parse(row.observed_to)-Date.parse(row.observed_from))/3600000;assert.ok(hours>=162&&hours<=174,'Invalid snapshot comparison window');}else{assert.equal(row.source_kind,'backfill');assert.ok(row.totals_as_of,'Backfill missing provenance');}}}
 assert.deepEqual(all.repositories,aggregateAllTime(weeks),'Cumulative totals mismatch');return {repositories:catalog.repositories.length,weeks:weeks.length,warnings:report.warnings.length};
}
export async function validateData(root,{fresh=false}={}){
 async function files(dir){const result=[];for(const item of await readdir(dir,{withFileTypes:true})){const f=path.join(dir,item.name);if(item.isDirectory())result.push(...await files(f));else result.push(f);}return result;}
 for(const file of await files(path.join(root,'data'))){assert.ok(!file.endsWith('.tmp'),'Unfinished data write: '+file);if(file.endsWith('.json'))JSON.parse(await readFile(file,'utf8'));}
 const summary=validateRecords(await readJson(path.join(root,'data/catalog.json')),await readWeeks(root),await readJson(path.join(root,'data/all-time.json')),await readJson(path.join(root,'data/update-report.json')),{fresh});const current=await readJson(path.join(root,'data/current-week.json'),null);
 assert.ok(current,'Missing current-week data');
 if(current){
  assert.equal(current.status,'in_progress');
  const boundary=await readJson(path.join(root,'data/boundaries',current.start+'.json'),{repositories:{}});
  const weeks=await readWeeks(root),previous=weeks.find(w=>w.end===current.start);
  const observations=Object.fromEntries(current.rows.map(r=>[r.full_name.toLowerCase(),r]));
  assert.equal(Object.keys(observations).length,current.rows.length,'Duplicate current-week rows');
  const computed=currentWeekRanking(boundary,observations,previous,new Date(current.generated_at));
  for(const key of ['start','end','anchors','rows'])assert.deepEqual(current[key],computed[key],'Current-week '+key+' mismatch');
  const catalog=await readJson(path.join(root,'data/catalog.json'));
  assert.equal(current.generated_at,catalog.updated_at,'Current week did not refresh with catalog');
  for(const row of current.rows){
   const repo=catalog.repositories.find(r=>r.full_name.toLowerCase()===row.full_name.toLowerCase());
   assert.ok(repo,'Unknown current-week repository');
   assert.equal(row.stars,repo.stars);assert.equal(row.forks,repo.forks);assert.equal(row.observed_to,repo.last_updated);
   assert.ok(Date.parse(row.observed_to)>=Date.parse(current.start)&&Date.parse(row.observed_to)<Date.parse(current.end),'Invalid current-week observation');
  }
  summary.current_week_rows=current.rows.length;
 }
 const config=await readJson(path.join(root,'config/repositories.json'));
 if(config.newcomers?.enabled){
  const newcomers=await readJson(path.join(root,'data/newcomers.json'));
  assert.ok(newcomers.weeks.length<=config.newcomers.retainedWeeks,'Too many newcomer weeks');
  const names=new Set();
  for(const w of newcomers.weeks){
   assert.equal(Date.parse(w.end)-Date.parse(w.start),7*86400000);assert.equal(new Date(w.start).getUTCDay(),1);
   assert.ok(w.repositories.length<=config.newcomers.maxPerWeek);
   assert.deepEqual(w.repositories,rankNewcomers(w.repositories),'Incorrect newcomer ranking');
   for(const r of w.repositories){
    const key=r.full_name.toLowerCase();assert.ok(!names.has(key),'Repeated newcomer');names.add(key);
    assert.equal(newcomers.seen[key],r.discovered_at);assert.ok(r.discovered_at>=w.start&&r.discovered_at<w.end,'Newcomer in wrong week');
    assert.ok(Number.isSafeInteger(r.stars)&&r.stars>=0&&Number.isSafeInteger(r.forks)&&r.forks>=0);
    assert.ok(r.relevance.structural&&r.relevance.score>=config.discovery.threshold);assert.ok(Number.isFinite(Date.parse(r.last_updated)));
   }
  }
  if(fresh){
   const catalog=await readJson(path.join(root,'data/catalog.json'));
   assert.ok(newcomers.report.updated_at.slice(0,10)>=catalog.updated_at.slice(0,10),'Newcomer collection is stale');
   assert.equal(newcomers.report.warnings.length,0,'Newcomer collection needs recovery');
  }
  summary.newcomers=newcomers.weeks[0]?.repositories.length||0;
 }
 console.log('Stored data verified: '+JSON.stringify(summary));return summary;
}
if(process.argv[1]&&path.resolve(process.argv[1])===fileURLToPath(import.meta.url))await validateData(fileURLToPath(new URL('../',import.meta.url)),{fresh:process.argv.includes('--fresh')});

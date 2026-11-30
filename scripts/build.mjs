import { readRankingPolicy } from './lib/source-status.mjs';
import { weeklyRanking } from './lib/scoring.mjs';
import { applyTagOverrides, validateTagOverrides } from './lib/tags.mjs';
import { publicCommunityTags, customDefinitions } from './lib/custom-tags.mjs';
import { mkdir, copyFile, writeFile, readFile, readdir } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';
import path from 'node:path';
import { readJson, readWeeks } from './lib/storage.mjs';
import { demoData } from './lib/demo.mjs';
export const root=fileURLToPath(new URL('../',import.meta.url));
export async function build(){
  const out=path.join(root,'dist');
  await mkdir(path.join(out,'assets'),{recursive:true});
  const catalog=await readJson(path.join(root,'data/catalog.json'));
  const newcomers=await readJson(path.join(root,'data/newcomers.json'),{weeks:[],report:{warnings:[]}});
  const taxonomy=(await readJson(path.join(root,'config/tags.json'))).tags;
  const overrides=await readJson(path.join(root,'config/tag-overrides.json'),{});
  validateTagOverrides(overrides,taxonomy);
  const community=await readJson(path.join(root,'data/community-tags.json'),{submissions:[]});
  const reviews=await readJson(path.join(root,'data/tag-reviews.json'),{decisions:[]});
  const {editorial,eligible}=await readRankingPolicy(root);
  const config=await readJson(path.join(root,'config/repositories.json'));
  const excluded=new Set(config.exclude.map(n=>n.toLowerCase()));
  const settled=await readWeeks(root);
  let current=await readJson(path.join(root,'data/current-week.json'),null);
  if(current?.rows.some(r=>!eligible(r.full_name,current.start))){
    const ranked=weeklyRanking(current.rows.filter(r=>eligible(r.full_name,current.start)),settled.find(w=>w.end===current.start)?.rows||[]);
    current={...current,...ranked};
  }
  const history=[...settled,...(current?.rows.length?[current]:[])].sort((a,b)=>b.start.localeCompare(a.start));
  const cutoff=history.length?+new Date(history[0].start+'T00:00:00Z')-28*86400000:0;
  const weeks=history.filter(w=>+new Date(w.start+'T00:00:00Z')>=cutoff).map(w=>({...w,rows:w.rows.filter(r=>!excluded.has(r.full_name.toLowerCase()))}));
  const boundaryFiles=(await readdir(path.join(root,'data/boundaries')).catch(e=>{if(e.code==='ENOENT')return [];throw e;})).filter(f=>/^\d{4}-\d{2}-\d{2}\.json$/.test(f)).sort();
  const all=await readJson(path.join(root,'data/all-time.json'));
  const report=await readJson(path.join(root,'data/update-report.json'),{warnings:[]});
  const repositories=catalog.repositories.filter(r=>!excluded.has(r.full_name.toLowerCase())).map(r=>({...r,editorial:editorial[r.full_name]||editorial[r.full_name.toLowerCase()]||null}));
  for(const week of newcomers.weeks)for(const r of week.repositories){if(!excluded.has(r.full_name.toLowerCase())&&!repositories.some(x=>x.full_name.toLowerCase()===r.full_name.toLowerCase()))repositories.push({...r,editorial:editorial[r.full_name]||null});}
  // Historical entries remain navigable even if a repository later disappears.
  for(const row of [...weeks.flatMap(w=>w.rows),...all.repositories]){
    if(excluded.has(row.full_name.toLowerCase())||repositories.some(r=>r.full_name.toLowerCase()===row.full_name.toLowerCase()))continue;
    repositories.push({full_name:row.full_name,name:row.full_name.split('/')[1],description:'',stars:row.stars??null,forks:row.forks??null,language:null,last_updated:row.observed_at||null,editorial:editorial[row.full_name]||null});
  }
  for(const r of repositories){r.tags=publicCommunityTags(applyTagOverrides(r.system_tags,r.full_name,overrides),community.submissions,r.full_name,taxonomy,reviews);delete r.system_tags;}
  repositories.sort((a,b)=>a.full_name.localeCompare(b.full_name));
  const rankingWeek=current?.start||new Date(catalog.updated_at||0).toISOString().slice(0,10);
  const activeAllTime=all.repositories.filter(r=>!excluded.has(r.full_name.toLowerCase())&&eligible(r.full_name,rankingWeek));
  const historicalAllTime=all.repositories.filter(r=>!excluded.has(r.full_name.toLowerCase())&&!eligible(r.full_name,rankingWeek));
  const publicData={schema_version:1,demo:false,first_snapshot_date:boundaryFiles[0]?.slice(0,10)||null,tag_taxonomy:[...taxonomy,...customDefinitions(community.submissions,reviews).filter(t=>repositories.some(r=>r.tags.some(x=>x.id===t.id)))].map(({pattern,...t})=>t),updated_at:[catalog.updated_at,...history.map(w=>w.generated_at)].filter(Boolean).sort().at(-1)||null,total_weeks:settled.length,newcomer_weeks:newcomers.weeks.map(w=>({start:w.start,end:w.end,updated_at:w.updated_at,rows:w.repositories.filter(r=>!excluded.has(r.full_name.toLowerCase())&&eligible(r.full_name,w.start)).slice(0,10).map((r,i)=>({full_name:r.full_name,rank:i+1,stars:r.stars,forks:r.forks,discovered_at:r.discovered_at,last_updated:r.last_updated,availability:r.availability,availability_reason:r.availability_reason}))})),repositories,weeks,all_time_kind:'combined',all_time:activeAllTime.map(({weekly_scores,...r},i)=>({...r,current_rank:i+1})),historical_all_time:historicalAllTime.map(({weekly_scores,current_rank,...r})=>r),unavailable_count:(report.unavailable_repositories||[]).length,warning_count:report.warnings.length+(newcomers.report?.warnings.length||0)};
  await writeFile(path.join(out,'assets/data.json'),JSON.stringify(publicData));
  await writeFile(path.join(out,'assets/demo.json'),JSON.stringify(demoData()));
  for(const file of ['app.js','calendar.js','i18n.js','style.css','favicon.svg'])await copyFile(path.join(root,'src',file),path.join(out,'assets',file));
  await copyFile(path.join(root,'index.html'),path.join(out,'index.html'));
  await copyFile(path.join(root,'LICENSE'),path.join(out,'LICENSE'));
  await writeFile(path.join(out,'.nojekyll'),'');
  const html=await readFile(path.join(out,'index.html'),'utf8');
  if(!html.includes('type="module"')||!html.includes('viewport'))throw new Error('Invalid HTML entry');
  const size=Buffer.byteLength(JSON.stringify(publicData));
  console.log(`Built dist/: ${repositories.length} repositories, ${weeks.length} recent weeks, ${size} bytes of public data.`);
  return publicData;
}
if(process.argv[1]&&path.resolve(process.argv[1])===fileURLToPath(import.meta.url))await build();

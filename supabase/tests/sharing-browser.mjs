// Real local Supabase + two isolated browser sessions. Never runs against a hosted backend.
import assert from 'node:assert/strict'
import fs from 'node:fs'
import { spawn } from 'node:child_process'
import { pathToFileURL } from 'node:url'
const api = process.env.API_URL
assert.match(api ?? '', /^http:\/\/(127\.0\.0\.1|localhost):\d+$/)
const { chromium } = await import(pathToFileURL(process.env.BROWSER_PACKAGE + '/index.mjs'))
const users = [process.env.BROWSER_A_SESSION,process.env.BROWSER_B_SESSION].map(JSON.parse)
const out = process.env.RUNNER_TEMP + '/sharing-browser-proof'
fs.mkdirSync(out,{recursive:true})
const errors=[]
const networkErrors=[]
const pages=[]
async function request(session,path,method='GET',data) {
 const r=await fetch(api+'/rest/v1/'+path,{method,headers:{apikey:process.env.ANON_KEY,Authorization:'Bearer '+session.access_token,'Content-Type':'application/json',Prefer:'return=representation'},body:data?JSON.stringify(data):undefined})
 assert.ok(r.ok,'Local REST request failed: '+r.status+' '+path)
 return r.status===204?null:r.json()
}
const legal=fs.readFileSync('supabase/functions/_shared/legal.ts','utf8')
for(const session of users) {
 const docs=[{document:'terms',version:legal.match(/TERMS_VERSION = '([^']+)'/)[1]},{document:'privacy',version:legal.match(/PRIVACY_VERSION = '([^']+)'/)[1]},...Array.from(legal.matchAll(/\{ id: '([^']+)', doc: '([^']+)'/g),m=>({document:m[2]+'_notice',version:m[1]}))]
 await request(session,'consents','POST',docs.map(d=>({...d,accepted_at:new Date().toISOString()})))
 await request(session,'app_settings?user_id=eq.'+session.user.id,'PATCH',{onboarded_at:new Date().toISOString()})
}
const server=spawn(process.execPath,['node_modules/vite/bin/vite.js','preview','--host','127.0.0.1','--port','5290','--strictPort'],{cwd:'app',stdio:'ignore'})
const browser=await chromium.launch({headless:true,...(process.env.BROWSER_EXECUTABLE?{executablePath:process.env.BROWSER_EXECUTABLE}:{})})
try {
 for(let n=0;n<100;n++) { try {if((await fetch('http://127.0.0.1:5290')).ok)break}catch{} await new Promise(r=>setTimeout(r,100)) }
 for(const session of users) {
  const ctx=await browser.newContext({viewport:{width:1280,height:850},timezoneId:'Africa/Cairo',serviceWorkers:'block'})
  await ctx.addInitScript(({session,key})=>{
   localStorage.setItem(key,JSON.stringify(session));localStorage.setItem('kf_theme','day');localStorage.setItem('kf-download-bar-dismissed','1')
   localStorage.setItem('kf-whats-new:'+session.user.id,JSON.stringify({seen:'99.0.0',notified:'99.0.0',checkedAt:Date.now()}))
  },{session,key:'sb-'+new URL(api).hostname.split('.')[0]+'-auth-token'})
  const page=await ctx.newPage();page.on('pageerror',e=>errors.push(e.message));pages.push(page)
  page.on('response',async response=>{
   if(response.url().startsWith(api) && response.status()>=400) {
    try {networkErrors.push({status:response.status(),path:new URL(response.url()).pathname,body:(await response.text()).slice(0,1000)})}catch{}
   }
  })
 }
 const [a,b]=pages
 const projects=await request(users[1],'projects?select=id,name')
 const project=projects.find(p=>p.name==='AB Groceries');assert.ok(project)
 for(const page of pages) {await page.goto('http://127.0.0.1:5290/projects/'+project.id);await page.getByRole('textbox',{name:'Add an item',exact:true}).waitFor()}
 await b.getByRole('textbox',{name:'Add an item',exact:true}).fill('Browser pears')
 await b.getByRole('textbox',{name:'Add an item',exact:true}).press('Enter')
 let saved=false
 for(let n=0;n<50;n++){saved=(await request(users[0],'tasks?project_id=eq.'+project.id+'&select=title')).some(t=>t.title==='Browser pears');if(saved)break;await new Promise(r=>setTimeout(r,200))}
 assert.ok(saved,'Partner addition did not reach the owner through the real API')
 console.log('PASS partner addition reached the owner database rows')
 await a.getByRole('button',{name:'Browser pears',exact:true}).waitFor()
 console.log('PASS owner UI receives the partner addition live')
 // Reload immediately: the disk snapshot may still predate the live update.
 await a.reload();await a.getByRole('button',{name:'Browser pears',exact:true}).waitFor()
 await a.getByRole('checkbox',{name:'Tick Browser pears',exact:true}).click()
 for(let n=0;n<50;n++){if((await request(users[1],'tasks?project_id=eq.'+project.id+'&title=eq.Browser%20pears&select=status'))[0]?.status==='done')break;await new Promise(r=>setTimeout(r,200))}
 await b.getByRole('checkbox',{name:'Reopen Browser pears',exact:true}).waitFor();await b.reload();await b.getByRole('checkbox',{name:'Reopen Browser pears',exact:true}).waitFor()
 await a.screenshot({path:out+'/owner-ticked.png'});await b.screenshot({path:out+'/partner-synced.png'})
 assert.deepEqual(errors,[])
 fs.writeFileSync(out+'/results.json',JSON.stringify({ok:true,backend:'local Supabase',checks:['two authenticated accounts open the shared list','partner adds an item through real UI and PostgREST','owner receives it and ticks it','partner receives the saved completion','immediate reloads restore the server state before the disk cache catches up','no browser page errors']},null,2))
 console.log('PASS real two-account browser sharing flow')
} catch (error) {
 for(let i=0;i<pages.length;i++) {
  try {await pages[i].screenshot({path:out+'/failure-'+i+'.png'});fs.writeFileSync(out+'/failure-'+i+'.txt',await pages[i].locator('body').innerText())}catch{}
 }
 fs.writeFileSync(out+'/failure.json',JSON.stringify({error:String(error),networkErrors,pageErrors:errors},null,2))
 console.log('Local browser diagnostics:',JSON.stringify({error:String(error),networkErrors,pageErrors:errors}))
 throw error
} finally {await browser.close();server.kill()}

import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { once } from 'node:events';
import { zipSync,unzipSync,strToU8 } from 'fflate';
import { makeServer } from './server.mjs';
import { encrypt,decrypt,Access } from './vault.mjs';

const pass='bir-deneme-kasa-parolasi';
const sample={label:'Test posta',email:'test@example.org',user:'',imapHost:'imap.example.org',imapPort:993,imapTLS:'tls',smtpHost:'smtp.example.org',smtpPort:587,smtpTLS:'starttls',auth:'password',pass:'ornek-posta-parolasi'};
test('kasa yedeği şifreli, yanlış parola reddediliyor',async()=>{
 const input={accounts:[sample]}, bytes=await encrypt(input,pass);
 assert.ok(!bytes.includes(Buffer.from(sample.pass)));
 assert.deepEqual(await decrypt(bytes,pass),input);
 await assert.rejects(decrypt(bytes,'yanlis-deneme-parolasi'));
 const copy=JSON.parse(bytes);
 const body=Buffer.from(copy.body,'base64');
 body[0]^=1;copy.body=body.toString('base64');
 await assert.rejects(decrypt(Buffer.from(JSON.stringify(copy)),pass));
});
test('token süre dolumu ve iptal',()=>{
 const a=new Access(), first=a.issue(['1'],'read',1);
 assert.equal(a.get(first).scope,'read');
 a.revoke(a.get(first).id);assert.equal(a.get(first),undefined);
 const expired=a.issue(['1'],'headers',-1);assert.equal(a.get(expired),undefined);
});
test('HTTP arayüzü ve posta geçidi: kapsam, yedek, kilit, SMTP onayı',async t=>{
 const dir=await fs.mkdtemp(path.join(os.tmpdir(),'freellmail-test-'));
 let sends=0, trashes=0;
 const backend={folders:async()=>[{path:'INBOX',name:'Gelen'}],
   messages:async()=>[{uid:7,subject:'Sentetik ileti'}],
   email:async(_a,_folder,_uid,show)=>({text:'Test ileti gövdesi',attachments:show?[{i:0}]:[]}),
   archive:async()=>zipSync({'7.eml':strToU8('Subject: Demo\r\n\r\ntest')}),
   trash:async(_a,folder,uid,validity)=>{
    assert.equal(folder,'INBOX');assert.equal(uid,'7');assert.equal(validity,'42');
    trashes++;return {ok:true};
   },
   send:async()=>{sends++;return {accepted:1,rejected:0};}
 };
 const {server,admin}=makeServer({dataDir:dir,backend});
 server.listen(0,'127.0.0.1');
 t.after(async()=>{server.close();await once(server,'close');await fs.rm(dir,{recursive:true,force:true});});
 await once(server,'listening');
 const root='http://127.0.0.1:'+server.address().port;
 const req=(p,{body,secret=admin,origin,method}={})=>fetch(root+p,{
  method:method||(body?'POST':'GET'),
  headers:{...(secret?{Authorization:'Bearer '+secret}:{}),...(body?{'Content-Type':'application/json'}:{}),...(origin?{Origin:origin}:{})},
  body:body?JSON.stringify(body):undefined
 });
 const page=await req('/',{secret:''});
 assert.equal(page.status,200); assert.match(await page.text(),/FreeLLMail/);
 assert.match(page.headers.get('content-security-policy'),/frame-ancestors 'none'/);
 assert.equal((await req('/app.js',{secret:''})).status,200);
 assert.equal((await req('/local/status',{secret:''})).status,401);
 assert.equal((await req('/local/status',{origin:'https://example.org'})).status,403);
 assert.equal((await req('/local/unlock',{body:{password:pass}})).status,200);
 const a=await (await req('/local/account',{body:sample})).json();
 assert.ok(a.id);assert.ok(!('pass' in a));
 const other=await (await req('/local/account',{body:{...sample,label:'İkinci'}})).json();
 const backup=Buffer.from(await (await req('/local/backup')).arrayBuffer());
 assert.ok(!backup.includes(Buffer.from(sample.pass)));
 const newToken=async scope=>(await (await req('/local/tokens',{body:{ids:[a.id],scope,minutes:5}})).json()).token;
 const headers=await newToken('headers'), reader=await newToken('read');
 const accounts=await (await req('/api/v1/accounts',{secret:headers})).json();
 assert.deepEqual(accounts.map(x=>x.id),[a.id]);
 const query='?account='+a.id+'&uid=7';
 assert.equal((await req('/api/v1/folders'+query,{secret:headers})).status,200);
 assert.equal((await req('/api/v1/messages'+query+'&q=private',{secret:headers})).status,403);
 assert.equal((await req('/api/v1/message'+query,{secret:headers})).status,403);
 assert.equal((await req('/api/v1/message?account='+other.id+'&uid=7',{secret:reader})).status,404);
 const msg=await (await req('/api/v1/message'+query,{secret:reader})).json();
 assert.equal(msg.text,'Test ileti gövdesi');assert.deepEqual(msg.attachments,[]);
 const zip=unzipSync(new Uint8Array(await (await req('/local/archive'+query)).arrayBuffer()));
 assert.ok(zip['7.eml']);
 assert.equal((await req('/api/v1/send'+query,{body:{confirm:true},secret:reader})).status,405);
 assert.equal((await req('/local/send'+query,{body:{confirm:false}})).status,400);
 assert.equal(sends,0);
 assert.equal((await req('/local/send'+query,{body:{confirm:true}})).status,200);
 assert.equal(sends,1);
 assert.equal((await req('/api/v1/trash'+query,{body:{confirm:true,uidValidity:'42'},secret:reader})).status,405);
 assert.equal((await req('/local/trash'+query,{body:{confirm:false,uidValidity:'42'}})).status,400);
 assert.equal((await req('/local/trash'+query,{body:{confirm:true}})).status,400);
 assert.equal(trashes,0);
 assert.equal((await req('/local/trash'+query,{body:{confirm:true,uidValidity:'42'}})).status,200);
 assert.equal(trashes,1);
 assert.equal((await req('/local/restore',{body:{backup:backup.toString('base64'),password:pass,confirm:true}})).status,200);
 assert.equal((await req('/api/v1/message'+query,{secret:reader})).status,401);
 assert.ok((await fs.readFile(path.join(dir,'kasa.freellmail.onceki'))).length);
 assert.equal((await req('/local/lock',{method:'POST'})).status,200);
 assert.equal((await req('/local/backup')).status,423);
 assert.equal((await req('/local/unlock',{body:{password:pass}})).status,200);
 assert.equal((await (await req('/local/status')).json()).accounts.length,2);
});


test('OAuth PKCE ve tek kullanımlık dönüş, sentetik sağlayıcıyla',async()=>{
 const {OAuthSessions}=await import('./oauth.mjs');
 let observed;
 const o=new OAuthSessions(async(url,options)=>{
  observed={url,body:new URLSearchParams(options.body)};
  return new Response(JSON.stringify({access_token:'test-access',refresh_token:'test-refresh'}));
 });
 const input={provider:'google',clientId:'a-desktop-id',clientSecret:'fixture-only',email:'test@example.org',auth:'oauth'};
 const redirect='http://127.0.0.1:4817/oauth/callback';
 const start=o.start(input,redirect), url=new URL(start.url);
 assert.equal(url.hostname,'accounts.google.com');
 assert.equal(url.searchParams.get('redirect_uri'),redirect);
 assert.equal(url.searchParams.get('code_challenge_method'),'S256');
 assert.equal(await o.complete('wrong','fake'),false);
 assert.equal(await o.complete(start.state,'fake'),true);
 assert.equal(observed.body.get('grant_type'),'authorization_code');
 const {createHash}=await import('node:crypto');
 assert.equal(url.searchParams.get('code_challenge'),createHash('sha256').update(observed.body.get('code_verifier')).digest('base64url'));
 assert.equal(await o.complete(start.state,'again'),false);
 assert.equal(o.credentials(start.state,{...input,email:'other@example.org'}),null);
 assert.equal(o.credentials(start.state,input).refreshToken,'test-refresh');
 o.finish(start.state);assert.equal(o.status(start.state),'expired');
});


test('çöp kutusu için yalnızca sunucu MOVE ve doğrulanmış klasör/UID',async()=>{
 const {trashOnConnection}=await import('./mail.mjs');
 let moves=0;
 const c={capabilities:new Map([['MOVE',true]]),list:async()=>[{path:'[Demo]/Trash',specialUse:'\\Trash',flags:new Set()}],
 mailboxOpen:async p=>{c.mailbox={path:p,uidValidity:42n};},fetchOne:async()=>({uid:7}),
 messageMove:async(id,target,opts)=>{assert.equal(id,7);assert.equal(target,'[Demo]/Trash');assert.deepEqual(opts,{uid:true});moves++;return {destination:target};}};
 await assert.rejects(trashOnConnection(c,'INBOX',7,'41'),/tekrar aç/);
 await assert.rejects(trashOnConnection(c,'[Demo]/Trash',7,'42'),/kalıcı silinmez/);
 const list=c.list;c.list=async()=>[{path:'Trash',flags:new Set()}];
 await assert.rejects(trashOnConnection(c,'INBOX',7,'42'),/doğrulanamadı/);
 c.list=list;c.capabilities.clear();
 await assert.rejects(trashOnConnection(c,'INBOX',7,'42'),/MOVE/);
 c.capabilities.set('MOVE',true); assert.equal(moves,0);
 assert.deepEqual(await trashOnConnection(c,'INBOX',7,'42'),{ok:true});assert.equal(moves,1);
});


test('süresiz token yeniden başlatmada korunur ve iptal kalıcıdır',async t=>{
 const dir=await fs.mkdtemp(path.join(os.tmpdir(),'freellmail-persist-test-'));
 let service;
 const close=async()=>{if(service?.server.listening){const done=once(service.server,'close');service.server.close();await done;}};
 t.after(async()=>{await close();await fs.rm(dir,{recursive:true,force:true});});
 async function start(){
  service=makeServer({dataDir:dir});
  service.server.listen(0,'127.0.0.1');await once(service.server,'listening');
 }
 function req(p,opts={}){
  return fetch('http://127.0.0.1:'+service.server.address().port+p,{method:opts.body?'POST':(opts.method||'GET'),headers:{Authorization:'Bearer '+(opts.secret??service.admin),...(opts.body?{'Content-Type':'application/json'}:{})},body:opts.body?JSON.stringify(opts.body):undefined});
 }
 const unlock=()=>req('/local/unlock',{body:{password:pass}});
 await start();assert.equal((await unlock()).status,200);
 const a=await (await req('/local/account',{body:sample})).json();
 const body={ids:[a.id],scope:'headers',persistent:true};
 assert.equal((await req('/local/tokens',{body})).status,400);
 const perm=await (await req('/local/tokens',{body:{...body,confirm:true}})).json();
 const temp=await (await req('/local/tokens',{body:{ids:[a.id],scope:'read',minutes:10}})).json();
 assert.equal(perm.minutes,null);
 const snapshot=await decrypt(await fs.readFile(path.join(dir,'kasa.freellmail')),pass);
 assert.equal(snapshot.persistent.length,1);assert.ok(!JSON.stringify(snapshot).includes(perm.token));
 const portable=await decrypt(Buffer.from(await (await req('/local/backup')).arrayBuffer()),pass);
 assert.ok(!Object.hasOwn(portable,'persistent'));
 await close();await start();
 const api=secret=>req('/api/v1/accounts',{secret});
 assert.equal((await api(perm.token)).status,401);
 assert.equal((await unlock()).status,200);
 assert.equal((await api(perm.token)).status,200);
 assert.equal((await api(temp.token)).status,401);
 const list=await (await req('/local/tokens')).json();
 assert.equal(list[0].until,null);
 assert.equal((await req('/local/tokens/revoke',{body:{id:list[0].id}})).status,200);
 await close();await start();await unlock();
 assert.equal((await api(perm.token)).status,401);
});


test('yapay zekâ tokenı yalnızca önerir; yerel onay uygular',async t=>{
 const dir=await fs.mkdtemp(path.join(os.tmpdir(),'freellmail-ai-test-'));
 let writes=0;
 const backend={
  previewChanges:async(_a,plan)=>plan.items.map(x=>({...x,subject:'Test reklamı',from:'demo@example.org',target:'Trash',messageId:'<demo@example.org>'})),
  applyChanges:async(_a,plan)=>{writes++;return plan.items.map(x=>({uid:x.uid,ok:true}));}
 };
 const {server,admin}=makeServer({dataDir:dir,backend});
 server.listen(0,'127.0.0.1');await once(server,'listening');
 t.after(async()=>{const done=once(server,'close');server.close();await done;await fs.rm(dir,{recursive:true,force:true});});
 const req=(p,{body,secret=admin}={})=>fetch('http://127.0.0.1:'+server.address().port+p,{method:body?'POST':'GET',headers:{Authorization:'Bearer '+secret,...(body?{'Content-Type':'application/json'}:{})},body:body?JSON.stringify(body):undefined});
 await req('/local/unlock',{body:{password:pass}});
 const a=await (await req('/local/account',{body:sample})).json();
 const body={ids:[a.id],minutes:30,scope:'manage',confirm:true};
 assert.equal((await req('/local/tokens',{body:{...body,persistent:true}})).status,400);
 assert.equal((await req('/local/tokens',{body:{...body,confirm:false}})).status,400);
 assert.equal((await req('/local/tokens',{body:{...body,minutes:61}})).status,400);
 const manage=(await (await req('/local/tokens',{body})).json()).token;
 const read=(await (await req('/local/tokens',{body:{...body,scope:'read'}})).json()).token;
 const change={account:a.id,folder:'INBOX',uidValidity:'42',items:[{uid:7,action:'trash',reason:'Demo reklam'}]};
 assert.equal((await req('/api/v1/changes',{body:change,secret:read})).status,405);
 assert.equal((await req('/api/v1/changes',{body:{...change,items:[{uid:7,action:'purge'}]},secret:manage})).status,400);
 const made=await req('/api/v1/changes',{body:change,secret:manage});
 assert.equal(made.status,202);
 const plan=await made.json();
 assert.equal(plan.status,'awaiting');assert.ok(!('preview' in plan));
 const pending=await (await req('/local/changes')).json();
 assert.equal(pending[0].preview[0].subject,'Test reklamı');
 assert.equal(writes,0);
 assert.equal((await req('/api/v1/changes/'+plan.id,{secret:read})).status,404);
 assert.equal((await req('/local/changes/resolve',{body:{id:plan.id,decision:'approve',confirm:true},secret:manage})).status,401);
 assert.equal((await req('/local/changes/resolve',{body:{id:plan.id,decision:'approve',confirm:false}})).status,400);
 assert.equal(writes,0);
 const approved=await (await req('/local/changes/resolve',{body:{id:plan.id,decision:'approve',confirm:true}})).json();
 assert.equal(approved.status,'applied');assert.equal(writes,1);
 assert.equal((await req('/local/changes/resolve',{body:{id:plan.id,decision:'approve',confirm:true}})).status,404);
 assert.equal((await (await req('/api/v1/changes/'+plan.id,{secret:manage})).json()).status,'applied');
 const second=await (await req('/api/v1/changes',{body:change,secret:manage})).json();
 assert.equal((await req('/local/changes/resolve',{body:{id:second.id,decision:'reject'}})).status,200);
 assert.equal((await (await req('/api/v1/changes/'+second.id,{secret:manage})).json()).status,'rejected');
 assert.equal(writes,1);
});

test('Özel etiketini korur ve güncel IMAP durumunu tekrar doğrular',async()=>{
 const {prepareChanges}=await import('./mail.mjs');
 let moves=0, labels=new Set(['\\Inbox']);
 const c={capabilities:new Map([['MOVE',true],['X-GM-EXT-1',true]]),
  list:async()=>[{path:'INBOX'},{path:'Trash',specialUse:'\\Trash'},{path:'Özel'}],
  mailboxOpen:async p=>{c.mailbox={path:p,uidValidity:42n};},
  fetchAll:async()=>[{uid:7,labels,envelope:{subject:'Test',messageId:'<demo@example.org>'}}],
  fetchOne:async()=>({uid:7,labels}),
  messageMove:async()=>{moves++;return true;}
 };
 const plan={folder:'INBOX',uidValidity:'42',items:[{uid:7,action:'trash',destination:'',reason:''}]};
 const preview=await prepareChanges(c,plan);
 assert.equal(moves,0);
 labels.add('Özel');
 await assert.rejects(prepareChanges(c,plan,preview),/Özel etiketi/);
 labels=new Set(['\\Inbox']);assert.deepEqual(await prepareChanges(c,plan,preview),[{uid:7,ok:true}]);assert.equal(moves,1);
 c.capabilities.delete('X-GM-EXT-1');c.search=async()=>[888];
 await assert.rejects(prepareChanges(c,plan),/Özel klasöründe/);
 assert.equal(moves,1);
});

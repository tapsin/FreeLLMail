import { ImapFlow } from 'imapflow';
import nodemailer from 'nodemailer';
import { simpleParser } from 'mailparser';
import { zipSync, strToU8 } from 'fflate';
import { randomUUID } from 'node:crypto';
const LIMIT=8*1024*1024, ARCHIVE=25*1024*1024;
export const text=(s,max)=>typeof s==='string'?s.trim().slice(0,max):'';
export const providers={
 google:{token:'https://oauth2.googleapis.com/token',scope:'https://mail.google.com/'},
 microsoft:{token:'https://login.microsoftonline.com/common/oauth2/v2.0/token',scope:'https://outlook.office.com/IMAP.AccessAsUser.All https://outlook.office.com/SMTP.Send offline_access'}
};
const host=s=>{const v=text(s,255);if(!/^(?:[a-z0-9](?:[a-z0-9-]*[a-z0-9])?\.)*[a-z0-9](?:[a-z0-9-]*[a-z0-9])?$/i.test(v))throw Error('Sunucu adresi geçersiz.');return v;};
const port=n=>{const v=Number(n);if(!Number.isInteger(v)||v<1||v>65535)throw Error('Port geçersiz.');return v;};
const looksAddress=s=>/^[^\s@<>,;]+@[^\s@<>,;]+\.[^\s@<>,;]+$/u.test(s);
export function account(input,prev={}){
 const label=text(input.label,80), email=text(input.email,254), user=text(input.user,254)||email;
 const pass=typeof input.pass==='string'&&input.pass?input.pass:prev.pass||'';
 const auth=['password','oauth'].includes(input.auth)?input.auth:'password';
 const provider=Object.hasOwn(providers,input.provider)?input.provider:'google';
 const clientId=text(input.clientId,800);
 const savedOAuth=prev.provider===provider&&prev.clientId===clientId&&prev.user===user?prev:{};
 const clientSecret=text(input.clientSecret,800)||savedOAuth.clientSecret||'';
 const refreshToken=text(input.refreshToken,4000)||savedOAuth.refreshToken||'';
 const accessToken=text(input.accessToken,6000)||savedOAuth.accessToken||'';
 if(!looksAddress(email)||!label||/[\r\n]/.test(user))throw Error('Hesap adı ve e-posta adresi gerekli.');
 if(auth==='password'&&!pass)throw Error('Parola veya uygulama parolası gerekli.');
 if(auth==='oauth'&&!accessToken&&!(clientId&&refreshToken))throw Error('OAuth erişim tokenı veya istemci kimliği + yenileme tokenı gerekli.');
 return {id:prev.id||randomUUID(),label,email,user,auth,pass:auth==='password'?pass.slice(0,4096):'',provider,clientId,clientSecret,refreshToken,accessToken,
 imapHost:host(input.imapHost),imapPort:port(input.imapPort),imapTLS:input.imapTLS!=='starttls'?'tls':'starttls',
 smtpHost:host(input.smtpHost),smtpPort:port(input.smtpPort),smtpTLS:input.smtpTLS==='tls'?'tls':'starttls'};
}
export function publicAccount(a){
 const {pass,clientSecret,refreshToken,accessToken,...rest}=a;return rest;
}
async function access(a){
 if(a.auth==='password')return {user:a.user,pass:a.pass};
 if(!a.refreshToken||!a.clientId)return {user:a.user,accessToken:a.accessToken};
 const opts=providers[a.provider], body=new URLSearchParams({grant_type:'refresh_token',refresh_token:a.refreshToken,client_id:a.clientId});
 if(a.clientSecret)body.set('client_secret',a.clientSecret);
 if(a.provider==='microsoft')body.set('scope',opts.scope);
 let reply;
 try{reply=await fetch(opts.token,{method:'POST',body,redirect:'error',signal:AbortSignal.timeout(15000)});}catch{throw Error('OAuth sunucusuna ulaşılamadı.');}
 if(!reply.ok)throw Error('OAuth yenileme başarısız. Hesap izinlerini ve tokenı kontrol et.');
 const {access_token}=await reply.json();
 if(!access_token)throw Error('OAuth sunucusu bir erişim tokenı dönmedi.');
 return {user:a.user,accessToken:access_token};
}
async function imap(a,fn){
 const c=new ImapFlow({host:a.imapHost,port:a.imapPort,secure:a.imapTLS==='tls',doSTARTTLS:a.imapTLS==='starttls',auth:await access(a),logger:false,connectionTimeout:15000,greetingTimeout:10000,socketTimeout:35000,maxIdleTime:10000});
 c.on('error',()=>{});
 try{await c.connect();return await fn(c);}finally{c.close();}
}
async function withFolder(c,folder,action){
 await c.mailboxOpen(text(folder,500)||'INBOX',{readOnly:true});
 return action(c);
}
const idOf=n=>{const u=Number(n);if(!Number.isInteger(u)||u<1||u>4294967295)throw Error('Mesaj numarası geçersiz.');return u;};
export async function folders(a){return imap(a,async c=>(await c.list()).filter(f=>!f.flags?.has('\\Noselect')).map(f=>({path:f.path,name:f.name,specialUse:f.specialUse||''})).slice(0,500));}
function header(m){return {uid:m.uid,subject:m.envelope?.subject||'(Konusuz)',from:m.envelope?.from?.map(x=>x.address||x.name).join(', ')||'',date:m.envelope?.date||m.internalDate||null,seen:m.flags?.has('\\Seen')||false,size:m.size};}
export async function messages(a,folder,q='',limit=40){
 const n=Math.max(1,Math.min(100,Number(limit)||40));
 return imap(a,c=>withFolder(c,folder,async()=>{
   if(!c.mailbox.exists)return [];
   let range, uid=false;
   if(q){const term=text(q,120);const ids=await c.search({or:[{subject:term},{from:term},{body:term}]},{uid:true});range=(ids||[]).slice(-n);if(!range.length)return [];uid=true;}
   else range=Math.max(1,c.mailbox.exists-n+1)+':*';
   return (await c.fetchAll(range,{uid:true,envelope:true,internalDate:true,flags:true,size:true},{uid})).reverse().map(header);
 }));
}
async function raw(c,id,max=LIMIT){
 const u=idOf(id);
 const m=await c.fetchOne(u,{size:true},{uid:true});
 if(!m)throw Error('Mesaj bulunamadı.');
 if(m.size>max)throw Error('Mesaj indirme boyutu sınırı aşıldı.');
 const {content}=await c.download(u,undefined,{uid:true,maxBytes:max+1});
 if(!content)throw Error('Mesaj indirilemedi.');
 const chunks=[];let size=0;
 for await(const chunk of content){size+=chunk.length;if(size>max)throw Error('Mesaj indirme boyutu sınırı aşıldı.');chunks.push(chunk);}
 return Buffer.concat(chunks);
}
export async function eml(a,folder,uid){return imap(a,c=>withFolder(c,folder,()=>raw(c,uid)));}
async function parsed(a,folder,uid){return simpleParser(await eml(a,folder,uid),{skipTextToHtml:true,skipImageLinks:true});}
export async function email(a,folder,uid,includeAttachments){
 const data=await imap(a,c=>withFolder(c,folder,async()=>({uidValidity:String(c.mailbox.uidValidity??''),data:await raw(c,uid)})));
 const m=await simpleParser(data.data,{skipTextToHtml:true,skipImageLinks:true});
 return {uidValidity:data.uidValidity,subject:m.subject||'(Konusuz)',from:m.from?.text||'',to:m.to?.text||'',date:m.date||null,
 text:String(m.text||'').slice(0,300000),attachments:includeAttachments?m.attachments.map((x,i)=>({i,name:x.filename||'ek-'+(i+1),size:x.size})):[]};
}
export async function attachment(a,folder,uid,i){
 const m=await parsed(a,folder,uid), k=Number(i);
 if(!Number.isInteger(k)||k<0||!m.attachments[k])throw Error('Ek bulunamadı.');
 const v=m.attachments[k];return {name:v.filename||'ek-'+(k+1),data:v.content};
}
export async function archive(a,folder,limit=30){
 const n=Math.max(1,Math.min(100,Number(limit)||30));
 return imap(a,c=>withFolder(c,folder,async()=>{
   const entries={}, skipped=[]; let used=0, count=0;
   const list=c.mailbox.exists?await c.fetchAll(Math.max(1,c.mailbox.exists-n+1)+':*',{uid:true,size:true}):[];
   for(const m of list.reverse()){
    if(m.size>LIMIT||used+m.size>ARCHIVE){skipped.push(m.uid);continue;}
    const b=await raw(c,m.uid,Math.min(LIMIT,ARCHIVE-used));
    entries[m.uid+'.eml']=b; used+=b.length; count++;
   }
   entries['arsiv.json']=strToU8(JSON.stringify({folder,createdAt:new Date(),count,skipped},null,2));
   return zipSync(entries,{level:3});
 }));
}
export async function send(a,data){
 const to=text(data.to,4000).split(',').map(x=>x.trim()).filter(Boolean);
 if(!to.length||to.length>10||to.some(x=>!looksAddress(x)))throw Error('Geçerli alıcı adresleri gir (en fazla 10).');
 const subject=text(data.subject,300); if(/[\r\n]/.test(subject))throw Error('Konu geçersiz.');
 const body=typeof data.text==='string'?data.text.slice(0,100000):'';
 if(!subject&&!body)throw Error('Konu veya mesaj gerekli.');
 const auth=await access(a); if(a.auth==='oauth')auth.type='OAuth2';
 const t=nodemailer.createTransport({host:a.smtpHost,port:a.smtpPort,secure:a.smtpTLS==='tls',requireTLS:a.smtpTLS!=='tls',auth,connectionTimeout:15000,greetingTimeout:10000,socketTimeout:35000,disableFileAccess:true,disableUrlAccess:true});
 const r=await t.sendMail({from:a.email,to,subject,text:body});
 return {accepted:r.accepted.length,rejected:r.rejected.length};
}


export async function trashOnConnection(c,folder,uid,expectedValidity){
 const id=idOf(uid);
 if(!c.capabilities.has('MOVE'))throw Error('Çöp Kutusu işlemi için sunucu IMAP MOVE desteği vermiyor. Mesaj değiştirilmedi.');
 const bins=(await c.list()).filter(f=>f.specialUse==='\\Trash'&&!f.flags?.has('\\Noselect'));
 if(bins.length!==1)throw Error('Çöp Kutusu sunucuda tek bir klasör olarak doğrulanamadı. Mesaj değiştirilmedi.');
 const target=bins[0].path;
 await c.mailboxOpen(folder);
 if(c.mailbox.path===target)throw Error('Çöp Kutusu’ndaki mesajlar FreeLLMail üzerinden kalıcı silinmez.');
 if(!/^[0-9]+$/.test(expectedValidity)||String(c.mailbox.uidValidity??'')!==expectedValidity)
  throw Error('Mesajın klasörü değişmiş olabilir. Listeyi yenileyip mesajı tekrar aç.');
 if(!await c.fetchOne(id,{uid:true},{uid:true}))throw Error('Mesaj artık bu klasörde yok.');
 if(!await c.messageMove(id,target,{uid:true}))throw Error('Mesaj Çöp Kutusu’na taşınamadı.');
 return {ok:true};
}
export async function trash(a,folder,uid,expectedValidity){
 return imap(a,c=>trashOnConnection(c,folder,uid,expectedValidity));
}


function protectedName(name){
 return String(name||'').split(/[\\/]/).some(v=>/^(?:özel|ozel|private)$/iu.test(v.trim().normalize('NFC')));
}
function sameMailbox(what,folder){
 return what===folder||(/^inbox$/i.test(what)&&/^inbox$/i.test(folder));
}
function assertValid(c,expected){
 if(String(c.mailbox.uidValidity??'')!==expected)throw Error('Mesaj klasörünün kimliği değişti. Yeni bir öneri oluştur.');
}
export async function prepareChanges(c,plan,expected=null){
 const dirs=(await c.list()).filter(f=>!f.flags?.has('\\Noselect'));
 const source=dirs.find(f=>sameMailbox(f.path,plan.folder));
 if(!source)throw Error('Düzenleme kaynak klasörü bulunamadı.');
 const belongsProtected=f=>protectedName(f.path)||protectedName(f.name);
 if(belongsProtected(source))throw Error('Düzenleme engellendi: Özel klasörüne dokunulmaz.');
 const trash=dirs.filter(f=>f.specialUse==='\\Trash');
 const isTrash=source.specialUse==='\\Trash';
 const isGmail=c.capabilities.has('X-GM-EXT-1');
 const protectedDirs=dirs.filter(belongsProtected);
 const ops=plan.items.map(i=>{
  let target=null;
  if(i.action==='trash'||i.action==='move'){
   if(!c.capabilities.has('MOVE'))throw Error('Düzenleme engellendi: sunucuda IMAP MOVE desteği yok.');
   if(i.action==='trash'){
    if(isTrash||trash.length!==1)throw Error('Düzenleme engellendi: Çöp Kutusu güvenle belirlenemedi.');
    target=trash[0];
   }else{
    target=dirs.find(f=>f.path===i.destination);
    if(!target||target.specialUse==='\\Trash'||belongsProtected(target)||sameMailbox(target.path,source.path))
     throw Error('Düzenleme engellendi: hedef klasör geçersiz veya korumalı.');
   }
  }
  return {...i,target:target?.path||null};
 });
 await c.mailboxOpen(source.path,{readOnly:!expected});
 assertValid(c,plan.uidValidity);
 const found=await c.fetchAll(ops.map(i=>i.uid),{uid:true,envelope:true,labels:isGmail},{uid:true});
 const map=new Map(found.map(m=>[m.uid,m]));
 const preview=ops.map(i=>{
  const m=map.get(i.uid);
  if(!m)throw Error('Mesaj bulunamadı. Yeni bir öneri oluştur.');
  if(isGmail&&(!(m.labels instanceof Set)||[...m.labels].some(protectedName)))
   throw Error('Düzenleme engellendi: Özel etiketi var veya etiketler doğrulanamadı.');
  return {...i,subject:text(m.envelope?.subject,180)||'(Konusuz)',from:text(m.envelope?.from?.map(v=>v.address||v.name).join(', '),180),messageId:text(m.envelope?.messageId,460)};
 });
 if(!isGmail&&protectedDirs.length){
  if(protectedDirs.length>4)throw Error('Düzenleme engellendi: çok fazla Özel klasörü var.');
  if(preview.some(i=>!/^<?[^\s<>]+@[^\s<>]+>?$/.test(i.messageId)))
   throw Error('Düzenleme engellendi: Özel klasörüyle karşılaştırmak için mesaj kimliği eksik.');
  for(const dir of protectedDirs){
   await c.mailboxOpen(dir.path,{readOnly:true});
   for(const i of preview){
    const matches=await c.search({header:{'Message-ID':i.messageId}},{uid:true});
    if(!Array.isArray(matches)||matches.length)throw Error('Düzenleme engellendi: ileti Özel klasöründe veya koruma doğrulanamadı.');
   }
  }
  if(expected){await c.mailboxOpen(source.path);assertValid(c,plan.uidValidity);}
 }
 if(!expected)return preview;
 // Snapshot and capability checks are repeated before applying a user-approved batch.
 if(JSON.stringify(expected)!==JSON.stringify(preview))throw Error('Mesajlar veya hedef klasör değişti. Yeni bir öneri oluştur.');
 const applied=[];
 for(const i of preview){
  try{
   const fresh=await c.fetchOne(i.uid,{uid:true,envelope:true,labels:isGmail},{uid:true});
   if(!fresh||(isGmail&&(!(fresh.labels instanceof Set)||[...fresh.labels].some(protectedName))))throw Error();
   let ok;
   if(i.action==='trash'||i.action==='move')ok=await c.messageMove(i.uid,i.target,{uid:true});
   else if(i.action==='read')ok=await c.messageFlagsAdd(i.uid,['\\Seen'],{uid:true});
   else ok=await c.messageFlagsRemove(i.uid,['\\Seen'],{uid:true});
   applied.push({uid:i.uid,ok:!!ok});
  }catch{applied.push({uid:i.uid,ok:false});}
 }
 return applied;
}
export const previewChanges=(a,plan)=>imap(a,c=>prepareChanges(c,plan));
export const applyChanges=(a,plan,preview)=>imap(a,c=>prepareChanges(c,plan,preview));

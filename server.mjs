import http from 'node:http';
import path from 'node:path';
import fs from 'node:fs/promises';
import os from 'node:os';
import { fileURLToPath } from 'node:url';
import { spawn } from 'node:child_process';
import { encrypt,decrypt,put,empty,token,equals,Access } from './vault.mjs';
import * as mail from './mail.mjs';
import { OAuthSessions } from './oauth.mjs';
import { ChangeQueue,normalizePlan } from './ai-queue.mjs';
const directory=path.dirname(fileURLToPath(import.meta.url));
const assets={
 '/':['index.html','text/html; charset=utf-8'],
 '/app.js':['app.js','text/javascript; charset=utf-8'],
 '/style.css':['style.css','text/css; charset=utf-8']
};
const passwordOK=p=>typeof p==='string'&&p.length>=12&&p.length<=512;
const H=(status,message)=>Object.assign(Error(message),{status});
const require=(condition,message,status=400)=>{if(!condition)throw H(status,message);};
const authValue=r=>/^Bearer ([A-Za-z0-9_-]{40,80})$/.exec(r.headers.authorization||'')?.[1]||'';
async function json(req,limit=256*1024){
 require(req.headers['content-type']?.split(';')[0]==='application/json','JSON içerik gerekli.',415);
 const parts=[];let n=0;
 for await(const b of req){n+=b.length;if(n>limit)throw H(413,'İstek çok büyük.');parts.push(b);}
 try{return JSON.parse(Buffer.concat(parts))}catch{throw H(400,'JSON okunamadı.');}
}
function binary(res,buffer,name,type){
 res.setHeader('Content-Type',type||'application/octet-stream');
 const safe=String(name).replace(/[\x00-\x1f\x7f"\\/:*?<>|]/g,'_').slice(0,180)||'indir';
 res.setHeader('Content-Disposition',"attachment; filename*=UTF-8''"+encodeURIComponent(safe).replace(/['()*]/g,c=>'%'+c.charCodeAt(0).toString(16)));
 return res.end(buffer);
}
function friendly(e){
 if(e?.status)return e.message;
 if(e?.authenticationFailed||e?.code==='EAUTH')return 'Sunucu oturum açmayı reddetti. Hesap bilgilerini ve izinlerini kontrol et.';
 if(['ETIMEDOUT','ECONNRESET','ECONNREFUSED','ENOTFOUND','ESOCKET','EAI_AGAIN'].includes(e?.code))return 'Posta sunucusuna bağlanılamadı. Sunucu, port ve TLS ayarlarını kontrol et.';
 if(/^[-A-Z_]*(CERT|TLS|SSL)[-A-Z_]*$/.test(e?.code||''))return 'Posta sunucusunun TLS sertifikası doğrulanamadı.';
 if(e?.code)return 'İşlem tamamlanamadı. Sunucu ve uygulama ayarlarını kontrol et.';
 if(typeof e?.message==='string'&&/^(Düzenleme|OAuth|Sunucu adresi|Port|Hesap adı|Parola|Geçerli alıcı|Konu|Mesaj|Çöp Kutusu|Ek bulunamadı|Önce kullanılmayan)/.test(e.message))return e.message;
 return 'İşlem tamamlanamadı.';
}
export function makeServer({dataDir,admin=token(),backend=mail}){
 const file=path.join(dataDir,'kasa.freellmail');
 const access=new Access();
 const oauth=new OAuthSessions();
 const changes=new ChangeQueue();
 let vault, password, changing=false, attempts=0, failuresUntil=0, active=0;
 async function serialize(fn){require(!changing,'Başka bir kasa işlemi sürüyor.',409);changing=true;try{return await fn()}finally{changing=false;}}
 async function save(next){await fs.mkdir(dataDir,{recursive:true,mode:0o700});await put(file,await encrypt(next,password));vault=next;}
 const list=a=>a.map(({id,label,email})=>({id,label,email}));
 const server=http.createServer(async(req,res)=>{
  let network=false;
  const out=(value,status=200)=>{
   res.statusCode=status;res.setHeader('Content-Type','application/json; charset=utf-8');res.end(JSON.stringify(value));
  };
  try{
   res.setHeader('Content-Security-Policy',"default-src 'none'; script-src 'self'; style-src 'self'; connect-src 'self'; img-src 'self'; base-uri 'none'; frame-ancestors 'none'; form-action 'none'");
   res.setHeader('X-Content-Type-Options','nosniff');
   res.setHeader('Referrer-Policy','no-referrer');
   res.setHeader('Cache-Control','no-store');
   const address=server.address(); const authority='127.0.0.1:'+address.port;
   require(req.headers.host===authority,'Yerel sunucu adı geçersiz.',403);
   const u=new URL(req.url,'http://'+authority), p=u.pathname, get=k=>u.searchParams.get(k)||'';
   const method=req.method;
   if(p==='/oauth/callback'&&method==='GET'){
    const ok=!!vault&&await oauth.complete(get('state'),get('code'),get('error'));
    res.statusCode=ok?200:400;res.setHeader('Content-Type','text/plain; charset=utf-8');
    return res.end(ok?'Onay alındı. Bu sekmeyi kapatıp FreeLLMail’de hesabı kaydedebilirsin.':'OAuth bağlantısı tamamlanamadı. FreeLLMail ekranına dönüp yeniden dene.');
   }
   require(!req.headers.origin||req.headers.origin==='http://'+authority,'Başka sitelerden erişim yok.',403);
   require(req.headers['sec-fetch-site']!=='cross-site','Başka sitelerden erişim yok.',403);
   if(assets[p]&&method==='GET'){
    const [name,type]=assets[p];res.setHeader('Content-Type',type);return res.end(await fs.readFile(path.join(directory,name)));
   }
   const isAdmin=p.startsWith('/local/');
   const isAPI=p.startsWith('/api/v1/');
   require(isAdmin||isAPI,'Adres bulunamadı.',404);
   const secret=authValue(req);
   const grant=isAPI&&secret?access.get(secret):null;
   if(isAdmin&&!equals(secret,admin)){require(false,'Başlatıcının açtığı bağlantıyı kullan.',401);}
   if(isAPI){require(!!grant,'Token geçersiz, iptal edilmiş ya da süresi dolmuş.',401);require(method==='GET'||(method==='POST'&&p==='/api/v1/changes'&&grant.scope==='manage'),'Bu token bu değişikliği öneremez.',405);}
   if(p==='/local/status'&&method==='GET'){
    const exists=await fs.access(file).then(()=>true,()=>false);
    return out({unlocked:!!vault,exists,accounts:vault?vault.accounts.map(mail.publicAccount):[]});
   }
   if(p==='/local/unlock'&&method==='POST')return await serialize(async()=>{
    require(Date.now()>=failuresUntil,'Çok fazla deneme. 30 saniye sonra yeniden dene.',429);
    const b=await json(req);
    require(passwordOK(b.password),'En az 12 karakterli kasa parolası gir.');
    let raw;
    try{raw=await fs.readFile(file);}catch(e){if(e.code!=='ENOENT')throw e;}
    if(!raw){password=b.password;await save(empty());}
    else try{const data=await decrypt(raw,b.password);vault=data;password=b.password;}catch{
     if(++attempts>=4){attempts=0;failuresUntil=Date.now()+30000;}
     throw H(401,'Kasa parolası doğru değil veya kasa dosyası okunamadı.');
    }
    access.loadPersistent(vault.persistent);attempts=0;return out({ok:true});
   });
   if(p==='/local/lock'&&method==='POST')return await serialize(async()=>{require(active===0,'Posta işleminin bitmesini bekle.',409);vault=null;password=null;access.clear();oauth.clear();changes.clear();return out({ok:true});});
   require(!!vault,'Önce yerel kasayı aç.',423);
   if(p==='/local/oauth/start'&&method==='POST'){
    const b=await json(req);
    require(Object.hasOwn(mail.providers,b.provider)&&mail.text(b.clientId,800)&&mail.text(b.email,254),'Önce sağlayıcı, e-posta ve OAuth istemci kimliği gir.');
    return out(oauth.start(b,'http://'+authority+'/oauth/callback'));
   }
   if(p==='/local/oauth/status'&&method==='GET')return out({status:oauth.status(get('state'))});
   if(p==='/local/account'&&method==='POST')return await serialize(async()=>{
    require(active===0,'Posta işleminin bitmesini bekle.',409);
    const b=await json(req), old=vault.accounts.find(a=>a.id===b.id);
    require(!b.id||!!old,'Hesap bulunamadı.',404);
    if(b.oauthState){
     const grant=oauth.credentials(b.oauthState,b);
     require(!!grant,'OAuth oturumu hazır değil veya hesap bilgileri değişti.');
     Object.assign(b,grant);
    }
    const next=mail.account(b,old);
    require(old||vault.accounts.length<50,'Hesap sınırı dolu.');
    const accounts=old?vault.accounts.map(a=>a.id===old.id?next:a):[...vault.accounts,next];
    await save(old?{accounts}:{...vault,accounts}); if(b.oauthState)oauth.finish(b.oauthState); if(old){access.clear();changes.clear();} return out(mail.publicAccount(next));
   });
   if(p==='/local/backup'&&method==='GET')return binary(res,await encrypt({accounts:vault.accounts},password),'FreeLLMail-ayarlari.freellmail');
   if(p==='/local/restore'&&method==='POST')return await serialize(async()=>{
    require(active===0,'Posta işleminin bitmesini bekle.',409);
    const {backup,password:backupPassword,confirm}=await json(req,5*1024*1024);
    require(confirm===true&&passwordOK(backupPassword)&&typeof backup==='string','Yedek, parolası ve onay gerekli.');
    let restored;
    try{restored=await decrypt(Buffer.from(backup,'base64'),backupPassword);}
    catch{throw H(400,'Yedek dosyası veya parolası doğru değil.');}
    const ids=new Set();
    for(const a of restored.accounts){
     require(typeof a.id==='string'&&/^[a-f0-9-]{36}$/i.test(a.id)&&!ids.has(a.id),'Yedek hesap listesi geçersiz.');
     ids.add(a.id);mail.account(a,a);
    }
    await put(file+'.onceki',await fs.readFile(file));
    await save({accounts:restored.accounts});access.clear();oauth.clear();changes.clear();return out({ok:true});
   });
   if(p==='/local/tokens'&&method==='GET')return out(access.list());
   if(p==='/local/tokens'&&method==='POST')return await serialize(async()=>{
    const b=await json(req), ids=Array.isArray(b.ids)?[...new Set(b.ids)]:[];
    const minutes=b.persistent===true?null:Number(b.minutes);
    require(ids.length>0&&ids.every(id=>vault.accounts.some(a=>a.id===id)),'En az bir geçerli hesap seç.');
    require(minutes===null?b.confirm===true:Number.isInteger(minutes)&&minutes>=1&&minutes<=1440,'Süresiz token için onay ver veya 1–1440 dakika seç.');
    require(['headers','read','manage'].includes(b.scope),'Yetki geçersiz.');
    if(b.scope==='manage')require(minutes!==null&&minutes<=60&&b.confirm===true,'Düzenleme tokenı için onay ve 1–60 dakika gerekli.');
    const secret=access.issue(ids,b.scope,minutes);
    if(minutes===null){
     try{await save({...vault,persistent:access.persistent()});}
     catch(e){access.revoke(access.get(secret)?.id);throw e;}
    }
    return out({token:secret,minutes,scope:b.scope},201);
   });
   if(p==='/local/tokens/revoke'&&method==='POST')return await serialize(async()=>{
    const {id}=await json(req);
    const snapshot=access.persistent();
    const permanent=snapshot.some(([,g])=>g.id===id);
    access.revoke(id);
    if(permanent){
     try{await save({...vault,persistent:access.persistent()});}
     catch(e){access.loadPersistent(snapshot);throw e;}
    }
    changes.revoke(id);return out({ok:true});
   });
   if(p==='/local/changes'&&method==='GET'){
    return out(changes.pending().filter(v=>access.list().some(a=>a.id===v.owner)).map(v=>changes.public(v,true)));
   }
   if(p==='/local/changes/resolve'&&method==='POST'){
    const b=await json(req), p=changes.get(b.id);
    require(p?.status==='awaiting','Öneri bulunamadı veya süresi doldu.',404);
    require(b.decision==='approve'||b.decision==='reject','Geçerli bir karar ver.');
    const permission=access.list().find(g=>g.id===p.owner&&g.scope==='manage');
    const a=vault?.accounts.find(a=>a.id===p.account);
    require(permission?.ids.includes(p.account)&&a,'Öneriyi veren token artık etkin değil.',403);
    if(b.decision==='reject'){p.status='rejected';p.preview=[];return out(changes.public(p));}
    require(b.confirm===true,'Değişikliklerin uygulanması için ayrıca onay ver.');
    require(active<3,'Çok fazla eş zamanlı posta işlemi.',429);
    p.status='running';active++;network=true;
    try{
     const results=await backend.applyChanges(a,p.body,p.preview);
     p.result=results; p.status=results.every(i=>i.ok)?'applied':results.some(i=>i.ok)?'partial':'failed';
     return out(changes.public(p));
    }catch(e){p.status='failed';p.result=null;throw e;}
    finally{p.preview=[];}
   }
   if(p==='/api/v1/changes'&&method==='POST'){
    const b=await json(req);
    const account=vault?.accounts.find(a=>a.id===b.account);
    require(access.get(secret)===grant&&account&&grant.ids.includes(account.id),'Bu hesaba erişim yok.',404);
    const body=normalizePlan(b);
    require(active<3,'Çok fazla eş zamanlı posta işlemi.',429);
    active++;network=true;
    const preview=await backend.previewChanges(account,body);
    require(access.get(secret)===grant,'Düzenleme tokenının süresi doldu.',401);
    return out(changes.public(changes.create(grant,account,body,preview)),202);
   }
   if(p.startsWith('/api/v1/changes/')&&method==='GET'){
    const plan=changes.get(p.split('/').at(-1));
    require(grant.scope==='manage'&&plan&&plan.owner===grant.id,'Öneri bulunamadı.',404);
    return out(changes.public(plan));
   }
   if(p==='/api/v1/accounts')return out(list(vault.accounts.filter(a=>grant.ids.includes(a.id))));
   const action=p.split('/').at(-1);
   const allowed=isAdmin?{folders:'GET',messages:'GET',message:'GET',attachment:'GET',eml:'GET',archive:'GET',trash:'POST',send:'POST'}:{folders:'GET',messages:'GET',message:'GET'};
   require(Object.hasOwn(allowed,action)&&method===allowed[action]&&p===(isAdmin?'/local/':'/api/v1/')+action,'Adres bulunamadı.',404);
   const account=vault.accounts.find(a=>a.id===get('account'));
   require(account&&(!grant||grant.ids.includes(account.id)),'Bu hesaba erişim yok.',404);
   const folder=mail.text(get('folder'),500)||'INBOX', uid=get('uid');
   if(grant?.scope==='headers')require(action!=='message'&&!get('q'),'Bu token yalnızca başlık okur.',403);
   require(active<3,'Çok fazla eş zamanlı posta işlemi.',429);
   active++;network=true;
   switch(action){
    case 'folders':return out(await backend.folders(account));
    case 'messages':return out(await backend.messages(account,folder,mail.text(get('q'),120),get('limit')||40));
    case 'message':return out(await backend.email(account,folder,uid,isAdmin));
    case 'attachment':{const a=await backend.attachment(account,folder,uid,get('index'));return binary(res,a.data,a.name);}
    case 'eml':return binary(res,await backend.eml(account,folder,uid),'mesaj-'+(Number(uid)||0)+'.eml','application/octet-stream');
    case 'archive':return binary(res,await backend.archive(account,folder,get('limit')||30),'FreeLLMail-arsiv.zip','application/zip');
    case 'trash':{const b=await json(req);require(b.confirm===true,'Çöp Kutusu işlemi için onay gerekli.');require(typeof b.uidValidity==='string'&&/^[0-9]{1,25}$/.test(b.uidValidity),'Mesajı tekrar açıp yeniden dene.');return out(await backend.trash(account,folder,uid,b.uidValidity));}
    case 'send':{const b=await json(req);require(b.confirm===true,'Gönderim onayı gerekli.');return out(await backend.send(account,b));}
   }
  }catch(e){if(!res.headersSent&&!res.destroyed)out({error:friendly(e)},e.status||400);}
  finally{if(network)active--;}
 });
 server.requestTimeout=25000;
 server.headersTimeout=12000;
 server.maxConnections=30;
 return {server,admin};
}
async function run(){
 const dataDir=path.join(process.env.LOCALAPPDATA||os.homedir(),'FreeLLMail');
 const {server,admin}=makeServer({dataDir});
 server.on('error',e=>{console.error(e.code==='EADDRINUSE'?'4817 portu kullanımda. Açık FreeLLMail varsa önce kapat.':'FreeLLMail başlatılamadı.');process.exitCode=1;});
 server.listen(4817,'127.0.0.1',()=>{
  const url='http://127.0.0.1:4817/#'+admin;
  console.log('FreeLLMail yerel olarak çalışıyor. Kapatmak için Ctrl+C.');
  console.log('Tarayıcı açılmazsa, aşağıdaki özel bağlantıyı yalnızca kendi tarayıcında aç:\n'+url);
  if(process.platform==='win32'&&!process.argv.includes('--no-browser')){
   const child=spawn('rundll32.exe',['url.dll,FileProtocolHandler',url],{stdio:'ignore',windowsHide:true});
   child.on('error',()=>{});
  }
 });
}
if(process.argv[1]&&path.resolve(process.argv[1])===fileURLToPath(import.meta.url))await run();

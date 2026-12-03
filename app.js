const $=id=>document.getElementById(id);
const fragment=location.hash.slice(1);
const KEY='freellmail-ui';
if(/^[A-Za-z0-9_-]{43}$/.test(fragment)){sessionStorage.setItem(KEY,fragment);history.replaceState(null,'',location.pathname);}
const admin=sessionStorage.getItem(KEY)||'';
let current=[], uid=null, readGeneration=0, listGeneration=0, oauthState='', oauthGeneration=0;
const html=(tag,txt)=>{const n=document.createElement(tag);if(txt!==undefined)n.textContent=txt;return n;};
const option=(value,label=value)=>{const o=html('option',label);o.value=value;return o;};
const button=(label,fn)=>{const b=html('button',label);b.type='button';b.className='quiet';b.onclick=run(fn);return b;};
const notify=(s,bad=false)=>{$('status').textContent=s||'';$('status').classList.toggle('error',bad);};
const run=fn=>async e=>{
 e?.preventDefault();
 const b=e?.submitter||(e?.currentTarget instanceof HTMLButtonElement?e.currentTarget:null);
 if(b?.disabled)return;
 if(b)b.disabled=true;
 try{await fn(e);}catch(x){notify(x.message||'İşlem tamamlanamadı.',true);}finally{if(b)b.disabled=false;}
};
async function req(p,{method='GET',body,download=false}={}){
 const r=await fetch('/local/'+p,{method,headers:{Authorization:'Bearer '+admin,...(body?{'Content-Type':'application/json'}:{})},body:body?JSON.stringify(body):undefined,cache:'no-store'});
 if(!r.ok){let msg;try{msg=(await r.json()).error;}catch{}throw Error(msg||('İşlem tamamlanamadı ('+r.status+').'));}
 if(download){
  const file=(r.headers.get('Content-Disposition')||'').split("filename*=UTF-8''")[1];
  const href=URL.createObjectURL(await r.blob()), link=document.createElement('a');
  link.download=file?decodeURIComponent(file):'FreeLLMail';link.href=href;link.click();
  setTimeout(()=>URL.revokeObjectURL(href),60000);return;
 }
 return r.json();
}
const data=f=>Object.fromEntries(new FormData(f));
const active=()=>{const a=$('in-account').value;if(!a)throw Error('Önce bir posta hesabı ekle.');return a;};
const q=(name,extra={})=>name+'?'+new URLSearchParams({account:active(),folder:$('folder').value||'INBOX',...extra});
const resetReader=()=>{uid=null;readGeneration++;$('reader').replaceChildren(html('p','Okumak için bir mesaj seç.'));};
function resetMailbox(){
 listGeneration++;resetReader();$('folder').replaceChildren(option('INBOX'));$('messages').replaceChildren();$('term').value='';
}
function oauthFields(){
 const oauth=$('account').elements.auth.value==='oauth';
 $('oauth').hidden=!oauth;$('passfield').hidden=oauth;
}
function fillAccount(id=''){
 const f=$('account');f.reset();f.dataset.id=id;oauthState='';oauthGeneration++;$('oauth-status').textContent='';
 const a=current.find(x=>x.id===id);
 if(a)for(const [k,v] of Object.entries(a)){const c=f.elements.namedItem(k);if(c)c.value=v;}
 oauthFields();
}
async function status(){
 const s=await req('status'), selected=$('in-account').value;
 $('unlock').hidden=s.unlocked;$('workspace').hidden=!s.unlocked;$('lock').hidden=!s.unlocked;
 $('unlock-title').textContent=s.exists?'Şifreli kasayı aç':'Yeni şifreli kasa oluştur';
 $('unlock').querySelector('button').textContent=s.exists?'Kasayı aç':'Kasayı oluştur';
 current=s.accounts;
 for(const id of ['edit-account','in-account','token-accounts']){
  const sel=$(id);sel.replaceChildren(...current.map(a=>option(a.id,a.label+' · '+a.email)));
  if(id==='in-account'&&current.some(a=>a.id===selected))sel.value=selected;
 }
 if(!s.unlocked){$('token-value').value='';$('token-value').hidden=true;$('copy-token').hidden=true;resetMailbox();return;}
 if(!current.length)$('settings').open=true;
 fillAccount(current[0]?.id||'');await Promise.all([renderTokens(),renderPlans()]);
}
const time=v=>{const d=new Date(v);return v&&Number.isFinite(+d)?d.toLocaleString('tr-TR'):'';};
async function listMessages(){
 const g=++listGeneration; resetReader();
 const p=q('messages',{q:$('term').value});
 notify('Mesajlar alınıyor…');
 const rows=await req(p);
 if(g!==listGeneration)return;
 const result=rows.map(m=>{
  const b=button('',()=>openMessage(m.uid));
  b.classList.add('row');if(!m.seen)b.classList.add('unread');
  b.append(html('strong',m.subject),html('small',[m.from,time(m.date)].filter(Boolean).join(' · ')));
  return b;
 });
 $('messages').replaceChildren(...(result.length?result:[html('p','Bu görünümde mesaj bulunamadı.')]));
 notify(rows.length+' mesaj listelendi.');
}
async function openMessage(id){
 const g=++readGeneration; uid=id;
 const m=await req(q('message',{uid:id}));
 if(g!==readGeneration||uid!==id)return;
 const pinned={account:active(),folder:$('folder').value,uid:id};
 const download=(api,extra={})=>req(api+'?'+new URLSearchParams({...pinned,...extra}),{download:true});
 const info=html('p',m.from+' · '+time(m.date));info.className='meta';
 const body=html('pre',m.text||'Düz metin içerik yok.');
 const actions=html('div');actions.className='bar';
 actions.append(button('EML indir',()=>download('eml')));
 if(m.uidValidity&&$('folder').selectedOptions[0]?.dataset.specialUse!=='\\Trash'){
  const trashButton=button('Çöp Kutusu’na taşı',async()=>{
   if(!window.confirm('Bu mesaj Çöp Kutusu’na taşınsın mı?\n'+m.subject))return;
   await req('trash?'+new URLSearchParams(pinned),{method:'POST',body:{confirm:true,uidValidity:m.uidValidity}});
   if(pinned.account===$('in-account').value&&pinned.folder===$('folder').value){
    try{await listMessages();}catch{notify('Mesaj Çöp Kutusu’na taşındı. Listeyi Yenile’ye basarak güncelle.');return;}
   }
   notify('Mesaj Çöp Kutusu’na taşındı.');
  });
  trashButton.classList.add('trash');
  actions.append(trashButton);
 }
 for(const a of m.attachments)actions.append(button(a.name,()=>download('attachment',{index:a.i})));
 $('reader').replaceChildren(html('h2',m.subject),info,body,actions);
}
async function renderTokens(){
 const rows=await req('tokens');
 $('tokens').replaceChildren(...rows.map(t=>{
  const r=html('div');r.className='bar';
  r.append(html('span',(t.scope==='manage'?'Yapay zekâ önerisi':t.scope==='read'?'İçerik':'Başlık')+' · '+(t.until===null?'Süresiz':time(t.until))),button('İptal et',async()=>{
   await req('tokens/revoke',{method:'POST',body:{id:t.id}});$('token-value').value='';$('token-value').hidden=true;$('copy-token').hidden=true;await renderTokens();
  }));
  return r;
 }));
}
$('unlock').onsubmit=run(async e=>{await req('unlock',{method:'POST',body:data(e.target)});e.target.reset();await status();notify('Kasa açık.');});
$('lock').onclick=run(async()=>{await req('lock',{method:'POST'});await status();notify('Kasa kilitlendi.');});
$('new-account').onclick=()=>fillAccount();
$('edit-account').onchange=e=>fillAccount(e.target.value);
$('account').elements.auth.onchange=oauthFields;
$('authorize').onclick=run(async()=>{
 const f=$('account'), b=data(f);
 if(!b.email||!b.clientId)throw Error('Önce e-posta ve OAuth istemci kimliği gir.');
 const popup=window.open('about:blank','_blank');
 if(!popup)throw Error('Tarayıcı yeni sekmeyi engelledi. İzin ver ve yeniden dene.');
 popup.opener=null;
 const generation=++oauthGeneration;oauthState='';
 try{
  const reply=await req('oauth/start',{method:'POST',body:b});
  popup.location.replace(reply.url);
  $('oauth-status').textContent='Tarayıcı sekmesindeki sağlayıcı onayı bekleniyor…';
  const check=async()=>{
   if(generation!==oauthGeneration)return;
   try{
    const {status}=await req('oauth/status?'+new URLSearchParams({state:reply.state}));
    if(generation!==oauthGeneration)return;
    if(status==='pending'||status==='exchanging'){setTimeout(check,1400);return;}
    if(status==='ready'){oauthState=reply.state;$('oauth-status').textContent='Onay alındı. Hesabı kaydet.';}
    else $('oauth-status').textContent='Onay tamamlanmadı. İstemci ayarlarını kontrol edip yeniden dene.';
   }catch{if(generation===oauthGeneration)$('oauth-status').textContent='Onay durumu alınamadı.';}
  };
  setTimeout(check,1000);
 }catch(e){popup.close();throw e;}
});
$('account').onsubmit=run(async e=>{
 const f=e.target, previous=$('in-account').value;
 const saved=await req('account',{method:'POST',body:{...data(f),id:f.dataset.id||undefined,oauthState:oauthState||undefined}});
 await status();$('edit-account').value=saved.id;fillAccount(saved.id);$('in-account').value=saved.id;
 if(previous!==saved.id)resetMailbox();notify('Hesap kaydedildi. Bağlantıyı denemek için Klasörleri getir’e bas.');
});
$('connect').onclick=run(async()=>{
 const a=active();notify('IMAP bağlantısı kuruluyor…');
 const rows=await req(q('folders'));
 if(a!==$('in-account').value)return;
 $('folder').replaceChildren(...(rows.length?rows.map(f=>{const el=option(f.path,f.name);el.dataset.specialUse=f.specialUse||'';return el;}):[option('INBOX')]));
 if(rows.some(f=>f.path==='INBOX'))$('folder').value='INBOX';
 await listMessages();
});
$('in-account').onchange=resetMailbox;
$('folder').onchange=run(async()=>{$('term').value='';await listMessages();});
$('reload').onclick=run(listMessages);
$('search').onsubmit=run(listMessages);
$('archive').onsubmit=run(async e=>{notify('ZIP hazırlanıyor…');await req(q('archive',{limit:data(e.target).limit}),{download:true});notify('ZIP indirmesi başlatıldı.');});
$('new-message').onclick=()=>{$('compose').open=true;$('compose').scrollIntoView();$('send').elements.to.focus();};
$('send').onsubmit=run(async e=>{
 const b=data(e.target);
 const account=current.find(a=>a.id===active());
 if(!window.confirm(account.email+' hesabından şu alıcılara gönderilsin mi?\n'+b.to))return;
 const r=await req(q('send'),{method:'POST',body:{...b,confirm:true}});
 if(r.accepted)e.target.reset();
 notify(r.accepted+' alıcı SMTP tarafından kabul edildi; '+r.rejected+' alıcı reddedildi.');
});
function tokenLimits(){
 const e=$('mint').elements, manage=e.scope.value==='manage';
 if(manage)e.persistent.checked=false;
 e.persistent.disabled=manage;e.minutes.disabled=e.persistent.checked;
 e.minutes.max=manage?'60':'1440';
 if(manage&&Number(e.minutes.value)>60)e.minutes.value='60';
}
$('mint').elements.persistent.onchange=tokenLimits;
$('mint').elements.scope.onchange=tokenLimits;
tokenLimits();
$('mint').onsubmit=run(async e=>{
 const f=new FormData(e.target);
 const persistent=f.has('persistent'), manage=f.get('scope')==='manage';
 if(manage&&!window.confirm('Seçilen hesaplar için en fazla 60 dakikalık okuma ve düzenleme önerisi yetkisi verilsin mi? Onaysız işlem yapılmaz.'))return;
 if(persistent&&!window.confirm('Bu okuma tokenının süresi dolmayacak. İptal edene veya hesap ayarları değişene kadar geçerli kalsın mı?'))return;
 const r=await req('tokens',{method:'POST',body:{ids:f.getAll('ids'),scope:f.get('scope'),minutes:f.get('minutes'),persistent,confirm:persistent||manage}});

 $('token-value').value=r.token;$('token-value').hidden=false;$('copy-token').hidden=false;
 $('token-value').focus();$('token-value').select();await renderTokens();notify('Token oluşturuldu. Gizli tut; yalnızca güvenilir istemciye ver.');
});
$('copy-token').onclick=run(async()=>{await navigator.clipboard.writeText($('token-value').value);notify('Token panoya kopyalandı.');});
const actionLabels={trash:'Çöp Kutusu’na taşı',move:'Klasöre taşı',read:'Okundu işaretle',unread:'Okunmadı işaretle'};
async function renderPlans(){
 if($('workspace').hidden)return;
 const data=await req('changes');
 $('plan-count').textContent=data.length?'('+data.length+')':'';
 const views=data.map(p=>{
  const box=html('section');box.className='box';
  box.append(html('h3',p.label+' · '+p.folder),
    html('p',p.preview.length+' mesaj · Onay süresi '+time(p.until)));
  const list=html('ul');
  for(const row of p.preview){
   const line=html('li');
   line.append(html('strong',row.subject),html('span',' · '+(row.from||'Gönderen yok')+' · '+actionLabels[row.action]+(row.target?' → '+row.target:'')));
   if(row.reason)line.append(html('small',' · Öneri gerekçesi: '+row.reason));
   list.append(line);
  }
  const controls=html('div');controls.className='bar';
  const resolve=async decision=>{
   if(decision==='approve'&&!window.confirm(p.preview.length+' posta işlemi uygulansın mı? Kalıcı silme yapılmaz.'))return;
   const reply=await req('changes/resolve',{method:'POST',body:{id:p.id,decision,confirm:decision==='approve'}});
   await renderPlans();
   if(decision==='reject'){notify('Öneri reddedildi, hiçbir mesaj değişmedi.');return;}
   const n=reply.result?.filter(v=>v.ok).length||0;
   notify(n+' işlem uygulandı; '+(reply.count-n)+' işlem uygulanamadı.',n!==reply.count);
  };
  controls.append(button('Bu grubu onayla',()=>resolve('approve')),button('Reddet',()=>resolve('reject')));
  box.append(list,controls);return box;
 });
 $('plans').replaceChildren(...(views.length?views:[html('p','Bekleyen öneri yok.')]));
}
$('refresh-plans').onclick=run(renderPlans);
$('ai-changes').ontoggle=()=>{if($('ai-changes').open)renderPlans().catch(e=>notify(e.message,true));};
$('backup').onclick=run(()=>req('backup',{download:true}));
$('restore').onsubmit=run(async e=>{
 const f=data(e.target);
 if(!f.file.size||f.file.size>3*1024*1024)throw Error('Geçerli bir yedek dosyası seç (en çok 3 MB).');
 if(!window.confirm('Mevcut hesap ayarları bu yedekle değişsin mi? Açık erişim tokenları iptal edilir.'))return;
 const arr=new Uint8Array(await f.file.arrayBuffer());let binary='';
 for(let i=0;i<arr.length;i+=16384)binary+=String.fromCharCode(...arr.subarray(i,i+16384));
 await req('restore',{method:'POST',body:{backup:btoa(binary),password:f.password,confirm:true}});
 e.target.reset();$('token-value').value='';$('token-value').hidden=true;$('copy-token').hidden=true;resetMailbox();await status();notify('Şifreli ayarlar geri yüklendi.');
});
if(!admin)notify('Özel yerel bağlantı gerekir. FreeLLMail başlatıcısıyla aç.',true);
else status().catch(e=>notify(e.message,true));

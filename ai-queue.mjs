import { token } from './vault.mjs';
export const operations=new Set(['trash','move','read','unread']);
export function normalizePlan(b){
 if(!b||!Array.isArray(b.items)||!b.items.length||b.items.length>15)throw Error('Düzenleme isteğinde 1–15 mesaj seç.');
 const folder=typeof b.folder==='string'?b.folder:'';
 const validity=typeof b.uidValidity==='string'?b.uidValidity:'';
 if(!folder||folder.length>500||/[\r\n\u0000]/.test(folder)||!/^\d{1,25}$/.test(validity))throw Error('Düzenleme için klasör ve geçerli UIDVALIDITY gerekli.');
 const uids=new Set();
 const items=b.items.map(v=>{
  if(!v||!Number.isInteger(v.uid)||v.uid<1||v.uid>4294967295||uids.has(v.uid)||!operations.has(v.action))
   throw Error('Düzenleme satırında geçersiz veya tekrar eden mesaj numarası ya da işlem var.');
  uids.add(v.uid);
  const destination=typeof v.destination==='string'?v.destination:'';
  if(v.action==='move'&&(!destination||destination.length>500||/[\r\n\u0000]/.test(destination)))
   throw Error('Düzenleme için geçerli hedef klasör gerekli.');
  const reason=typeof v.reason==='string'?v.reason.replace(/[\u0000-\u001f\u007f]/g,' ').trim().slice(0,160):'';
  return {uid:v.uid,action:v.action,destination:v.action==='move'?destination:'',reason};
 });
 return {folder,uidValidity:validity,items};
}
export class ChangeQueue{
 constructor(){this.plans=new Map();}
 expire(){
  const now=Date.now();
  for(const [id,p] of this.plans)if(p.status==='awaiting'&&p.until<=now){p.status='expired';p.preview=[];}
  else if(p.status!=='running'&&p.until+900000<=now)this.plans.delete(id);
 }
 create(grant,account,body,preview){
  this.expire();
  if([...this.plans.values()].filter(p=>p.status==='awaiting'||p.status==='running').length>=10)throw Error('Düzenleme kuyruğu dolu.');
  const p={id:token().slice(0,22),owner:grant.id,account:account.id,label:account.label,body,preview,status:'awaiting',until:Math.min(grant.until,Date.now()+900000)};
  if(p.until<=Date.now())throw Error('Düzenleme tokenının süresi doldu.');
  this.plans.set(p.id,p);
  return p;
 }
 get(id){this.expire();return this.plans.get(id);}
 pending(){this.expire();return [...this.plans.values()].filter(p=>p.status==='awaiting');}
 clear(){for(const [id,p] of this.plans)if(p.status!=='running')this.plans.delete(id);}
 revoke(grantId){for(const [id,p] of this.plans)if(p.owner===grantId&&p.status!=='running')this.plans.delete(id);}
 public(p,admin=false){
  const state={id:p.id,status:p.status,until:p.until,count:p.body.items.length,result:p.result||null};
  if(admin)return {...state,label:p.label,folder:p.body.folder,preview:p.preview};
  return state;
 }
}

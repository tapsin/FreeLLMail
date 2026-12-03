import { randomBytes, scrypt, createCipheriv, createDecipheriv, createHash, timingSafeEqual } from 'node:crypto';
import { promisify } from 'node:util';
import fs from 'node:fs/promises';
const derive=promisify(scrypt);
export const empty=()=>({accounts:[]});
export const token=()=>randomBytes(32).toString('base64url');
export const tokenHash=t=>createHash('sha256').update(t).digest('hex');
export const equals=(a,b)=>timingSafeEqual(Buffer.from(tokenHash(a)),Buffer.from(tokenHash(b)));
export async function encrypt(data,password){
  const salt=randomBytes(16), iv=randomBytes(12);
  const key=await derive(password,salt,32,{N:65536,maxmem:128*1024*1024});
  const enc=createCipheriv('aes-256-gcm',key,iv);
  enc.setAAD(Buffer.from('FreeLLMail-1'));
  const body=Buffer.concat([enc.update(JSON.stringify(data),'utf8'),enc.final()]);
  return Buffer.from(JSON.stringify({v:1,salt:salt.toString('base64'),iv:iv.toString('base64'),tag:enc.getAuthTag().toString('base64'),body:body.toString('base64')}));
}
export async function decrypt(raw,password){
  const {v,salt,iv,tag,body}=JSON.parse(raw);
  if(v!==1||typeof body!=='string'||body.length>4e6) throw Error('Yedek biçimi geçersiz.');
  const bs=Buffer.from(salt,'base64'), bi=Buffer.from(iv,'base64'), bt=Buffer.from(tag,'base64');
  if(bs.length!==16||bi.length!==12||bt.length!==16) throw Error('Yedek biçimi geçersiz.');
  const key=await derive(password,bs,32,{N:65536,maxmem:128*1024*1024});
  const dec=createDecipheriv('aes-256-gcm',key,bi);
  dec.setAAD(Buffer.from('FreeLLMail-1'));
  dec.setAuthTag(bt);
  const result=JSON.parse(Buffer.concat([dec.update(Buffer.from(body,'base64')),dec.final()]));
  if(!Array.isArray(result.accounts)||result.accounts.length>50) throw Error('Yedek biçimi geçersiz.');
  return result;
}
export async function put(file,raw){
  const temp=file+'.'+token()+'.tmp';
  await fs.writeFile(temp,raw,{mode:0o600,flag:'wx'});
  try{await fs.rename(temp,file)}finally{await fs.rm(temp,{force:true});}
}
export class Access {
  constructor(){this.items=new Map();}
  issue(ids,scope,minutes){
    this.prune();
    if(this.items.size>=30)throw Error('Önce kullanılmayan tokenları iptal et.');
    const secret=token();
    this.items.set(tokenHash(secret),{id:token().slice(0,12),ids,scope,until:minutes===null?null:Date.now()+minutes*60000});
    return secret;
  }
  prune(){for(const [k,v] of this.items)if(v.until!==null&&v.until<=Date.now())this.items.delete(k);}
  get(secret){this.prune();return this.items.get(tokenHash(secret));}
  list(){this.prune();return [...this.items.values()];}
  revoke(id){for(const [k,v] of this.items)if(v.id===id)this.items.delete(k);}
  persistent(){return [...this.items].filter(([,v])=>v.until===null);}
  loadPersistent(rows){
    for(const [k,v] of this.items)if(v.until===null)this.items.delete(k);
    if(!Array.isArray(rows))return;
    for(const row of rows.slice(0,30)){
      if(!Array.isArray(row)||row.length!==2)continue;
      const [hash,v]=row;
      if(typeof hash==='string'&&/^[a-f0-9]{64}$/.test(hash)&&v?.until===null&&typeof v.id==='string'&&Array.isArray(v.ids)&&['headers','read'].includes(v.scope))
        this.items.set(hash,v);
    }
  }
  clear(){this.items.clear();}
}

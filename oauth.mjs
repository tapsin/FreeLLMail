import { createHash } from 'node:crypto';
import { token } from './vault.mjs';
import { providers,text } from './mail.mjs';
const authorize={
 google:'https://accounts.google.com/o/oauth2/v2/auth',
 microsoft:'https://login.microsoftonline.com/common/oauth2/v2.0/authorize'
};
export class OAuthSessions {
 constructor(request=fetch){this.pending=new Map();this.request=request;}
 prune(){for(const [k,v] of this.pending)if(v.until<Date.now())this.pending.delete(k);}
 start({provider,clientId,clientSecret,email},redirect){
  this.prune();
  if(!Object.hasOwn(providers,provider)||!text(clientId,800)||this.pending.size>=6)throw Error('OAuth istemci kimliği gerekli veya açık oturum sınırı dolu.');
  const state=token(), verifier=token(), v={provider,clientId:text(clientId,800),clientSecret:text(clientSecret,800),email:text(email,254),until:Date.now()+600000,verifier,redirect,status:'pending'};
  this.pending.set(state,v);
  const url=new URL(authorize[provider]), params=new URLSearchParams({
   client_id:v.clientId,redirect_uri:redirect,response_type:'code',scope:providers[provider].scope,state,
   code_challenge:createHash('sha256').update(verifier).digest('base64url'),code_challenge_method:'S256'
  });
  if(v.email)params.set('login_hint',v.email);
  if(provider==='google'){params.set('access_type','offline');params.set('prompt','consent');}
  url.search=params;
  return {state,url:url.toString()};
 }
 status(state){this.prune();return this.pending.get(state)?.status||'expired';}
 clear(){this.pending.clear();}
 async complete(state,code,providerError){
  this.prune();
  const v=this.pending.get(state);
  if(!v||v.status!=='pending')return false;
  v.status='exchanging';
  if(providerError||!code||code.length>5000){v.status='failed';return false;}
  const body=new URLSearchParams({grant_type:'authorization_code',code,client_id:v.clientId,redirect_uri:v.redirect,code_verifier:v.verifier});
  if(v.clientSecret)body.set('client_secret',v.clientSecret);
  if(v.provider==='microsoft')body.set('scope',providers[v.provider].scope);
  try{
   const r=await this.request(providers[v.provider].token,{method:'POST',body,redirect:'error',signal:AbortSignal.timeout(15000)});
   if(!r.ok)throw Error();
   const {access_token,refresh_token}=await r.json();
   if(!text(access_token,6000))throw Error();
   v.accessToken=access_token;v.refreshToken=refresh_token||'';v.status='ready';
   return this.pending.has(state);
  }catch{v.status='failed';return false;}
 }
 credentials(state,input){
  this.prune();
  const v=this.pending.get(state);
  if(!v||v.status!=='ready'||input.auth!=='oauth'||input.provider!==v.provider||text(input.clientId,800)!==v.clientId||input.email!==v.email)return null;
  return {clientSecret:v.clientSecret,accessToken:v.accessToken,refreshToken:v.refreshToken};
 }
 finish(state){this.pending.delete(state);}
}

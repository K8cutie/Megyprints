import AsyncStorage from '@react-native-async-storage/async-storage';
import { Directory, File, FileMode, Paths } from 'expo-file-system';
import { supabase, supabaseUrl } from '../supabase';
import { readOrderReceipt } from './orderReceipt';
import { WEBSITE_URL } from './site';
import type { StagedClip } from '../memories/clips';
import { clipMimeFor } from '../memories/clips';
import { sendMultipart, sendTus, TransferError, type TransferFile, type TransferProgress } from './resumableTransfer';
import type { SendStep } from './sendOrder';

export const transferPrefix = 'megy-transfer-v1/';
const uuid = /^[0-9a-f]{8}-[0-9a-f-]{27}$/i;
export function filesForOrder(owner: string, id: string) {
  if (!uuid.test(owner) || !uuid.test(id)) throw new Error('This order has no saved reference.');
  return new Directory(Paths.document, 'order-transfers', owner, id);
}
export function readable(file: File): TransferFile {
  return { size: file.size, async read(at, count) {
    const handle = file.open(FileMode.ReadOnly);
    try { handle.offset = at; return await handle.readBytes(count); } finally { handle.close(); }
  } };
}
export function makePhoneTransfers(owner: string, id: string, onStep: (s: SendStep) => void) {
  const dir=filesForOrder(owner,id);
  if(!dir.exists)dir.create({intermediates:true,idempotent:true});
  const prefix=transferPrefix+owner+'/'+id+'/';
  const store=(name:string)=>({get:()=>AsyncStorage.getItem(prefix+name),put:(s:string)=>AsyncStorage.setItem(prefix+name,s)});
  const token=async()=>{
    const {data,error}=await supabase.auth.getSession();
    if(error || !data.session || data.session.user.id!==owner)throw new TransferError('Sign in to the account that placed this order.',401);
    return data.session.access_token;
  };
  const endpoint=new URL(supabaseUrl);
  if(endpoint.hostname.endsWith('.supabase.co')&&!endpoint.hostname.endsWith('.storage.supabase.co'))endpoint.hostname=endpoint.hostname.replace('.supabase.co','.storage.supabase.co');
  endpoint.pathname='/storage/v1/upload/resumable';
  const progress=(label:string)=>(p:TransferProgress)=>onStep({step:'transfer',label,...p});
  async function tus(file:File,bucket:string,name:string,mime:string, key:string, replace=false) {
    const fields={bucketName:bucket,objectName:name,contentType:mime,cacheControl:bucket==='memory-clips'?'31536000':'3600'};
    await sendTus({file:readable(file),store:store(key),endpoint:endpoint.toString(),
      metadata:Object.entries(fields).map(([k,v])=>k+' '+btoa(v)).join(','),
      alreadyReceived:bucket==='print-pdfs'?async()=>!(await readOrderReceipt(id,owner)).missing.includes(name.endsWith('-cover.pdf')?'cover':'pages'):undefined,
      auth:async()=>({...replace?{'x-upsert':'true'}:{},Authorization:'Bearer '+await token(),apikey:process.env.EXPO_PUBLIC_SUPABASE_ANON_KEY??''}),
      progress:progress(bucket==='memory-clips'?'video':name.endsWith('-cover.pdf')?'cover':'album pages')});
  }
  const pdf=(kind:'cover'|'pages')=>new File(dir,kind+'.pdf');
  return {
    async prepare(kind:'cover'|'pages', render:()=>Promise<Uint8Array>) {
      const file=pdf(kind);
      if(file.exists&&file.size>0)return file.bytes();
      const bytes=await render(),pending=new File(dir,kind+'.part');
      await pending.write(bytes);await pending.move(file,{overwrite:true});return bytes;
    },
    async print(bucket:string,name:string,mime:string) {
      const kind=name.endsWith('-cover.pdf')?'cover':'pages';
      await tus(pdf(kind),bucket,name,mime,kind);
    },
    async video(clip:StagedClip) {
      const file=new File(clip.uri);
      const key='clip-'+clip.code+'-'+clip.stagedAt+'-'+file.size;
      if(process.env.EXPO_PUBLIC_MEMORY_R2!=='true'){
        await tus(file,'memory-clips',clip.code+'.'+clip.ext,clipMimeFor(clip.ext),key,!!clip.replace);return;
      }
      await sendMultipart({file:readable(file),store:store(key),meta:{code:clip.code,ext:clip.ext,replace:!!clip.replace},
        progress:progress('video'),call:async fields=>{
          const response=await fetch(WEBSITE_URL+'/api/memory-video',{method:'POST',headers:{'Content-Type':'application/json',Authorization:'Bearer '+await token(),Origin:WEBSITE_URL},body:JSON.stringify(fields)});
          if(!response.ok)throw new TransferError('Video storage returned '+response.status,response.status);
          return response.json();
        }});
    },
    async clear() {
      const keys=(await AsyncStorage.getAllKeys()).filter(k=>k.startsWith(prefix));
      if(keys.length)await AsyncStorage.multiRemove(keys);
      if(dir.exists)dir.delete();
    },
  };
}

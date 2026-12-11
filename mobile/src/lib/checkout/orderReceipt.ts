import { WEBSITE_URL } from './site';
import { supabase } from '../supabase';

export async function readOrderReceipt(id: string, owner: string) {
  const {data}=await supabase.auth.getSession();
  if(!data.session || data.session.user.id!==owner)throw new Error('Sign in to confirm this order.');
  const response=await fetch(WEBSITE_URL+'/api/order-files-received',{
    method:'POST', headers:{'Content-Type':'application/json',Authorization:'Bearer '+data.session.access_token,Origin:WEBSITE_URL},
    body:JSON.stringify({id}),
  });
  if(!response.ok)throw new Error('Your order is saved. The shop could not confirm all the files yet.');
  const receipt=await response.json();
  if(receipt.id!==id || typeof receipt.received!=='boolean' || !Array.isArray(receipt.missing) || receipt.received!==(receipt.missing.length===0))throw new Error('The shop returned an incomplete receipt.');
  return receipt as {id:string;received:boolean;missing:string[]};
}
export async function confirmOrderFiles(id:string,owner:string){
  const receipt=await readOrderReceipt(id,owner);
  if(!receipt.received)throw new Error('The shop still needs files for this order. Open Your orders and tap Finish sending.');
}

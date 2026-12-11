import { rejectIfAbusive } from './_guard.mjs';
import { validId, videoAdmin } from './_r2.mjs';

export default async function handler(req,res){
  res.setHeader('Cache-Control','private, no-store');
  if(req.method!=='POST')return res.status(405).json({error:'POST required.'});
  if(rejectIfAbusive(req,res,{maxPerWindow:120}))return;
  const id=req.body?.id,token=/^Bearer (\S+)$/i.exec(req.headers.authorization??'')?.[1];
  if(!token)return res.status(401).json({error:'Please sign in.'});
  if(!validId.test(id))return res.status(400).json({error:'Invalid order.'});
  try{
    const db=videoAdmin();const {data,error}=await db.auth.getUser(token);
    if(error||!data.user)return res.status(401).json({error:'Please sign in again.'});
    const receipt = await db.rpc('order_file_receipt', { p_order_id: id, p_owner: data.user.id });
    if (receipt.error) throw receipt.error;
    if (receipt.data === null) return res.status(404).json({ error: 'Order not available.' });
    if (!Array.isArray(receipt.data)) throw new Error('No receipt available.');
    return res.status(200).json({id,received:receipt.data.length===0,missing:receipt.data});
  }catch{return res.status(503).json({error:'The shop could not confirm the files yet.'});}
}

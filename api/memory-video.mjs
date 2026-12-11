import { rejectIfAbusive } from './_guard.mjs';
import { clipTypes, r2Enabled, validCode, validId, videoAdmin, videoStore } from './_r2.mjs';

// Only transfer short-lived links here. Video bytes go straight to the private bucket.
export default async function handler(req, res) {
  res.setHeader('Cache-Control', 'private, no-store');
  if (req.method !== 'POST') return res.status(405).json({ error: 'POST required.' });
  if (rejectIfAbusive(req, res, { maxPerWindow: 240 })) return;
  if (!r2Enabled()) return res.status(503).json({ error: 'Video storage is not active.' });
  const token = /^Bearer (\S+)$/i.exec(req.headers.authorization ?? '')?.[1];
  if (!token) return res.status(401).json({ error: 'Please sign in.' });
  const { action, code, ext, bytes, replace, id } = req.body ?? {};
  try {
    const admin = videoAdmin();
    const auth = await admin.auth.getUser(token);
    const owner = auth.data?.user?.id;
    if (auth.error || !owner) return res.status(401).json({ error: 'Please sign in again.' });
    const partSize=8*1024*1024;
    if (['multipart-status','multipart-part','multipart-complete'].includes(action)) {
      const {uploadId,part}=req.body;
      if(!validId.test(id) || typeof uploadId!=='string'||uploadId.length>1024||!uploadId.length)return res.status(400).json({error:'Invalid upload session.'});
      const query=await admin.from('r2_memory_files').select('*').eq('id',id).eq('owner_id',owner).maybeSingle();
      if(query.error)throw query.error;
      const file=query.data;
      if(!file||file.state==='retired')return res.status(404).json({error:'Upload not available.'});
      const store=videoStore();
      async function acknowledge(){
        const done=await admin.rpc('finish_r2_memory',{p_owner:owner,p_id:id});
        if(done.error||!done.data)throw new Error('Could not confirm video.');
        return res.status(200).json({ready:true});
      }
      if(file.state==='ready' || action!=='multipart-part' && await store.matches(file)){
        if(file.state==='ready')return res.status(200).json({ready:await store.matches(file)});
        return acknowledge();
      }
      const count=Math.ceil(file.bytes/partSize);
      const expected=n=>Math.min(partSize,file.bytes-(n-1)*partSize);
      if(action==='multipart-part'){
        if(!Number.isInteger(part)||part<1||part>count)return res.status(400).json({error:'Invalid part.'});
        return res.status(200).json({url:await store.partUrl(file,uploadId,part,expected(part))});
      }
      const parts=await store.parts(file,uploadId);
      if(!parts)return res.status(410).json({error:'The storage session expired.'});
      if(parts.some(p=>p.number<1||p.number>count||expected(p.number)!==p.size)||new Set(parts.map(p=>p.number)).size!==parts.length)throw new Error('Part size mismatch.');
      if(action==='multipart-status')return res.status(200).json({parts:parts.map(p=>p.number)});
      if(parts.length!==count)return res.status(409).json({error:'Some parts are missing.'});
      await store.completeParts(file,uploadId,parts.sort((a,b)=>a.number-b.number));
      if(!await store.matches(file))throw new Error('Object size differs.');
      return acknowledge();
    }
    if (action === 'finish' && validId.test(id)) {
      const file = await admin.from('r2_memory_files').select('*').eq('id', id).eq('owner_id', owner).maybeSingle();
      if (file.error) throw file.error;
      if (!file.data || file.data.state === 'retired') return res.status(409).json({ error: 'Please retry this upload.' });
      if (!await videoStore().matches(file.data)) return res.status(409).json({ error: 'The uploaded video could not be verified.' });
      const done = await admin.rpc('finish_r2_memory', { p_owner: owner, p_id: id });
      if (done.error) throw done.error;
      if (!done.data) return res.status(409).json({ error: 'Please retry this upload.' });
      return res.status(200).json({ ready: true });
    }
    if (!validCode.test(code) || typeof code !== 'string' || (ext != null && !Object.hasOwn(clipTypes, ext))) {
      return res.status(400).json({ error: 'Invalid video.' });
    }
    if (action === 'exists') {
      let query = admin.from('r2_memory_files').select('*').eq('owner_id', owner).eq('code', code).eq('state', 'ready');
      if (ext) query = query.eq('ext', ext);
      const found = await query;
      if (found.error) throw found.error;
      for (const file of found.data) {
        if (await videoStore().matches(file)) return res.status(200).json({ exists: true });
      }
      return res.status(200).json({ exists: false });
    }
    if (!['upload','multipart-start'].includes(action) || !ext || !Number.isSafeInteger(bytes) || bytes < 1 || bytes > 200 * 1024 * 1024
        || typeof replace !== 'boolean') return res.status(400).json({ error: 'Invalid upload details.' });
    const store = videoStore();
    const reserved = await admin.rpc('reserve_r2_memory', {
      p_owner: owner, p_code: code, p_ext: ext, p_bytes: bytes, p_replace: replace,
    }).single();
    if (reserved.error?.code === 'P0001') return res.status(409).json({ error: 'This video could not be reserved.' });
    if (reserved.error || !reserved.data) throw new Error('Reservation failed.');
    const file = reserved.data;
    if (file.state === 'ready') {
      if (!await store.matches(file)) throw new Error('Missing stored video.');
      return res.status(200).json({ ready: true });
    }
    if(action==='multipart-start')return res.status(200).json({id:file.id,uploadId:await store.startParts(file)});
    return res.status(200).json({ id: file.id, url: await store.uploadUrl(file) });
  } catch {
    return res.status(503).json({ error: 'Video storage is temporarily unavailable. Please retry.' });
  }
}

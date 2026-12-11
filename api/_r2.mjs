import { AwsClient } from 'aws4fetch';
import { createClient } from '@supabase/supabase-js';

export const clipTypes = Object.freeze({
  mp4: 'video/mp4', mov: 'video/quicktime', webm: 'video/webm', m4v: 'video/x-m4v',
});
export const validCode = /^[a-z2-9]{4,32}$/;
export const validId = /^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i;
export const r2Enabled = () => process.env.MEMORY_R2_ENABLED === 'true';

export function videoAdmin() {
  return createClient(process.env.VITE_SUPABASE_URL, process.env.SUPABASE_SERVICE_ROLE_KEY,
    { auth: { persistSession: false, autoRefreshToken: false } });
}

export function videoStore(env = process.env) {
  const { R2_ACCOUNT_ID: account, R2_MEMORY_BUCKET: bucket, R2_ACCESS_KEY_ID: accessKeyId,
    R2_SECRET_ACCESS_KEY: secretAccessKey } = env;
  if (!/^[a-f0-9]{32}$/.test(account ?? '') || !/^[a-z0-9][a-z0-9-]{1,61}[a-z0-9]$/.test(bucket ?? '')
      || !accessKeyId || !secretAccessKey) throw new Error('Video storage is not configured.');
  const client = new AwsClient({ accessKeyId, secretAccessKey, region: 'auto', service: 's3', retries: 0 });
  const origin = `https://${account}.r2.cloudflarestorage.com`;
  function address(id) {
    if (!validId.test(id)) throw new Error('Invalid video identifier.');
    return new URL(`/${bucket}/clips/${id}`, origin);
  }
  async function sign(id, method, seconds, headers) {
    const url = address(id);
    url.searchParams.set('X-Amz-Expires', String(seconds));
    const signed = await client.sign(url, { method, headers, aws: { signQuery: true, allHeaders: true } });
    return signed.url;
  }
  return {
    origin,
    uploadUrl: (file) => sign(file.id, 'PUT', 900, {
      'Content-Type': clipTypes[file.ext], 'Content-Length': String(file.bytes), 'If-None-Match': '*',
    }),
    async startParts(file) {
      const url = address(file.id); url.searchParams.set('uploads','');
      const answer = await client.fetch(url, { method:'POST', headers:{'Content-Type':clipTypes[file.ext]} });
      const xml = await answer.text();
      const id = /<UploadId>([^<>]+)<\/UploadId>/.exec(xml)?.[1];
      if (!answer.ok || !id) throw new Error('Could not create multipart upload.');
      return id;
    },
    async parts(file, uploadId) {
      const url=address(file.id); url.searchParams.set('uploadId',uploadId);
      const answer=await client.fetch(url); if(answer.status===404)return null;
      if(!answer.ok)throw new Error('Could not read confirmed parts.');
      const xml=await answer.text();
      if(!xml.includes('ListPartsResult') || xml.includes('<IsTruncated>true'))throw new Error('Incomplete part receipt.');
      return [...xml.matchAll(/<Part>([\s\S]*?)<\/Part>/g)].map(([,part])=>{
        const number=Number(/<PartNumber>(\d+)<\/PartNumber>/.exec(part)?.[1]);
        const size=Number(/<Size>(\d+)<\/Size>/.exec(part)?.[1]);
        const etag=/<ETag>([^<>]+)<\/ETag>/.exec(part)?.[1]?.replace(/&quot;/g,'"').replace(/^"|"$/g,'');
        if(!Number.isSafeInteger(number)||!Number.isSafeInteger(size)||!etag||!(/^[0-9a-f]+(?:-\d+)?$/i.test(etag)))throw new Error('Invalid part receipt.');
        return {number,size,etag};
      });
    },
    async partUrl(file,uploadId,number,bytes) {
      const url=address(file.id);
      url.searchParams.set('uploadId',uploadId);url.searchParams.set('partNumber',String(number));url.searchParams.set('X-Amz-Expires','900');
      return (await client.sign(url,{method:'PUT',headers:{'Content-Length':String(bytes)},aws:{signQuery:true,allHeaders:true}})).url;
    },
    async completeParts(file,uploadId,parts) {
      const url=address(file.id);url.searchParams.set('uploadId',uploadId);
      const body='<CompleteMultipartUpload>'+parts.map(p=>'<Part><PartNumber>'+p.number+'</PartNumber><ETag>"'+p.etag+'"</ETag></Part>').join('')+'</CompleteMultipartUpload>';
      const answer=await client.fetch(url,{method:'POST',headers:{'Content-Type':'application/xml','If-None-Match':'*'},body});
      const xml=await answer.text();
      if(!answer.ok || !xml.includes('CompleteMultipartUploadResult')) {
        if(!await this.matches(file))throw new Error('Object assembly failed.');
      }
    },
    playUrl: (id, seconds) => sign(id, 'GET', seconds),
    async matches(file) {
      const result = await client.fetch(address(file.id), { method: 'HEAD' });
      if (result.status === 404) return false;
      if (!result.ok) throw new Error('Video storage could not verify the upload.');
      return result.headers.get('content-length') === String(file.bytes)
        && result.headers.get('content-type') === clipTypes[file.ext];
    },
    async remove(id) {
      const result = await client.fetch(address(id), { method: 'DELETE' });
      if (!result.ok && result.status !== 404) throw new Error('Could not remove a retired video.');
    },
  };
}

export async function cleanR2(admin, deadline) {
  const { data, error } = await admin.rpc('r2_cleanup_batch');
  if (error) throw new Error('Could not list retired video files.');
  const store = videoStore();
  for (const id of data ?? []) {
    if (Date.now() >= deadline) break;
    await store.remove(id);
    const deleted = await admin.rpc('finish_r2_removal', { p_id: id });
    if (deleted.error) throw new Error('Could not record video removal.');
  }
}

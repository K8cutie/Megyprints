/** Resumable object transfers. Only a server acknowledgement advances the displayed offset. */
export interface TransferFile { size: number; read(offset: number, length: number): Promise<Uint8Array<ArrayBuffer>> }
export interface TransferStore { get(): Promise<string | null>; put(session: string): Promise<void> }
export interface TransferProgress { acknowledged: number; total: number; waiting: boolean }
type Progress = (value: TransferProgress) => void;
export const TUS_CHUNK = 6 * 1024 * 1024;
export const R2_CHUNK = 8 * 1024 * 1024;
export class TransferError extends Error {
  constructor(message: string, readonly status: number) { super(message); }
}
async function checked(url: string, init: RequestInit) {
  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), 120000);
  try {
    const result = await fetch(url, { ...init, signal: controller.signal, redirect: 'error' });
    if (!result.ok) throw new TransferError('File transfer returned ' + result.status, result.status);
    return result;
  } finally { clearTimeout(timeout); }
}
const temporary = (error: unknown) => !(error instanceof TransferError) || [408,409,423,425,429].includes(error.status) || error.status >= 500;
async function recover(run: () => Promise<void>, waiting: () => void, wait = (ms: number) => new Promise<void>(resolve => setTimeout(resolve, ms))) {
  for (let attempt = 0; ; attempt++) {
    try { await run(); return; }
    catch (error) {
      if (!temporary(error)) throw error;
      waiting(); await wait(Math.min(30000, 1000 * 2 ** Math.min(attempt, 5)));
    }
  }
}
function offset(raw: string | null, total: number) {
  if (raw === null || !/^\d+$/.test(raw) || !Number.isSafeInteger(Number(raw)) || Number(raw) > total) throw new TransferError('Storage returned an invalid transfer offset.', 422);
  return Number(raw);
}
type TusOptions = { alreadyReceived?: () => Promise<boolean>; file: TransferFile; store: TransferStore; endpoint: string; auth: () => Promise<Record<string, string>>; metadata: string; progress: Progress; wait?: (ms: number) => Promise<void> };
export async function sendTus(o: TusOptions) {
  let confirmed = 0;
  const report = (waiting: boolean) => o.progress({ acknowledged: confirmed, total: o.file.size, waiting });
  const sameOrigin = (location: string) => {
    const url = new URL(location, o.endpoint);
    if (url.origin !== new URL(o.endpoint).origin) throw new TransferError('Unexpected upload server.', 422);
    return url.toString();
  };
  await recover(async () => {
    const headers = { ...await o.auth(), 'Tus-Resumable': '1.0.0' };
    let session = await o.store.get();
    if (session) {
      try {
        const response = await checked(sameOrigin(session), { method: 'HEAD', headers });
        if (offset(response.headers.get('Upload-Length'),o.file.size) !== o.file.size) throw new TransferError('The prepared file changed.',422);
        confirmed = offset(response.headers.get('Upload-Offset'),o.file.size);
      } catch (e) {
        if (!(e instanceof TransferError) || ![404,410].includes(e.status)) throw e;
        if (await o.alreadyReceived?.()) { confirmed=o.file.size;report(false);return; }
        session = null; confirmed = 0;
      }
    }
    if (!session) {
      let response:Response;
      try { response=await checked(o.endpoint, { method: 'POST', headers: { ...headers, 'Upload-Length': String(o.file.size), 'Upload-Metadata': o.metadata } }); }
      catch(error){
        if(error instanceof TransferError && error.status===409 && await o.alreadyReceived?.()){confirmed=o.file.size;report(false);return;}
        throw error;
      }
      const location = response.headers.get('Location');
      if (!location) throw new TransferError('Missing upload session.',422);
      session = sameOrigin(location); await o.store.put(session);
    }
    report(false);
    while (confirmed < o.file.size) {
      const end = Math.min(o.file.size, confirmed + TUS_CHUNK);
      const bytes = await o.file.read(confirmed, end-confirmed);
      if (bytes.byteLength !== end-confirmed) throw new TransferError('The prepared file is incomplete.',422);
      const response = await checked(sameOrigin(session),{method:'PATCH',headers:{...await o.auth(),'Tus-Resumable':'1.0.0','Upload-Offset':String(confirmed),'Content-Type':'application/offset+octet-stream'},body:bytes.buffer.slice(bytes.byteOffset,bytes.byteOffset+bytes.byteLength)});
      const received = offset(response.headers.get('Upload-Offset'),o.file.size);
      if (received !== end) throw new TransferError('Storage has a different offset.',409);
      confirmed=received;report(false);
    }
  }, () => report(true), o.wait);
}
export type MultipartReply = { id?: string; uploadId?: string; ready?: boolean; parts?: number[]; url?: string };
type MultipartOptions = { file: TransferFile; store: TransferStore; call: (fields: Record<string,unknown>)=>Promise<MultipartReply>; meta: Record<string,unknown>; progress: Progress; wait?: (ms: number)=>Promise<void> };
export async function sendMultipart(o: MultipartOptions) {
  let confirmed = 0;
  const report = (waiting: boolean) => o.progress({ acknowledged:confirmed,total:o.file.size,waiting });
  await recover(async () => {
    const saved=await o.store.get();
    let session: MultipartReply = saved ? JSON.parse(saved) : {};
    if (!session.id || !session.uploadId) {
      session=await o.call({action:'multipart-start',...o.meta,bytes:o.file.size});
      if (!session.ready && (!session.id || !session.uploadId)) throw new TransferError('Missing video upload session.',422);
      await o.store.put(JSON.stringify(session));
    }
    const id={id:session.id,uploadId:session.uploadId};
    let status: MultipartReply;
    try { status=session.ready ? session : await o.call({action:'multipart-status',...id}); }
    catch(e){if(e instanceof TransferError && e.status===410){await o.store.put('');throw new TransferError('Video session expired.',409);}throw e;}
    if (status.ready) { confirmed=o.file.size;report(false);return; }
    if (!Array.isArray(status.parts)) throw new TransferError('Invalid video part receipt.',422);
    const received=new Set(status.parts),count=Math.ceil(o.file.size/R2_CHUNK);
    const length=(n:number)=>Math.min(R2_CHUNK,o.file.size-(n-1)*R2_CHUNK);
    confirmed=0;
    for(let n=1;n<=count;n++) if(received.has(n))confirmed+=length(n);
    report(false);
    for(let n=1;n<=count;n++){
      if(received.has(n))continue;
      const {url}=await o.call({action:'multipart-part',...id,part:n});
      if(!url)throw new TransferError('Missing video upload address.',422);
      const bytes=await o.file.read((n-1)*R2_CHUNK,length(n));
      if(bytes.byteLength!==length(n))throw new TransferError('Incomplete prepared video.',422);
      await checked(url,{method:'PUT',body:bytes.buffer.slice(bytes.byteOffset,bytes.byteOffset+bytes.byteLength)});
      confirmed+=length(n);report(false);
    }
    if(!(await o.call({action:'multipart-complete',...id})).ready)throw new TransferError('The shop has not confirmed the video.',503);
  },()=>report(true),o.wait);
}

export const PDF_BUCKET='outreach-pdfs';
export const PDF_LIMIT=5*1024*1024;
export const PDF_TOTAL_LIMIT=10*1024*1024;
export const PDF_COUNT_LIMIT=3;
export const UUID=/^[a-f0-9]{8}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{12}$/i;

export function validatePdf(name, bytes) {
  if(typeof name!=='string' || name.length>160 || !/\.pdf$/i.test(name) || /[\x00-\x1f\x7f/\\]/.test(name)) throw Error('Choose a PDF with a filename of up to 160 characters.');
  if(!(bytes instanceof Uint8Array) || bytes.length<10 || bytes.length>PDF_LIMIT) throw Error('Each PDF must be no larger than 5 MB.');
  if(new TextDecoder().decode(bytes.slice(0,5))!=='%PDF-' || !new TextDecoder().decode(bytes.slice(-2048)).includes('%%EOF')) throw Error('The file does not appear to be a complete PDF.');
}
export async function pdfHash(bytes) {
  return Array.from(new Uint8Array(await crypto.subtle.digest('SHA-256',bytes)),b=>b.toString(16).padStart(2,'0')).join('');
}
export function toBase64(bytes) {
  let binary='';
  for(let i=0;i<bytes.length;i+=32768) binary+=String.fromCharCode(...bytes.subarray(i,i+32768));
  return btoa(binary);
}
export async function loadCampaignAttachments(admin, job) {
  const files=job.payload?.attachments;
  if(files == null) return [];
  if(!Array.isArray(files) || files.length>PDF_COUNT_LIMIT) throw Error('Invalid PDF attachment selection.');
  if(!files.length) return [];
  if(new Set(files.map(f=>f.id)).size!==files.length || files.some(f=>!UUID.test(f.id))) throw Error('Invalid PDF attachment selection.');
  const {data:rows,error}=await admin.from('outreach_attachments').select('*').eq('owner_id',job.owner_id).in('id',files.map(f=>f.id));
  if(error || rows?.length!==files.length) throw Error('Selected PDF is unavailable.');
  const total=rows.reduce((sum,f)=>sum+Number(f.bytes),0);
  if(total>PDF_TOTAL_LIMIT) throw Error('PDF attachments exceed 10 MB.');
  const output=[];
  for(const selected of files) {
    const row=rows.find(f=>f.id===selected.id);
    if(row.sha256!==selected.sha256 || row.name!==selected.name || row.bytes!==selected.bytes || row.bytes>PDF_LIMIT) throw Error('Selected PDF version changed.');
    const {data,error}=await admin.storage.from(PDF_BUCKET).download(row.storage_path);
    if(error || !data) throw Error('Selected PDF could not be loaded.');
    const bytes=new Uint8Array(await data.arrayBuffer());
    validatePdf(row.name,bytes);
    if(bytes.length!==row.bytes || await pdfHash(bytes)!==row.sha256) throw Error('Selected PDF could not be verified.');
    output.push({name:row.name,content:toBase64(bytes)});
  }
  return output;
}

import {reviewEntry} from './review-scan.js?v=e84d5aabc741f1'

// studio-archive.json is an optional presentation layer. The project index is
// the only source of file identities, permissions, paths and render metadata.
const manifest='studio-archive.json'
const maxBytes=128*1024
const record=v=>v!==null&&typeof v==='object'&&!Array.isArray(v)
function plain(value,limit){
 if(typeof value!=='string'||/[<>\x00-\x1f\x7f-\x9f\u202a-\u202e\u2066-\u2069\p{Cs}]/u.test(value))return
 const text=value.trim()
 if(text&&[...text].length<=limit)return text
}

export async function applyTitles(project){
 const source=project.files.find(f=>f.path===manifest)
 if(!source||!Number.isSafeInteger(source.size)||source.size<1||source.size>maxBytes)return project
 try{
  const handle=await project.directory.getFileHandle(manifest,{create:false})
  if(!reviewEntry(handle,[],manifest)||handle.kind!=='file')return project
  const file=await handle.getFile()
  if(file.size!==source.size||file.lastModified!==source.modified)return project
  const bytes=await file.arrayBuffer()
  if(bytes.byteLength!==source.size)return project
  const data=JSON.parse(new TextDecoder('utf-8',{fatal:true}).decode(bytes))
  if(data?.schema!=='roccia.archive-titles/1')return project
  const files=data.files===undefined?{}:data.files
  if(!record(files)||Object.keys(files).length>512)return project
  const name=plain(data.title,120)
  if(name)project.title=name
  for(const entry of project.files){
   if(entry===source||!Object.hasOwn(files,entry.path))continue
   const label=files[entry.path]
   if(!record(label))continue
   const title=plain(label.title,120),description=plain(label.description,320)
   if(title)entry.title=title
   if(description)entry.description=description
  }
 }catch{
  // An incomplete write or unavailable annotation must not hide a preview.
 }
 return project
}

// Geometry review only: glTF 2.0 GLB or embedded data buffers. No fetch, texture
// decoding, scripts, skeleton animation, materials beyond base RGB or mesh codecs.
// Morph samples stay on the same triangles across expressions.
const MB = 1024 * 1024
const bad = (code='INVALID') => { throw Object.assign(new Error('GLTF_'+code),{code}) }
const check = (v,code) => { if (!v) bad(code) }
const index = n => Number.isSafeInteger(n) && n >= 0
function get(a,i) {
  check(Array.isArray(a) && index(i) && i < a.length && a[i] != null)
  return a[i]
}
function vec(v,n) {
  check(Array.isArray(v) && v.length===n && v.every(Number.isFinite))
  return v
}
const label = (v,d) => typeof v==='string' && v.trim() && !/[\x00-\x1f<>]/.test(v) ? v.trim().slice(0,96) : d
const identity=[1,0,0,0,0,1,0,0,0,0,1,0,0,0,0,1]
function local(node) {
  if(node.matrix){
    check(!node.rotation && !node.scale && !node.translation)
    const m=vec(node.matrix,16)
    check(!m[3] && !m[7] && !m[11] && m[15]===1)
    return m
  }
  const [a,b,c]=vec(node.scale??[1,1,1],3)
  const [u,v,t]=vec(node.translation??[0,0,0],3)
  const [x,y,z,w]=vec(node.rotation??[0,0,0,1],4)
  check(Math.abs(Math.hypot(x,y,z,w)-1)<.001)
  return [
    a*(1-2*(y*y+z*z)),a*2*(x*y+z*w),a*2*(x*z-y*w),0,
    b*2*(x*y-z*w),b*(1-2*(x*x+z*z)),b*2*(y*z+x*w),0,
    c*2*(x*z+y*w),c*2*(y*z-x*w),c*(1-2*(x*x+y*y)),0,
    u,v,t,1
  ]
}
function product(a,b) {
  return b.map((_,i)=>{
    const row=i%4, col=i-row
    const v=a[row]*b[col]+a[row+4]*b[col+1]+a[row+8]*b[col+2]+a[row+12]*b[col+3]
    check(Number.isFinite(v))
    return v
  })
}
function parse(bytes) {
  const view=new DataView(bytes.buffer,bytes.byteOffset,bytes.byteLength)
  const word=i=>view.getUint32(i,true)
  let json=bytes,bin
  if(bytes.length>=4 && word(0)===0x46546c67) {
    check(bytes.length>=20 && word(4)===2 && word(8)===bytes.length)
    let off=12
    while(off<bytes.length) {
      check(off+8<=bytes.length)
      const n=word(off),kind=word(off+4)
      check(n%4===0 && off+n+8<=bytes.length)
      const chunk=bytes.subarray(off+8,off+n+8)
      if(off===12) { check(kind===0x4e4f534a);json=chunk }
      else if(kind===0x004e4942){ check(!bin);bin=chunk }
      else check(kind!==0x4e4f534a)
      off+=n+8
    }
    check(json.length<=12*MB,'LIMIT')
  }
  const doc=JSON.parse(new TextDecoder('utf-8',{fatal:true}).decode(json))
  check(doc?.asset?.version==='2.0' && Array.isArray(doc.buffers) && doc.buffers.length<=128)
  let total=0
  const buffers=doc.buffers.map(({uri,byteLength:n},i)=>{
    check(index(n) && n>0 && (total+=n)<=64*MB,'LIMIT')
    if(i===0 && uri===undefined && bin) {
      check(bin.length>=n && bin.length<=n+3)
      return bin.subarray(0,n)
    }
    check(typeof uri==='string' && /^data:application\/(octet-stream|gltf-buffer);base64,/i.test(uri),'EXTERNAL')
    const decoded=atob(uri.slice(uri.indexOf(',')+1))
    check(decoded.length===n)
    return Uint8Array.from(decoded,c=>c.charCodeAt(0))
  })
  return {doc,buffers}
}

const formats=new Map([[5121,[1,'getUint8',255]],[5123,[2,'getUint16',65535]],
  [5125,[4,'getUint32',4294967295]],[5126,[4,'getFloat32',1]]])
function reader(doc,buffers) {
  const cache=new Map()
  let sparseCount=0
  function raw(ref,offset,n,type,width,packed=false) {
    const v=get(doc.bufferViews,ref)
    check(!v.extensions?.EXT_meshopt_compression,'CODEC')
    const buf=get(buffers,v.buffer)
    const [step,method]=formats.get(type)
    const start=v.byteOffset??0,stride=v.byteStride??step*width
    check(index(start) && index(v.byteLength) && start+v.byteLength<=buf.length)
    check(index(offset) && (start+offset)%step===0 && index(stride) && stride>=step*width &&
      stride<=252 && stride%step===0 && (!packed || v.byteStride===undefined))
    check(offset+(n-1)*stride+step*width<=v.byteLength)
    const data=new DataView(buf.buffer,buf.byteOffset+start,v.byteLength)
    return (i,c)=>data[method](offset+stride*i+c*step,true)
  }
  return (ref,role)=>{
    const key=role+':'+ref
    check(index(ref))
    if(cache.has(key))return cache.get(key)
    const a=get(doc.accessors,ref),n=a.count,type=a.componentType
    check(index(n) && n>0 && n<=3000000,'LIMIT')
    const width=role==='index'?1:role==='rgb' && a.type==='VEC4'?4:3
    check(a.type===(width===1?'SCALAR':'VEC'+width) && formats.has(type))
    if(role==='index')check(type!==5126 && !a.normalized)
    else check(type===5126 ? !a.normalized : role==='rgb' && type!==5125 && a.normalized===true,'FORMAT')
    const base=a.bufferView===undefined ? ()=>0 : raw(a.bufferView,a.byteOffset??0,n,type,width)
    const div=a.normalized ? formats.get(type)[2] : 1
    let extra,lookup
    if(a.sparse) {
      const {count,indices,values}=a.sparse
      check(index(count) && count>0 && count<=n && (sparseCount+=count)<=500000,'LIMIT')
      check([5121,5123,5125].includes(indices.componentType))
      const read=raw(indices.bufferView,indices.byteOffset??0,count,indices.componentType,1,true)
      extra=raw(values.bufferView,values.byteOffset??0,count,type,width,true)
      lookup=new Map()
      for(let j=0,last=-1;j<count;j++){
        const i=read(j,0);check(i>last && i<n);last=i;lookup.set(i,j)
      }
    }
    const result={n,at(i,c=0){
      check(index(i) && i<n)
      const j=lookup?.get(i)
      const v=(j===undefined ? base(i,c) : extra(j,c))/div
      check(Number.isFinite(v))
      return v
    }}
    cache.set(key,result)
    return result
  }
}

function primitives(doc,read) {
  const batches=[], expressions=[], parts={}
  const nodes=doc.nodes??[],children=new Set(),visited=new Set()
  check(Array.isArray(nodes) && nodes.length<=16384,'LIMIT')
  for(const node of nodes)for(const child of node.children??[])children.add(child)
  const roots=doc.scenes?.length?get(doc.scenes,doc.scene??0).nodes??[]:nodes.map((_,i)=>i).filter(i=>!children.has(i))
  let triangles=0,vertices=0,work=0,skinned=false
  function visit(i,parent,depth) {
    check(depth<=96 && !visited.has(i),'TREE')
    visited.add(i)
    const node=get(nodes,i),m=product(parent,local(node))
    if(node.skin!==undefined)skinned=true
    if(node.mesh!==undefined){
      const mesh=get(doc.meshes,node.mesh)
      check(Array.isArray(mesh.primitives))
      for(const prim of mesh.primitives){
        check(!prim.extensions?.KHR_draco_mesh_compression && !node.extensions?.EXT_mesh_gpu_instancing,'CODEC')
        const mode=prim.mode??4
        check([0,4,5,6].includes(mode),'MODE')
        const pos=read(prim.attributes.POSITION,'xyz')
        const rgb=prim.attributes.COLOR_0===undefined?null:read(prim.attributes.COLOR_0,'rgb')
        const idx=prim.indices===undefined?null:read(prim.indices,'index')
        const n=idx?.n??pos.n,faces=mode===0?n:mode===4?n/3:n-2
        check(index(faces)&&faces>0&&(!rgb||rgb.n===pos.n))
        check((triangles+=faces)<=1000000 && (vertices+=pos.n)<=2000000 && batches.length<2048,'LIMIT')
        const part=batches.length
        parts[part]=label(node.name,label(mesh.name,'#'+(part+1)))
        const material=prim.material===undefined?{}:get(doc.materials,prim.material)
        const tint=vec(material.pbrMetallicRoughness?.baseColorFactor??[1,1,1,1],4)
        const morphs=[]
        check((prim.targets?.length??0)<=256,'LIMIT')
        for(const [j,target] of (prim.targets??[]).entries())if(target.POSITION!==undefined){
          const delta=read(target.POSITION,'xyz')
          check(delta.n===pos.n)
          const name=label(mesh.extras?.targetNames?.[j],'Morph '+(j+1))
          let id=expressions.indexOf(name)
          if(id<0){check(expressions.length<256,'LIMIT');id=expressions.push(name)-1}
          const weight=(node.weights??mesh.weights)?.[j]??0
          check(Number.isFinite(weight))
          morphs.push({id,weight,delta})
        }
        const rest=morphs.filter(x=>x.weight!==0)
        check((work+=faces*(rest.length+1))<=3000000,'LIMIT')
        function xyz(k,axis,id=-1,weight=0) {
          let v=pos.at(k,axis)
          for(const d of rest)if(d.id!==id)v+=d.weight*d.delta.at(k,axis)
          if(id>=0){const d=morphs.find(d=>d.id===id);if(d)v+=weight*d.delta.at(k,axis)}
          return v
        }
        function vertex(k,id=-1,weight=0) {
          const x=xyz(k,0,id,weight),y=xyz(k,1,id,weight),z=xyz(k,2,id,weight)
          const p=[m[0]*x+m[4]*y+m[8]*z+m[12],m[1]*x+m[5]*y+m[9]*z+m[13],m[2]*x+m[6]*y+m[10]*z+m[14]]
          check(p.every(Number.isFinite))
          return p
        }
        function face(f) {
          const a=mode===4?f*3:f
          const ids=mode===0?[f,f,f]:mode===6?[0,f+1,f+2]:[a,a+1,a+2]
          return idx?ids.map(k=>idx.at(k)):ids
        }
        batches.push({part,mode,faces,face,vertex,rgb,tint})
      }
    }
    for(const child of node.children??[])visit(child,m,depth+1)
  }
  for(const i of roots)visit(i,identity,0)
  check(batches.length,'EMPTY')
  return {batches,parts,expressions,vertices,skinned}
}
function area(a,b,c) {
  const x=b[0]-a[0],y=b[1]-a[1],z=b[2]-a[2]
  const u=c[0]-a[0],v=c[1]-a[1],w=c[2]-a[2]
  return Math.hypot(y*w-z*v,z*u-x*w,x*v-y*u)*.5
}
function srgb(v) {
  const c=Math.max(0,Math.min(1,v))
  return Math.round(255*(c<=.0031308?12.92*c:1.055*c**(1/2.4)-.055)).toString(16).padStart(2,'0')
}
function samples(batches,limit) {
  let total=0,seed=113
  const rand=()=>((seed=seed*16807%2147483647)/2147483647)
  const rows=[]
  for(const b of batches){
    b.cdf=new Float64Array(b.faces)
    let sum=0
    for(let j=0;j<b.faces;j++){
      const [a,c,d]=b.face(j)
      sum+=b.mode===0?(b.vertex(a),1):area(b.vertex(a),b.vertex(c),b.vertex(d))
      b.cdf[j]=sum
    }
    check(Number.isFinite(sum))
    if(!sum){for(let j=0;j<b.faces;j++)b.cdf[j]=j+1;sum=b.faces}
    total+=sum;b.weight=sum
  }
  check(Number.isFinite(total))
  let cumulative=0,allocated=0
  const reserve=batches.length<=limit?1:0
  for(const b of batches){
    cumulative+=b.weight
    const until=Math.round((limit-reserve*batches.length)*(cumulative/total))
    const n=b.mode===0?Math.min(b.faces,until-allocated+reserve):until-allocated+reserve
    allocated=until
    for(let j=0,k=0;j<n;j++){
      const value=b.weight*((j+.5)/n)
      while(k+1<b.faces && b.cdf[k]<=value)k++
      const ids=b.face(k)
      const u=Math.sqrt(rand()),v=rand()
      const weights=[1-u,u*(1-v),u*v]
      const color='#'+[0,1,2].map(c=>srgb(b.tint[c]*(b.rgb?
        ids.reduce((s,id,t)=>s+weights[t]*b.rgb.at(id,c),0):1))).join('')
      rows.push({b,ids,weights,color})
    }
    delete b.cdf
  }
  return rows
}

export async function glb(file,limit=12000) {
  check(index(file?.size) && file.size>0 && file.size<=64*MB && index(limit) && limit>0 && limit<=60000,'LIMIT')
  const {doc,buffers}=parse(new Uint8Array(await file.arrayBuffer()))
  const {batches,parts,expressions,vertices,skinned}=primitives(doc,reader(doc,buffers))
  const rows=samples(batches,limit)
  function materialize(id,weight) {
    const points=rows.map(({b,ids,weights,color})=>{
      const a=b.vertex(ids[0],id,weight),c=b.vertex(ids[1],id,weight),d=b.vertex(ids[2],id,weight)
      const p=i=>a[i]*weights[0]+c[i]*weights[1]+d[i]*weights[2]
      return {x:p(0),y:p(1),z:p(2),part:b.part,color}
    })
    return {points,count:points.length}
  }
  return {...materialize(-1,0),vertices,parts,expressions,skinned,
    pose(id,weight=1) {
      check(index(id)&&id<expressions.length && Number.isFinite(weight)&&weight>=0&&weight<=1,'POSE')
      return materialize(id,weight)
    }}
}

// Read-only local sampler. No sidecars, material libraries, URLs or project code.
import { t } from './lingua.js';

const MAX_BYTES = 32 * 1024 * 1024;
const MAX_VERTICES = 1_500_000, MAX_FACES = 750_000;
const FALLBACK = 0xfff3c4;
function check(ok) {
  if (!ok) throw new Error(t('Modello incompleto o formato non supportato.', 'Incomplete or unsupported model.'));
}
function bound(ok) {
  if (!ok) throw new RangeError(t('Modello oltre i limiti di anteprima.', 'Model exceeds preview limits.'));
}
function numeric(s) {
  check(typeof s === 'string' && s.length <= 64 && /^[+-]?(?:\d+\.?\d*|\.\d+)(?:[eE][+-]?\d+)?$/.test(s));
  const n = Number(s);
  check(Number.isFinite(n));
  return n;
}
function rgb(r, g, b, max = 255) {
  const byte = n => { check(n >= 0 && n <= max); return Math.round(n * 255 / max); };
  return byte(r) * 65536 + byte(g) * 256 + byte(b);
}
const hex = n => '#' + n.toString(16).padStart(6, '0');
const decoder = new TextDecoder('utf-8', { fatal: true });
function* lines(bytes) {
  const text = decoder.decode(bytes);
  let i = 0;
  while (i < text.length) {
    const next = text.indexOf('\n', i), end = next < 0 ? text.length : next;
    bound(end - i < 65536);
    const line = text.slice(i, end).trim();
    if (line) yield line;
    i = end + 1;
  }
}

// Chunked numeric tables keep memory bounded even for binary STL and PLY.
function table(width, max) {
  const pages = [];
  let length = 0;
  return {
    get length() { return length; },
    add(...values) {
      bound(length < max);
      if (!(length % 2048)) pages.push(new Float64Array(2048 * width));
      pages[length >> 11].set(values, (length % 2048) * width);
      return length++;
    },
    at(i, col) { return pages[i >> 11][(i % 2048) * width + col]; }
  };
}

function mesh() {
  const v = table(5, MAX_VERTICES), f = table(6, MAX_FACES);
  const names = new Map(), titles = [], first = new Map();
  let total = 0;
  function part(raw = '') {
    const name = raw.replace(/[\x00-\x1f\x7f]/g, '').trim().slice(0, 100) || t('Modello', 'Model');
    if (!names.has(name)) {
      bound(names.size < 4096);
      names.set(name, titles.length); titles.push(name);
    }
    return names.get(name);
  }
  function vertex(x, y, z, id, color = FALLBACK) {
    check(Math.max(Math.abs(x), Math.abs(y), Math.abs(z)) <= 1e30);
    return v.add(x, y, z, id, color);
  }
  function polygon(indices, id, color = -1) {
    check(indices.length >= 3);
    bound(indices.length <= 4096);
    for (const i of indices) check(Number.isInteger(i) && i >= 0 && i < v.length);
    // Fan triangulation for simple convex polygons, as in common OBJ/PLY exports.
    const a = indices[0];
    for (let k = 2; k < indices.length; k++) {
      const b = indices[k - 1], c = indices[k];
      const dx = v.at(b,0)-v.at(a,0), dy = v.at(b,1)-v.at(a,1), dz = v.at(b,2)-v.at(a,2);
      const ex = v.at(c,0)-v.at(a,0), ey = v.at(c,1)-v.at(a,1), ez = v.at(c,2)-v.at(a,2);
      const area = Math.hypot(dy*ez-dz*ey, dz*ex-dx*ez, dx*ey-dy*ex);
      if (!area) continue;
      const group = id ?? v.at(a,3);
      if (!first.has(group)) first.set(group, f.length);
      total += area;
      f.add(a,b,c,group,total,color);
    }
  }
  function sample(limit) {
    check(v.length);
    const points = [], parts = {};
    if (!f.length) {
      const n = Math.min(v.length, limit);
      for (let k=0; k<n; k++) {
        const i = Math.floor(k * v.length / n), id = v.at(i,3);
        parts[id] = titles[id];
        points.push({x:v.at(i,0), y:v.at(i,1), z:v.at(i,2), part:id, color:hex(v.at(i,4))});
      }
    } else {
      // Stratified area samples, plus one representative for each small part.
      const anchors = first.size <= limit ? [...first.values()] : [];
      let j = 0;
      for (let k=0; k<limit; k++) {
        const target = total * (k + .5) / Math.max(1, limit - anchors.length);
        if (k < limit - anchors.length) {
          while (j + 1 < f.length && target > f.at(j,4)) j++;
        }
        const i = k < limit - anchors.length ? j : anchors[k - limit + anchors.length];
        const a=f.at(i,0), b=f.at(i,1), c=f.at(i,2), id=f.at(i,3);
        const u=Math.sqrt(((k+.5)*.7548776662466927)%1), w=((k+.5)*.5698402909980532)%1;
        const mix = (x,y,z) => (1-u)*x + u*((1-w)*y+w*z);
        const coord = col => mix(v.at(a,col),v.at(b,col),v.at(c,col));
        const channel = shift => Math.min(255, mix((v.at(a,4)>>shift)&255,(v.at(b,4)>>shift)&255,(v.at(c,4)>>shift)&255));
        const color = f.at(i,5) >= 0 ? f.at(i,5) : rgb(channel(16),channel(8),channel(0));
        parts[id] = titles[id];
        points.push({x:coord(0), y:coord(1), z:coord(2), part:id, color:hex(color)});
      }
    }
    return {points, count:v.length, sourceVertices:v.length, surface:!!f.length, parts};
  }
  return {part,vertex,polygon,sample,get length(){return v.length;}};
}

function obj(bytes, m) {
  let group=m.part();
  for (const original of lines(bytes)) {
    const line=original.split('#',1)[0].trim();
    if (!line) continue;
    const [key,...values]=line.split(/\s+/);
    if (key==='o'||key==='g') group=m.part(values.join(' '));
    if (key==='v') {
      check([3,4,6,7].includes(values.length));
      const [x,y,z,...extra]=values.map(numeric);
      const color=extra.length>=3 ? rgb(extra[0],extra[1],extra[2],Math.max(...extra.slice(0,3))<=1 ? 1 : 255) : undefined;
      m.vertex(x,y,z,group,color);
    }
    if (key==='f') {
      m.polygon(values.map(ref=>{
        check(/^[+-]?\d+(?:\/[+-]?\d*)?(?:\/[+-]?\d+)?$/.test(ref));
        const n=Number(ref.split('/',1)[0]);
        return n<0?m.length+n:n-1;
      }),group);
    }
  }
}

function stl(bytes,m) {
  const view=new DataView(bytes.buffer,bytes.byteOffset,bytes.byteLength);
  const n=bytes.length>=84 ? view.getUint32(80,true) : 0;
  if (n && bytes.length===84+50*n) {
    bound(3*n<=MAX_VERTICES);
    const head=new TextDecoder('latin1').decode(bytes.subarray(0,80));
    const marker=head.indexOf('COLOR=');
    const magics=marker>=0 && marker<=70;
    const material=magics?rgb(bytes[marker+6],bytes[marker+7],bytes[marker+8]):FALLBACK;
    const group=m.part();
    for(let i=0; i<n; i++) {
      const offset=84+50*i, code=view.getUint16(offset+48,true);
      const lo=code&31, mid=(code>>5)&31, hi=(code>>10)&31;
      const color=magics ? (code&32768 ? material : rgb(lo,mid,hi,31)) :
        (code&32768 ? rgb(hi,mid,lo,31) : FALLBACK);
      const indices=[];
      for(let j=offset+12; j<offset+48; j+=12) {
        indices.push(m.vertex(view.getFloat32(j,true),view.getFloat32(j+4,true),view.getFloat32(j+8,true),group,color));
      }
      m.polygon(indices,group,color);
    }
    return;
  }
  const iter=lines(bytes);
  function take(pattern) {
    const line=iter.next().value;
    check(line && pattern.test(line));
    return line.split(/\s+/).slice(1);
  }
  let group=null;
  for (const line of iter) {
    if (/^solid(?:\s|$)/i.test(line)) {
      check(group===null);
      group=m.part(line.slice(5));
    } else if (/^endsolid(?:\s|$)/i.test(line)) {
      check(group!==null); group=null;
    } else {
      check(group!==null && /^facet\s+normal\s/i.test(line));
      take(/^outer\s+loop$/i);
      const indices=[];
      for(let i=0;i<3;i++) {
        const xyz=take(/^vertex\s/i).map(numeric);
        check(xyz.length===3);
        indices.push(m.vertex(...xyz,group));
      }
      take(/^endloop$/i); take(/^endfacet$/i);
      m.polygon(indices,group);
    }
  }
  check(group===null);
}

const types = new Map();
for (const [names, size, method, lo, hi] of [
  ['char int8',1,'getInt8',-128,127], ['uchar uint8',1,'getUint8',0,255],
  ['short int16',2,'getInt16',-32768,32767], ['ushort uint16',2,'getUint16',0,65535],
  ['int int32',4,'getInt32',-2147483648,2147483647], ['uint uint32',4,'getUint32',0,4294967295],
  ['float float32',4,'getFloat32'], ['double float64',8,'getFloat64']
]) {
  for(const name of names.split(' ')) types.set(name,{size,method,lo,hi});
}

function ply(bytes,m) {
  let offset=0, format='', item=null, records=0;
  const elements=[];
  while(true) {
    bound(offset<65536);
    const end=bytes.indexOf(10,offset);
    check(end>=0 && end<65536);
    const line=decoder.decode(bytes.subarray(offset,end)).trim();
    if (!offset) check(line==='ply');
    offset=end+1;
    if (line==='end_header') break;
    const [key,...v]=line.split(/\s+/);
    if (!key||key==='ply'||key==='comment'||key==='obj_info') continue;
    if (key==='format') {
      check(!format && ['ascii','binary_little_endian','binary_big_endian'].includes(v[0]) && v[1]==='1.0');
      format=v[0];
    } else if (key==='element') {
      check(v.length===2 && /^\d+$/.test(v[1]) && !elements.some(e=>e.name===v[0]));
      item={name:v[0],count:Number(v[1]),props:[]};
      records+=item.count;
      bound(records<=MAX_VERTICES+MAX_FACES && elements.length<32);
      elements.push(item);
    } else if (key==='property') {
      const list=v[0]==='list';
      check(item && v.length===(list?4:2));
      const name=v.at(-1), type=types.get(v.at(-2)), length=list?types.get(v[1]):null;
      check(type && (!list||length?.hi!==undefined) && !item.props.some(p=>p.name===name));
      bound(item.props.length<128);
      item.props.push({name,type,length});
    } else check(false);
  }
  check(format && elements.some(e=>e.name==='vertex' && e.count>0));
  const ascii=format==='ascii', little=format==='binary_little_endian';
  const iter=ascii?lines(bytes.subarray(offset)):null;
  const view=new DataView(bytes.buffer,bytes.byteOffset,bytes.byteLength);
  let fields, cursor;
  function read(type) {
    let n;
    if (ascii) {
      n=numeric(fields[cursor++]);
      if (type.hi!==undefined) check(Number.isInteger(n) && n>=type.lo && n<=type.hi);
    } else {
      check(offset+type.size<=bytes.length);
      n=view[type.method](offset,little); offset+=type.size;
      check(Number.isFinite(n));
    }
    return n;
  }
  for(const element of elements) {
    check(element.props.length>0 || !element.count);
    const red=element.props.find(p=>p.name==='red'||p.name==='r');
    for(let i=0;i<element.count;i++) {
      if (ascii) {
        const line=iter.next().value;
        check(line); fields=line.split(/\s+/);cursor=0;
      }
      const row=Object.create(null);
      for(const p of element.props) {
        if(p.length) {
          const n=read(p.length);
          bound(n>=0 && n<=4096);
          const list=[];
          for(let index=0;index<n;index++) list.push(read(p.type));
          row[p.name]=list;
        } else row[p.name]=read(p.type);
      }
      if(ascii) check(cursor===fields.length);
      if(element.name!=='vertex' && element.name!=='face') continue;
      const label=row.part_id??row.object_id??row.segment_id??row.label;
      if (label!=null) check(Number.isInteger(label));
      const group=label==null?undefined:m.part(t('Parte ','Part ')+label);
      let color;
      if(red) {
        const r=row.red??row.r, g=row.green??row.g, b=row.blue??row.b;
        check([r,g,b].every(Number.isFinite));
        color=rgb(r,g,b,red.type.hi??(Math.max(r,g,b)<=1?1:255));
      }
      if(element.name==='vertex') {
        check([row.x,row.y,row.z].every(Number.isFinite));
        m.vertex(row.x,row.y,row.z,group??m.part(),color);
      } else {
        const indices=row.vertex_indices??row.vertex_index;
        check(Array.isArray(indices));
        m.polygon(indices,group,color);
      }
    }
  }
  check(ascii ? iter.next().done : offset===bytes.length);
}

export async function geometry(file,limit=12000) {
  check(Number.isInteger(limit) && limit>0 && limit<=60000);
  const ext=file?.name?.split('.').pop()?.toLowerCase();
  check(['obj','stl','ply'].includes(ext));
  bound(file.size>0 && file.size<=MAX_BYTES);
  const bytes=new Uint8Array(await file.arrayBuffer());
  check(bytes.length===file.size);
  const model=mesh();
  ({obj,stl,ply})[ext](bytes,model);
  return model.sample(limit);
}

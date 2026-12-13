// Coordinates are from the source image. No topology names or template choices
// enter the layout. Only validated drawing data can reach a native annotation.
export type XY = [number, number]
export type Side = 'north' | 'east' | 'south' | 'west'
export const directions: Side[] = ['north', 'east', 'south', 'west']
export type FigurePart = {
  type: string
  ref: string
  x: number
  y: number
  rotation?: number
  pins?: string[]
  nets: string[]
  value?: string
  label?: string
  fill?: string
  pinSides?: Side[]
}
export type FigureHints = {
  paths?: { points: XY[]; color: string; arrow: boolean }[]
  labels?: { at: XY; text: string }[]
  guides?: { points: XY[]; net: string }[]
}
const color = (v: unknown): v is string => typeof v === 'string' && /^#[a-f\d]{6}$/i.test(v)
const caption = (v: unknown): v is string =>
  typeof v === 'string' && v.trim().length > 0 && v.length <= 36 && !/[\x00-\x1f<>]/.test(v)
const point = (v: unknown): v is XY => Array.isArray(v) && v.length === 2 &&
  v.every(n => Number.isFinite(n) && n >= 0 && n <= 40)
const line = (v: unknown): v is XY[] => Array.isArray(v) && v.length >= 2 && v.length <= 48 &&
  v.every(point) && v.every((p,i) => !i || p[0] !== v[i-1][0] || p[1] !== v[i-1][1])

export function visualFields(p: FigurePart) {
  const sides = p.pinSides
  return {
    ...(caption(p.label) ? { label: p.label.trim() } : {}),
    ...(color(p.fill) ? { fill: p.fill } : {}),
    ...(Array.isArray(p.pins) && Array.isArray(sides) && sides.length === p.pins.length &&
      sides.length <= 16 && sides.every(s => directions.includes(s)) ? { pinSides: sides } : {})
  }
}
export function drawingHints(raw: unknown): FigureHints {
  const result: FigureHints = {}
  if (!raw || typeof raw !== 'object') return result
  const d = raw as FigureHints
  if (Array.isArray(d.paths)) for (const p of d.paths.slice(0,24)) {
    if (line(p?.points) && color(p.color)) (result.paths ??= []).push({ points:p.points, color:p.color, arrow:p.arrow === true })
  }
  if (Array.isArray(d.labels)) for (const t of d.labels.slice(0,40)) {
    if (point(t?.at) && caption(t.text)) (result.labels ??= []).push({ at:t.at, text:t.text.trim() })
  }
  if (Array.isArray(d.guides)) for (const g of d.guides.slice(0,100)) {
    if (line(g?.points) && typeof g.net === 'string' && /^[a-z0-9_+.-]{1,48}$/i.test(g.net)) {
      (result.guides ??= []).push({ net:g.net.toUpperCase(), points:g.points })
    }
  }
  return result
}

// Conservative initial placement for Analog Canvas's unmodified backup project.
export function canvasPositions(parts: FigurePart[]) {
  // circuitActions validates each part separately and reports invalid coordinates.
  parts = parts.filter(p => p && typeof p.ref === 'string' && Number.isInteger(p.x) && Number.isInteger(p.y))
  const layout = new Map<string, { x: number; y: number }>()
  const axes = (axis: 'x' | 'y') => {
    const sizes = new Map<number, number>()
    for (const part of parts) {
      const pins = Array.isArray(part.pins) ? Math.min(part.pins.length,16) : 0
      const extent = pins ? Math.max(80, 60 + 5 * pins) :
        axis === 'x' ? Math.max(40, Math.min(100, 5 * part.ref.length + 15)) : 40
      const n = part[axis]
      sizes.set(n, Math.max(sizes.get(n) || 0, extent))
    }
    const coords = new Map<number, number>()
    let prev: number | undefined
    let pos = 120
    for (const n of [...sizes.keys()].sort((a,b) => a-b)) {
      if (prev !== undefined) {
        const span = sizes.get(prev)! + sizes.get(n)! + 10 + 10 * Math.min(3, n - prev - 1)
        pos += Math.ceil(span / 10) * 10
      }
      coords.set(n, pos)
      prev = n
    }
    return coords
  }
  const xx = axes('x'), yy = axes('y')
  for (const part of parts) layout.set(part.ref, { x: xx.get(part.x)!, y: yy.get(part.y)! })
  return layout
}

// A single monotone transformation per axis preserves rows, columns and
// annotation alignment. Only reserve extra space for nearby symbol pairs.
export type Frame = { part: FigurePart; half: XY }
export function sourceMap(frames: Frame[]) {
  const axis = (a: 0 | 1) => {
    const coord = (f: Frame) => a ? f.part.y : f.part.x
    const other = (f: Frame) => a ? f.part.x : f.part.y
    const sorted = [...new Set(frames.map(coord))].sort((x,y) => x-y)
    const scale = Math.max(10, Math.min(40, 60 * Math.sqrt(frames.length) / Math.max(1, sorted.at(-1)! - sorted[0])))
    const map = new Map<number,number>()
    let last = sorted[0], pos = 100
    for (const n of sorted) {
      pos += Math.max(0, Math.round((n-last)*scale/10)*10)
      for (const right of frames.filter(f => coord(f) === n)) {
        for (const left of frames) {
          if (coord(left) >= n) continue
          const spacing = left.half[a] + right.half[a] + 50
          const distance = Math.abs(other(left)-other(right))
          const cross = left.half[1-a] + right.half[1-a] + 50
          const dx = (n-coord(left))/spacing, dy = distance/cross
          if (dx > dy || (dx === dy && a === 0)) pos = Math.max(pos, map.get(coord(left))! + spacing)
        }
      }
      map.set(n,pos)
      last = n
    }
    return (n: number) => {
      if (map.has(n)) return map.get(n)!
      const next = sorted.findIndex(x => x > n)
      if (next <= 0) {
        const edge = next === 0 ? sorted[0] : last
        return map.get(edge)! + (n-edge)*scale
      }
      const lo=sorted[next-1], hi=sorted[next]
      return map.get(lo)! + (map.get(hi)!-map.get(lo)!) * (n-lo)/(hi-lo)
    }
  }
  const x=axis(0), y=axis(1)
  return ([u,v]:XY):XY => [Math.round(x(u)),Math.round(y(v))]
}

// Orthogonal routing on the native 10-unit grid. Every distinct net has a
// tree. Foreign traces may cross on straight segments only, never at a bend,
// terminal or branch. Guide lines bias the search but cannot create endpoints.
export type Terminal = { id:string; pin:string; at:XY; side:Side; net:string }
export type Trace = { start:Terminal | XY; end:Terminal | XY; bends:XY[] }
export type Box = { center:XY; half:XY }
type Body = Box & { id:string }
type Placement = {boxes:Body[]; pins:Terminal[]}
type Link = {a:Terminal; b:Terminal; axis:0|1; gap:number; span:number}

// Solve transverse translations on the pin grid, before routing. A chain
// already aligned on one axis must move together on that axis. Components
// remain free to move independently on the other axis.
export function alignPins({boxes,pins}:Placement, guides:FigureHints['guides']=[], anchorComplex=false):Placement {
  const byId=new Map(boxes.map(b=>[b.id,b]))
  const nets=new Map<string,Terminal[]>()
  const counts=new Map<string,number>()
  const guided=new Set(guides.map(g=>g.net))
  const shifts=new Map<string,XY>(boxes.map(b=>[b.id,[0,0]]))
  for (const p of pins) {
    counts.set(p.id,(counts.get(p.id)??0)+1)
    if (!nets.has(p.net)) nets.set(p.net,[])
    nets.get(p.net)!.push(p)
    if (!byId.has(p.id)) throw Error('缺少引脚所属元件')
  }
  const weight=(id:string)=>Math.min(16,counts.get(id)! ** 2)
  const links:Link[]=[]
  // Only consider opposing pins on the same net. Keep the nearest
  // compatible peer per pin to bound work on large fanout networks.
  for (const [net,group] of nets) {
    for (const a of group) {
      if (a.side!=='east' && a.side!=='south') continue
      const axis=a.side==='east'?1:0
      let nearest:Link|undefined
      for (const b of group) {
        if (a.id===b.id || b.side!==(axis?'west':'north')) continue
        const span=b.at[1-axis]-a.at[1-axis]
        const gap=Math.abs(a.at[axis]-b.at[axis])
        if (span<30) continue
        // A one-pin endpoint of a point-to-point connection can follow
        // its peer farther. Never pull a shared supply off its bus.
        const leaf=group.length===2 && (counts.get(a.id)===1 || counts.get(b.id)===1)
        const limit=guided.has(net)?30:leaf?Math.min(240,Math.max(140,span)):40
        if (gap>limit) continue
        if (!nearest || gap<nearest.gap || (gap===nearest.gap && span<nearest.span))
          nearest={a,b,axis,gap,span}
      }
      if (nearest) links.push(nearest)
    }
  }
  links.sort((u,v)=>u.gap-v.gap || u.span-v.span || u.a.at[1]-v.a.at[1] || u.a.at[0]-v.a.at[0])
  const clusters=[0,1].map(()=>new Map(boxes.map(b=>[b.id,[b.id]])))
  const position=(id:string,d:number)=>byId.get(id)!.center[d]+shifts.get(id)![d]
  for (const {a,b,axis} of links) {
    const groups=clusters[axis]
    const left=groups.get(a.id)!, right=groups.get(b.id)!
    if (left===right) continue
    const delta=b.at[axis]+shifts.get(b.id)![axis]-a.at[axis]-shifts.get(a.id)![axis]
    const members=[...left,...right]
    const commit=()=>{ for (const id of members) groups.set(id,members) }
    if (delta===0) { commit(); continue }
    // Try moving either chain or splitting the correction. Minimize
    // weighted displacement from the source, not from the previous move.
    const base=new Map(members.map(id=>[id,shifts.get(id)![axis]]))
    for(const id of right) base.set(id,base.get(id)!-delta)
    const options=[...new Set([0,delta,Math.round(delta/20)*10,...[...base.values()].map(v=>-v)])]
    const cost=(move:number)=>members.reduce((s,id)=>s+weight(id)*Math.abs(base.get(id)!+move),0)
    options.sort((u,v)=>cost(u)-cost(v))
    const other=1-axis
    for (const move of options) {
      const offset=(id:string)=>base.has(id)?base.get(id)!+move:shifts.get(id)![axis]
      const center=(id:string)=>byId.get(id)!.center[axis]+offset(id)
      const valid=members.every(id=>{
        const box=byId.get(id)!
        if (anchorComplex && counts.get(id)!>2 && offset(id)!==0) return false
        if (Math.abs(offset(id))>(counts.get(id)===1?240:30) ||
            center(id)-box.half[axis]<20) return false
        return boxes.every(peer=>{
          if (peer.id===id) return true
          const apart=Math.abs(position(peer.id,other)-position(id,other))
          const clearance=counts.get(peer.id)===1 && counts.get(id)===1?20:30
          if(apart>=peer.half[other]+box.half[other]+clearance) return true
          // Do not overlap or exchange the order of neighboring symbols.
          const before=position(peer.id,axis)-position(id,axis)
          const after=center(peer.id)-center(id)
          return before*after>0 && Math.abs(after)>=peer.half[axis]+box.half[axis]+clearance
        })
      })
      if (!valid) continue
      const lane=a.at[axis]+offset(a.id)
      if (boxes.some(peer=>peer.id!==a.id && peer.id!==b.id &&
          Math.abs(center(peer.id)-lane)<=peer.half[axis] &&
          position(peer.id,other)+peer.half[other]>=a.at[other] &&
          position(peer.id,other)-peer.half[other]<=b.at[other])) continue
      for (const id of members) shifts.get(id)![axis]=offset(id)
      commit()
      break
    }
  }
  if (![...shifts.values()].some(([x,y])=>x||y)) return {boxes,pins}
  const shifted=(id:string,[x,y]:XY):XY=>[x+shifts.get(id)![0],y+shifts.get(id)![1]]
  return {
    boxes:boxes.map(b=>({...b,center:shifted(b.id,b.center)})),
    pins:pins.map(p=>({...p,at:shifted(p.id,p.at)}))
  }
}

const stride=8192
const step=[-stride,1,stride,-1]
const key = ([x,y]: XY) => Math.round(y/10)*stride + Math.round(x/10)
const col = (k:number) => k % stride
const row = (k:number) => Math.floor(k/stride)
const xy = (k:number): XY => [col(k)*10,row(k)*10]
const distance = (p:number,q:number) => Math.abs(col(p)-col(q))+Math.abs(row(p)-row(q))
type Entry = { k:number; dir:number; score:number; cost:number; prev?:Entry }
function push(heap:Entry[], item:Entry) {
  let i=heap.length
  while (i>0) {
    const parent=(i-1)>>1
    if (heap[parent].score<=item.score) break
    heap[i]=heap[parent]
    i=parent
  }
  heap[i]=item
}
function pop(heap:Entry[]) {
  const first=heap[0], last=heap.pop()!
  if (!heap.length) return first
  let i=0
  while (i*2+1<heap.length) {
    let child=i*2+1
    if (child+1<heap.length && heap[child+1].score<heap[child].score) child++
    if (heap[child].score>=last.score) break
    heap[i]=heap[child]
    i=child
  }
  heap[i]=last
  return first
}

export function routeCircuit(boxes:Box[], pins:Terminal[], guides:FigureHints['guides']=[]) {
  const blocked=new Set<number>()
  const straight=new Map<number,number>()
  const nets=new Map<string,Terminal[]>()
  const terminals=new Map<number,Terminal>()
  let right=0, bottom=0
  for (const {center:[x,y],half:[w,h]} of boxes) {
    right=Math.max(right,(x+w)/10+9)
    bottom=Math.max(bottom,(y+h)/10+9)
    for (let u=x-w;u<=x+w;u+=10) for(let v=y-h;v<=y+h;v+=10) blocked.add(key([u,v]))
  }
  for (const t of pins) {
    const k=key(t.at)
    if (terminals.has(k) || t.at.some(n=>n%10)) throw Error('引脚位置无法分离')
    terminals.set(k,t)
    if (!nets.has(t.net)) nets.set(t.net,[])
    nets.get(t.net)!.push(t)
    blocked.add(k)
  }
  // Keep the pin exit free until its net is routed.
  const exits=new Map<number,string>()
  for(const [k,t] of terminals) {
    const exit=k+step[directions.indexOf(t.side)]
    if (terminals.has(exit)) throw Error('引脚间距不足')
    blocked.delete(exit)
    exits.set(exit,t.net)
  }
  const traces: Trace[]=[]
  let crossings=0, length=0
  const span=(ts:Terminal[])=>{
    const xs=ts.map(t=>t.at[0]), ys=ts.map(t=>t.at[1])
    return Math.max(...xs)-Math.min(...xs)+Math.max(...ys)-Math.min(...ys)
  }
  const groups=[...nets].sort(([a,p],[b,q])=>span(p)-span(q)||a.localeCompare(b))
  let budget=650000
  for (const [name,group] of groups) {
    const guide=new Set<number>()
    for(const g of guides) if(g.net===name) {
      for(let i=1;i<g.points.length;i++) {
        const [x,y]=g.points[i-1], [u,v]=g.points[i]
        const n=Math.ceil(Math.max(Math.abs(x-u),Math.abs(y-v))/10)
        for(let j=0;j<=n;j++) guide.add(key([x+(u-x)*j/(n||1),y+(v-y)*j/(n||1)]))
      }
    }
    const pending=group.map(t=>key(t.at)).sort((a,b)=>a-b)
    if (pending.length<2) throw Error('未配对的引脚')
    const tree=new Map<number,number[]>()
    const root=pending.shift()!
    tree.set(root,[])
    while (pending.length) {
      let best=Infinity, index=0
      const targets=new Set<number>()
      let l=Infinity, r=0, top=Infinity, b=0
      for(const [k,links] of tree) {
        if (straight.has(k) || links.length>=4 || (terminals.has(k) && links.length)) continue
        targets.add(k)
        l=Math.min(l,col(k));r=Math.max(r,col(k));top=Math.min(top,row(k));b=Math.max(b,row(k))
        for(let j=0;j<pending.length;j++) {
          const d=distance(k,pending[j])
          if(d<best) { best=d; index=j }
        }
      }
      if(!targets.size) throw Error('网络缺少可分支的线段')
      const start=pending.splice(index,1)[0]
      const heap:Entry[]=[{k:start,dir:directions.indexOf(terminals.get(start)!.side),cost:0,score:0}]
      const costs=new Map<number,number>()
      let result:Entry | undefined
      while(heap.length) {
        if (--budget<0) throw Error('布线搜索超过本地限额')
        const cur=pop(heap)
        if(targets.has(cur.k)) { result=cur; break }
        if ((costs.get(cur.k*4+cur.dir)??Infinity)<cur.cost) continue
        for(let dir=0;dir<4;dir++){
          if(dir===(cur.dir+2)%4 || ((!cur.prev || straight.has(cur.k)) && dir!==cur.dir)) continue
          const k=cur.k+step[dir], x=col(k),y=row(k)
          if(x<1||y<1||x>right||y>bottom) continue
          if (targets.has(k)) {
            const terminal=terminals.get(k)
            if (terminal && directions[(dir+2)%4]!==terminal.side) continue
          } else if(blocked.has(k)||tree.has(k)||straight.get(k)===dir%2||
            (exits.has(k)&&exits.get(k)!==name)) continue
          const cost=cur.cost+(guide.has(k)?5:10)+(dir===cur.dir?0:26)+(straight.has(k)?65:0)
          const state=k*4+dir
          if ((costs.get(state)??Infinity)<=cost) continue
          costs.set(state,cost)
          const h=Math.max(l-x,x-r,0)+Math.max(top-y,y-b,0)
          push(heap,{k,dir,cost,score:cost+h*(guide.size?5:10),prev:cur})
        }
      }
      if(!result) throw Error('无法绕开元件布线 '+name)
      for(let cur=result;cur.prev;cur=cur.prev) {
        const next=cur.prev.k
        tree.get(cur.k)!.push(next)
        tree.set(next,[cur.k])
      }
    }
    length+=tree.size-1
    const endpoint=(k:number) => terminals.get(k) ?? xy(k)
    for(const [k,links] of tree) {
      if (straight.has(k)) crossings++
      if(links.length===2 && links[0]+links[1]===2*k && !straight.has(k)) {
        straight.set(k,Math.abs(links[0]-k)===1?1:0)
      } else blocked.add(k)
      if(links.length===2) continue
      for (const first of links) {
        let prev=k, end=first
        const bends:XY[]=[]
        while(tree.get(end)!.length===2) {
          const [a,b]=tree.get(end)!
          const next=a===prev?b:a
          if (prev+next!==end*2) bends.push(xy(end))
          prev=end
          end=next
        }
        if(k<end) traces.push({start:endpoint(k),end:endpoint(end),bends})
      }
    }
  }
  const bends=traces.reduce((total,t)=>total+t.bends.length,0)
  return {traces,bends,length,crossings,occupied:(x:number,y:number)=>blocked.has(key([x,y]))||straight.has(key([x,y]))}
}

// Compare complete routes rather than assuming a locally straighter pair
// improves the drawing. If alignment fails, retain the normal native route.
export function placeAndRoute(input:Placement, guides:FigureHints['guides']=[]) {
  const run=(p:Placement)=>({...p,...routeCircuit(p.boxes,p.pins,guides)})
  const candidate=alignPins(input,guides)
  if (candidate.pins===input.pins) return run(input)
  type Result=ReturnType<typeof run>
  const score=(r:Result)=>r.length + 6*r.bends + 12*r.crossings
  const improves=(r:Result,base:Result)=>r.crossings<=base.crossings &&
    r.bends<=base.bends && score(r)<score(base)
  let tuned:Result
  try { tuned=run(candidate) } catch { return run(input) }
  let base:Result
  try { base=run(input) } catch { return tuned }
  if (improves(tuned,base)) return tuned

  // A small shift of one many-pin symbol can disrupt unrelated branches.
  // On a conflict, try one conservative pass with those symbols fixed.
  const limited=alignPins(input,guides,true)
  if (limited.pins!==input.pins && limited.boxes.some((b,i)=>
    b.center[0]!==candidate.boxes[i].center[0] || b.center[1]!==candidate.boxes[i].center[1])) {
    try {
      const alternative=run(limited)
      if (improves(alternative,base)) return alternative
    } catch { /* Preserve the routed base on a blocked alternative. */ }
  }
  return base
}

import { directions, placeAndRoute, sourceMap, visualFields, type FigureHints, type FigurePart, type Side, type Terminal, type XY } from './circuitDrawing'

// Compact project format written and read by the bundled Analog Canvas 0.17.119.
// All coordinates, terminal references and drawings below are native project
// objects, not SVG overlays. Only operate on a freshly generated project.
type Endpoint = { terminal: [string, string] } | { junction: string }
type Instance = {
  id: string
  type: string
  name?: string
  coordinate: XY
  rotation?: number
  labels: {bind?: {terminalId?: string}; format?: unknown; text?: unknown}[]
  target?: { childDocumentId: string }
  bodyFill?: { kind: 'color'; color: string }
}
type Document = {
  id: string
  name: string
  instances: Instance[]
  presentation: { cellSymbol?: unknown }
  netlist: { terminals: { id: string; name: string }[] }
  junctions: { id: string; role: string; coordinate: XY }[]
  routes: { id:string; start:Endpoint; end?:Endpoint; legId?:string; legs?: (Partial<Endpoint> & {id:string; bend?:string; coordinate?:XY})[] }[]
  nets: { at: Endpoint }[]
  connections: { contacts: unknown[]; unrouted: Endpoint[][] }
  drafting: { objects: { id: string; kind: string; [key: string]: unknown }[] }
  drawingOrder?: unknown[]
}
type CanvasProject = {
  componentDefinitions: {symbol: {id:string; pins:SymbolPin[]}}[]
  schemaVersion: number
  topDocumentId: string
  documents: Document[]
  defaults?: { instancesByType?: Record<string, Pick<Instance, 'target'>> }
}

type SymbolPin = { name:string; at:XY; direction:Side }
type Shape = { half:XY; pins:SymbolPin[] }
const round = (n:number) => 10*Math.ceil(n/10)
function rotate([x,y]:XY, turns:number):XY {
  for (let i=0;i<turns;i++) [x,y]=[-y,x]
  return [x,y]
}

// Re-anchor saved net identities and invisible bulk connections to actual
// electrical terminals before replacing any geometry that used junction IDs.
function anchorNets(doc:Document) {
  if (doc.connections.contacts.length) throw Error('原工程存在接触式连接')
  const adjacent = new Map<string,Endpoint[]>()
  for(const route of doc.routes) {
    const end=route.end ?? route.legs?.at(-1) as Endpoint
    for(const [a,b] of [[route.start,end],[end,route.start]]) {
      if (!('junction' in a)) continue
      if (!adjacent.has(a.junction)) adjacent.set(a.junction,[])
      adjacent.get(a.junction)!.push(b)
    }
  }
  const resolve=(endpoint:Endpoint) => {
    const queue=[endpoint], seen=new Set<string>()
    while (queue.length) {
      const current=queue.shift()!
      if ('terminal' in current) return {terminal:current.terminal}
      if (seen.has(current.junction)) continue
      seen.add(current.junction)
      queue.push(...(adjacent.get(current.junction) || []))
    }
    throw Error('无法保留网络锚点')
  }
  for (const net of doc.nets) net.at=resolve(net.at)
  doc.connections.unrouted=doc.connections.unrouted.map(group=>group.map(resolve))
  doc.routes=[]
  doc.junctions=[]
}

// Lay out an arbitrary black box. Order on each edge follows the source pin
// list. A shared cell has one native symbol definition across all instances.
function textWidth(value:string) {
  return Array.from(value).reduce((v,c)=>v+(c.charCodeAt(0)>255?16:10),0)
}
function moduleShape(child:Document, part:FigurePart, sides:Side[], title:string):Shape {
  const names=part.pins!
  const sidesOf=(side:Side)=>names.filter((_,i)=>sides[i]===side)
  const count=(a:Side,b:Side)=>Math.max(sidesOf(a).length,sidesOf(b).length)
  const longest=(side:Side)=>Math.max(0,...sidesOf(side).map(n=>n.length))
  const pitch=round(Math.max(40,Math.max(longest('north'),longest('south'))*10+12))
  const middle=Math.min(140,textWidth(title))
  const w=round(Math.max(50, (longest('west')+longest('east'))*5+middle/2+30, count('north','south')*pitch/2+10))
  const h=round(Math.max(40,count('west','east')*20+20))
  const pins:SymbolPin[]=[]
  const pinPlacements=child.netlist.terminals.map(t=>{
    const side=sides[names.indexOf(t.name)]
    if(!side) throw Error('模块引脚未匹配 '+t.name)
    const group=sidesOf(side)
    const vertical=side==='north'||side==='south'
    const offset=Math.round((group.indexOf(t.name)-(group.length-1)/2)*(vertical?pitch:40)/10)*10
    const at:XY=vertical?[offset,side==='north'?-h-10:h+10]:[side==='west'?-w-10:w+10,offset]
    pins.push({name:t.name,at,direction:side})
    return {terminalId:t.id,side,offset}
  })
  child.presentation.cellSymbol={bodyBounds:{left:-w,top:-h,right:w,bottom:h},pinPlacements}
  return {half:[w+10,h+10],pins}
}

// Compare outward pin directions with nearby peers on the same net.
// An explicit orientation from the image always wins.
function pinScores(p:FigurePart, i:number, parts:FigurePart[]) {
  const net=p.nets[i].toUpperCase()
  const scores=[-2,-2,-2,-2]
  for (const q of parts) {
    if (q===p || !q.nets.some(n=>n.toUpperCase()===net)) continue
    const x=q.x-p.x, y=q.y-p.y, d=Math.hypot(x,y)
    for (const [j,projection] of [-y,x,y,-x].entries()) {
      const aligned=projection===d ? .35 : 0
      scores[j]=Math.max(scores[j],projection/d+aligned-d/70)
    }
  }
  return scores
}

export function layoutNative(project:CanvasProject, parts:FigurePart[], hints:FigureHints,
  catalog:Record<string,string[]>, names:Map<string,string>) {
  const doc=project.documents.find(d=>d.id===project.topDocumentId)
  if (!doc || project.schemaVersion!==83 || doc.instances.length!==parts.length) return
  const modules=new Map<string,Shape>()
  const definitions=new Map(project.componentDefinitions.map(c=>[c.symbol.id,c.symbol]))
  const frames=parts.map(part=>{
    const block=part.type==='block'||part.type==='gate-driver'
    const port=part.type==='port'||part.type==='vdd-port'
    const symbol=doc.instances.find(i=>block?i.id==='cell-'+part.ref:port?i.id==='port-'+part.ref:
      part.type==='ground'?i.id===part.ref:i.name===part.ref)
    if(!symbol) throw Error('未能定位元件 '+part.ref)
    const style=visualFields(part)
    const pinNames=block?part.pins!:catalog[part.type].slice(1)
    let turns=(part.rotation??0)/90
    let moduleTitle: string | undefined
    let shape:Shape
    if(block) {
      const target=symbol.target ?? project.defaults?.instancesByType?.[symbol.type]?.target
      const child=project.documents.find(d=>d.id===target?.childDocumentId)
      if (!child) throw Error('未找到模块定义 '+part.ref)
      const sides=style.pinSides ?? pinNames.map((_,i)=>{
        const scores=pinScores(part,i,parts)
        return directions[scores.indexOf(Math.max(...scores))]
      })
      const localSides=sides.map(s=>directions[(directions.indexOf(s)-turns+4)%4])
      moduleTitle=style.label || child.name.replace(/^Block_/,'') || part.ref
      shape=modules.get(child.id) ?? moduleShape(child,part,localSides,moduleTitle)
      modules.set(child.id,shape)
      if(style.fill) symbol.bodyFill={kind:'color',color:style.fill}
    } else {
      const def=definitions.get(symbol.type)
      if(!def) throw Error('原生符号缺失 '+part.ref)
      const pins=pinNames.map(name=>{
        const pin=def.pins.find(p=>p.name===name)
        if(!pin) throw Error('原生引脚缺失 '+part.ref+'.'+name)
        return pin
      })
      if (part.rotation===undefined && (part.type==='port' || pins.length>=2)) {
        const scores=pins.map((_,i)=>pinScores(part,i,parts))
        const orientation=directions.map((_,turns)=>pins.reduce((total,pin,i)=>
          total+scores[i][(directions.indexOf(pin.direction)+turns)%4],0))
        const best=Math.max(...orientation)
        if(best>orientation[0]+.15) turns=orientation.indexOf(best)
      }
      const extent=(a:number)=>round(Math.max(10,...pins.map(p=>Math.abs(p.at[a]))))
      shape={pins,half:[extent(0),extent(1)]}
    }
    symbol.rotation=turns*90
    const half:XY=turns%2?[shape.half[1],shape.half[0]]:shape.half
    return {part,symbol,style,pinNames,turns,half,shape,block,port,moduleTitle}
  })
  const projectPoint=sourceMap(frames)
  const pins:Terminal[]=[]
  const boxes=frames.map(({part,symbol,shape,pinNames,half,turns})=>{
    const center=projectPoint([part.x,part.y])
    for(const [i,name] of pinNames.entries()){
      const pin=shape.pins.find(t=>t.name===name)!
      const [u,v]=rotate(pin.at,turns)
      pins.push({id:symbol.id,pin:name,side:directions[(directions.indexOf(pin.direction)+turns)%4],
        at:[center[0]+u,center[1]+v],net:part.nets[i].toUpperCase()})
    }
    return {id:symbol.id,center,half}
  })
  const guides=hints.guides?.map(g=>({net:g.net,points:g.points.map(projectPoint)}))
  const {traces,occupied,pins:terminals,boxes:placed}=placeAndRoute({boxes,pins},guides)
  frames.forEach(({symbol},i)=>{ symbol.coordinate=placed[i].center })
  anchorNets(doc)
  const junctions=new Map<string,string>()
  function anchor(p:Terminal|XY):Endpoint {
    if (!Array.isArray(p)) return {terminal:[p.id,p.pin]}
    const key=p.join(',')
    if(!junctions.has(key)){
      const id='ps-node-'+junctions.size
      junctions.set(key,id)
      doc!.junctions.push({id,role:'branch',coordinate:p})
    }
    return {junction:junctions.get(key)!}
  }
  for(const trace of traces) {
    const start=anchor(trace.start), end=anchor(trace.end)
    const id='ps-wire-'+doc.routes.length, legId=id+'-end'
    if (!trace.bends.length) doc.routes.push({id,start,end,legId})
    else doc.routes.push({id,start,legs:[
      ...trace.bends.map((coordinate,i)=>({id:id+'-leg-'+i,bend:id+'-bend-'+i,coordinate})),
      {id:legId,...end}
    ]})
  }
  // Only a fresh conversion is passed in. Replace the temporary alias
  // annotations with labels at their new positions, keeping their formal names.
  const drawing=doc.drafting.objects
  drawing.length=0
  const point=([x,y]:XY)=>({x:Math.round(x),y:Math.round(y)})
  const free=(p:XY)=>({kind:'free',position:point(p)})
  const captions:{x:number;y:number;w:number}[]=[]
  const text=(value:string,[x,y]:XY,owner?:Instance,size=1)=>{
    const id='ps-text-'+drawing.length
    const anchor=owner ? {kind:'object',objectId:owner.id,localOffset:point([x-owner.coordinate[0],y-owner.coordinate[1]]),
      fallbackPosition:point([x,y])} : free([x,y])
    drawing.push({id,kind:'text',content:{runs:[{children:[value],styles:['bold']}]},anchor,
      alignment:'middle',rotation:0,locked:false,typographyToken:'label',zIndex:drawing.length,styleOverride:{sizeScale:size}})
  }
  for(const {part,symbol,half:[w,h],style,port,block,moduleTitle} of frames) {
    symbol.labels=[]
    const name=port ? names.get(part.nets[0].toUpperCase()) || part.ref : part.ref
    const alias=part.type==='port' && name!==part.ref
    const title=moduleTitle || style.label || (part.type==='ground'?'':name)
    const lines=[title,alias?'('+part.ref+')':'']
    if (['capacitor','resistor','inductor','voltage-source','current-source'].includes(part.type) &&
        part.value && /^[+-]?(?:\d+\.?\d*|\.\d+)(?:e[-+]?\d+|meg|[tgkmunpf])?$/i.test(String(part.value))) {
      lines.push(String(part.value))
    }
    const labels=lines.filter(Boolean)
    if(!labels.length) continue
    const [x,y]=symbol.coordinate
    const width=Math.max(...labels.map(textWidth))/2
    const height=labels.length*9
    const above:XY=[x,y-h-height-8], below:XY=[x,y+h+height+8]
    const left:XY=[x-w-width-9,y], right:XY=[x+w+width+9,y]
    const choices=block || w>=h || port ? [above,below,right,left]:[right,left,above,below]
    let bestCost=Infinity, location=above
    for (const [i,[cx,cy]] of choices.entries()) {
      for (const slide of [0,-20,20,-40,40]) {
        const u=cx+(cx===x?slide:0),v=cy+(cy===y?slide:0)
        let cost=i*3+Math.abs(slide)/3
        if(captions.some(c=>Math.abs(c.x-u)<width+c.w+5 && Math.abs(c.y-v)<height+10)) cost+=500
        for(let a=u-width+1;a<=u+width+2;a+=6) for(let b=v-height+2;b<=v+height;b+=6) if(occupied(a,b)) cost+=20
        if(cost<bestCost) {bestCost=cost;location=[u,v]}
      }
    }
    // A module caption fits inside when the side pin names leave room.
    if(block && labels.length===1 && !symbol.rotation) {
      const margin=(side:Side)=>Math.max(0,...terminals.filter(t=>t.id===symbol.id && t.side===side)
        .map(t=>textWidth(t.pin)+8))
      const left=margin('west'), right=margin('east')
      if (2*width+left+right+30<=2*w && h>=40) location=[x+(left-right)/2,y]
    }
    for (const [i,value] of labels.entries()) {
      const v=location[1]-height+9+i*18
      captions.push({x:location[0],y:v,w:width})
      text(value,[location[0],v],symbol,i ? .88:1)
    }
  }
  for(const annotation of hints.labels||[]) text(annotation.text,projectPoint(annotation.at))
  for(const path of hints.paths||[]){
    const coords=path.points.map(projectPoint)
    const id='ps-path-'+drawing.length
    const anchor=free(coords[0])
    drawing.push({id,anchor,kind:'construction-line',points:coords.map(point),lineStyle:'solid',locked:false,
      zIndex:drawing.length,styleOverride:{color:path.color,strokeScale:3}})
    if(path.arrow) {
      const from=free(coords.at(-2)!), to=free(coords.at(-1)!)
      drawing.push({id:id+'-arrow',kind:'arrow',anchor:from,from,to,locked:false,zIndex:drawing.length,
        styleOverride:{color:path.color,strokeScale:1.6,arrowStart:'none',arrowEnd:'medium-arrow'}})
    }
  }
  const layer=(id:string)=>({kind:'drafting',id})
  doc.drawingOrder=[
    ...drawing.filter(o=>o.kind!=='text').map(o=>layer(o.id)),
    {kind:'electrical'},...doc.instances.map(({id})=>({kind:'instance',id})),{kind:'circuit-marks'},
    ...drawing.filter(o=>o.kind==='text').map(o=>layer(o.id))
  ]
  const at=(point:Terminal|XY):XY=>Array.isArray(point)?point:point.at
  return {project, lines:traces.map(t=>[at(t.start),...t.bends,at(t.end)])}
}

// Inspect the result of a fresh headless export, including the electrical
// elements and the editable annotations. Never patch the returned SVG.
export function verifyNative(project: CanvasProject, svg: string, expected?:XY[][]) {
  const doc = project.documents.find(d => d.id === project.topDocumentId)
  const box = svg.match(/\bviewBox="([^"]+)"/)?.[1].split(/\s+/).map(Number)
  if (!doc || !svg.includes('<svg') || box?.length !== 4 || !box.every(Number.isFinite) ||
      box[2] <= 0 || box[3] <= 0 || /\b(?:NaN|Infinity)\b/.test(svg)) throw Error('图形边界无效')
  const rendered = new Set(Array.from(svg.matchAll(/data-object-id="([^"]+)"/g), m => m[1]))
  for (const item of [...doc.instances, ...doc.routes, ...doc.drafting.objects]) {
    if (!rendered.has(item.id)) throw Error('图中缺少对象 ' + item.id)
  }
  // The compact project stores endpoints as pin IDs. Inspect the exported
  // coordinates to catch a symbol rotation/size that landed on the wrong grid.
  const routes=new Map(Array.from(svg.matchAll(/<polyline data-object-id="(ps-wire-\d+)"[^>]*? points="([^"]+)"/g),
    m=>[m[1],m[2].trim().split(/\s+/).map(pair=>pair.split(',').map(Number))]))
  for(const [i,route] of doc.routes.entries()) {
    const line=routes.get(route.id)
    if (!line || line.length<2 || line.some(([x,y],k)=>!Number.isFinite(x+y) ||
        (k>0 && x!==line[k-1][0] && y!==line[k-1][1]))) throw Error('导线偏离正交网格 '+route.id)
    if(expected && JSON.stringify(line)!==JSON.stringify(expected[i])) throw Error('引脚落点与布线不匹配 '+route.id)
  }
  if ((svg.match(/data-role="instance-body-fill"/g) || []).length !== doc.instances.filter(i => i.bodyFill).length ||
      (svg.match(/data-kind="draft-arrow"/g) || []).length !== doc.drafting.objects.filter(i => i.kind === 'arrow').length) {
    throw Error('模块填色或箭头未完整导出')
  }
}

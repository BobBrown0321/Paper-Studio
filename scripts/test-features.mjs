// SPDX-License-Identifier: AGPL-3.0-or-later
// Copyright (C) 2026 Bob Brown

// Node 24+. Uses temporary fixtures and an in-memory model response, never the user's AI account.
import { test } from 'node:test'
import { execFileSync } from 'node:child_process'
import { writeFileSync } from 'node:fs'
import { createHash } from 'node:crypto'
import assert from 'node:assert/strict'
import fs from 'node:fs/promises'
import path from 'node:path'
import os from 'node:os'
import { setTimeout as wait } from 'node:timers/promises'
import { createRequire } from 'node:module'
import { build, buildSync } from 'esbuild'


const require = createRequire(import.meta.url)
const testModules = await fs.mkdtemp(path.join(os.tmpdir(), 'paper-test-modules-'))
const { circuitActions, CircuitCheckError, circuitReview, checkRevision, exportCircuit, findCanvas } = bundle(testModules, 'analogCanvas')
const { verifyNative } = bundle(testModules, 'nativeCanvas')
const { canvasPositions, drawingHints, sourceMap, routeCircuit, alignPins, placeAndRoute } = bundle(testModules, 'circuitDrawing')
const { PaperIndex, indexFolder, parseSections, extractTags } = bundle(testModules, 'paperIndex')
await fs.rm(testModules, { recursive: true, force: true })
async function fixture(t) {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'paper-test-'))
  t.after(() => fs.rm(dir, { recursive: true, force: true }))
  return dir
}

function bundle(dir, name) {
  const outfile = path.join(dir, name + '.cjs')
  buildSync({
    entryPoints: ['src/main/' + name + '.ts'], outfile, bundle: true, platform: 'node',
    format: 'cjs', alias: { '@shared': path.resolve('src/shared') },
    external: ['electron'], banner: { js: 'const oldRequire = require; require = name => name === "electron" ? {} : oldRequire(name);' }
  })
  return require(outfile)
}

test('note reading keeps rules after math paragraphs and maps content back to editor lines', async t => {
  const dir = await fixture(t)
  const outfile = path.join(dir,'notes.cjs')
  buildSync({entryPoints:['src/renderer/src/utils/markdown.ts'],outfile,bundle:true,platform:'node',format:'cjs'})
  const {renderMarkdownWithToc} = require(outfile)
  const src = ['---','title: 示例','---','### 电压均衡','电压 $V_{in}$ 与 **参考值**。','---',
    '### 控制架构','','$$','x+y','$$','','下一段'].join('\n')
  const {html,headings} = renderMarkdownWithToc(src,true)
  assert.deepEqual(headings.map(h=>h.text),['电压均衡','控制架构'])
  assert.match(html,/<p data-note-line="5".*?katex/)
  assert.match(html,/<hr data-note-line="6"/)
  assert.match(html,/<p data-note-line="13"[^>]*>下一段/)
  assert.match(html,/<strong>参考值<\/strong>/)
  assert.match(renderMarkdownWithToc('标题\n===',true).html,/<h1 /)
  assert.match(renderMarkdownWithToc('标题\n---').html,/<h2 /)
  assert.match(renderMarkdownWithToc('列一 | 列二\n---|---\n甲|乙',true).html,/<table /)
})

test('technical keywords, headings, formulas and code fences', () => {
  const tags = extractTags('GaN switched capacitor three-level buck converter', '级联同步自举', '')
  assert.ok(tags.includes('级联同步自举') && tags.length >= 3 && tags.length <= 5)
  const sections = parseSections('---\ntitle: ignore\n---\n# A\n## B\n$x$\n~~~\n# C\n~~~')
  assert.equal(sections.length, 2)
  assert.deepEqual(sections[1].heading, ['A', 'B'])
  assert.equal(sections[1].line, 5)
  assert.ok(sections[1].text.includes('$x$'))
})

test('index excludes primary notes, handles collisions and removes stale chunks', async t => {
  const dir = await fixture(t)
  const root = path.join(dir, '库')
  const folder = path.join(root, '库_data', 'a')
  await fs.mkdir(folder, {recursive:true})
  await fs.mkdir(path.join(root, '2'))
  for (const name of ['a.pdf', '2/a.pdf', '库_data/a/dual-a.pdf']) await fs.writeFile(path.join(root, name), '')
  for (const name of ['主笔记-a.md', 'a.md', 'summary-zh-a.md']) await fs.writeFile(path.join(folder, name), 'excluded')
  const note = path.join(folder, '笔记1.md')
  await fs.writeFile(note, '---\nsource: "[[2/a.pdf]]"\n---\n## Notes\n' + '电压'.repeat(600))
  const index = new PaperIndex(root)
  await index.build()
  const file = path.join(indexFolder(root), 'papers.jsonl')
  const read = async () => (await fs.readFile(file, 'utf8')).trim().split('\n').map(s => JSON.parse(s))
  const rows = await read()
  assert.equal(rows.length, 2)
  assert.equal(rows.find(row => row.pdf === 'a.pdf').documents.length, 0)
  const p = rows.find(row => row.pdf === '2/a.pdf')
  assert.equal(p.chunkCount, 2)
  const chunks = path.join(indexFolder(root), p.chunkPath)
  assert.ok(!(await fs.readFile(chunks, 'utf8')).includes('excluded'))
  const stamp = (await fs.stat(file)).mtimeMs
  await index.build()
  assert.equal((await fs.stat(file)).mtimeMs, stamp)
  await fs.unlink(note)
  await index.build()
  await assert.rejects(fs.stat(chunks), {code: 'ENOENT'})
})

test('live watcher indexes edits and deletions without watching its own output', async t => {
  const dir = await fixture(t)
  const root = path.join(dir, '临时库')
  const data = path.join(root, '临时库_data', 'demo')
  await fs.mkdir(data, {recursive:true})
  await fs.writeFile(path.join(root, 'demo.pdf'), '')
  await fs.writeFile(path.join(data, 'md-zh-demo.md'), '# GaN 三电平降压变换器\n## 译文目录\nTest')
  const watcher = bundle(dir, 'vaultWatcher')
  let notifications = 0
  const outline = path.join(indexFolder(root), '目录.md')
  async function check(predicate) {
    for (let i=0;i<60;i++) {
      const text = await fs.readFile(outline, 'utf8').catch(() => '')
      if (text && predicate(text)) return
      await wait(100)
    }
    assert.fail('索引未在规定时间更新')
  }
  watcher.watchVault(root, () => ++notifications)
  try {
    await check(s => s.includes('译文目录'))
    assert.ok(watcher.currentPaperTags(root, path.join(root, 'demo.pdf')).length >= 3)
    const note = path.join(data, '笔记1.md')
    await fs.writeFile(note, '## 第一版\nexample')
    await check(s => s.includes('第一版'))
    await fs.writeFile(note, '## 第二版\nupdated')
    await check(s => s.includes('第二版') && !s.includes('第一版'))
    await fs.unlink(note)
    await check(s => !s.includes('第二版'))
    const stable = notifications
    await wait(1100)
    assert.equal(notifications, stable)
  } finally { watcher.stopWatchingVault() }
})


const parts = [
  {type:'port', ref:'Vin', x:0, y:0, nets:['in']},
  {type:'resistor', ref:'R1', x:1, y:1, nets:['in','out'], value:'10k'},
  {type:'capacitor', ref:'C1', x:1, y:2, nets:['out','0'], value:'1n'},
  {type:'ground', ref:'GND', x:1, y:3, nets:['0']}
]
test('rejects incomplete nets and unrecognized device instructions', () => {
  assert.throws(() => circuitActions(JSON.stringify({parts:parts.slice(0,-1)})), /缺少另一端/)
  assert.throws(() => circuitActions(JSON.stringify({parts:[...parts,{type:'run'}]})), /不支持/)
  assert.equal(circuitActions(JSON.stringify({parts})).wire.length, 3)
})

const switchParts = [
  {type:'port',ref:'SW_1_CONT',x:3,y:0,nets:['gr1']},
  {type:'port',ref:'GR1',x:1,y:0,nets:['GR1']},
  {type:'port',ref:'VIN',x:0,y:2,nets:['VIN']},
  {type:'externally-controlled-switch',ref:'S1',x:2,y:2,nets:['VIN','OUT','GR1']},
  {type:'resistor',ref:'R1',x:4,y:2,nets:['OUT','0'],value:'10k'},
  {type:'ground',ref:'GND',x:4,y:3,nets:['0']},
  {type:'port',ref:'OUT',x:5,y:2,nets:['OUT']}
]

test('port names follow electrical nets, not similar labels, order or power marker defaults', () => {
  const compile = parts => circuitActions(JSON.stringify({parts}))
  const same = compile([...switchParts,{type:'port',ref:'CLK',x:2,y:0,nets:['GR1']}])
  assert.equal(same.place.length,8)
  assert.equal(same.names.get('GR1'),'GR1')
  assert.deepEqual(same.aliases.map(a=>a.alias),['SW_1_CONT','CLK'])
  assert.equal(new Set(same.place.filter(a=>a.reference==='GR1').map(a=>a.id)).size,3)
  const separate = compile([{...switchParts[0],nets:['CTRL2']},...switchParts.slice(1),
    {type:'resistor',ref:'R2',x:5,y:0,nets:['CTRL2','GR1'],value:'1k'}])
  assert.equal(separate.aliases.length,0)
  assert.equal(separate.names.get('CTRL2'),'SW_1_CONT')
  assert.equal(separate.names.get('GR1'),'GR1')
  const supply = compile([...switchParts,{type:'vdd-port',ref:'V1P',x:0,y:1,nets:['VIN']}])
  assert.equal(supply.place.at(-1).reference,'VIN')
})

test('shared switch ports export one formal pin, both symbols, original alias and correct control net',
  {skip:process.env.TEST_ANALOG_CANVAS !== '1'}, async t => {
    const dir = await fixture(t)
    await exportCircuit(await findCanvas(),dir,JSON.stringify({parts:switchParts}),()=>{})
    const read = file => fs.readFile(path.join(dir,file),'utf8')
    const netlist = await read('netlist.sp')
    const pins = netlist.split(/\r?\n/).find(line=>line.startsWith('.subckt ')).split(/\s+/)
    assert.equal(pins.filter(pin=>pin==='GR1').length,1)
    assert.ok(!pins.includes('SW_1_CONT'))
    assert.match(netlist,/^S1 VIN OUT GR1 VSS ideal_switch/m)
    assert.match(await read('schematic.svg'),/>\(SW_1_CONT\)<\/(?:tspan|text)>/)
    const {parts,portAliases} = JSON.parse(await read('recognition.json'))
    assert.deepEqual(parts,switchParts)
    assert.deepEqual(portAliases,[{net:'GR1',name:'GR1',alias:'SW_1_CONT'}])
    assert.match(await read('识别说明.txt'),/SW_1_CONT.*GR1/)
    const doc = JSON.parse(await read('project.icproj.json')).documents[0]
    const markers = doc.netlist.terminals.filter(t=>t.name==='GR1')
    assert.equal(markers.length,2)
    assert.equal(markers[0].netId,markers[1].netId)
  })

test('distinct VDD rails stay separate and an unintended short is still rejected',
  {skip:process.env.TEST_ANALOG_CANVAS !== '1'}, async t => {
    const adapter = await findCanvas()
    const rails = [
      {type:'vdd-port',ref:'VP1',x:1,y:1,nets:['VDDA']},
      {type:'vdd-port',ref:'VP2',x:2,y:1,nets:['VDDB']},
      {type:'resistor',ref:'R1',x:1,y:2,nets:['VDDA','VDDB'],value:'10k'}
    ]
    const dir = await fixture(t)
    await exportCircuit(adapter,dir,JSON.stringify({parts:rails}),()=>{})
    assert.match(await fs.readFile(path.join(dir,'netlist.sp'),'utf8'),/^R1 VDDA VDDB 10k/m)
    const short = [
      {type:'ground',ref:'GA',x:0,y:3,nets:['A']},{type:'ground',ref:'GB',x:2,y:3,nets:['B']},
      {type:'port',ref:'A',x:0,y:1,nets:['A']},{type:'port',ref:'B',x:2,y:1,nets:['B']},
      {type:'resistor',ref:'R1',x:1,y:2,nets:['A','B'],value:'10k'}
    ]
    const other = await fixture(t)
    await assert.rejects(exportCircuit(adapter,other,JSON.stringify({parts:short}),()=>{}),/端口 A 和 B 导出时意外相连/)
    await assert.rejects(fs.access(path.join(other,'netlist.sp')), {code:'ENOENT'})
  })

const driverParts = [
  {type:'port',ref:'PWM1',x:0,y:2,nets:['PWM1']},
  {type:'port',ref:'VB',x:1,y:0,nets:['BOOT_FEED_1']},
  {type:'gate-driver',ref:'XDRV1',pins:['IN','OUT','VDD','VSS'],x:1,y:2,nets:['PWM1','GATE1','BOOT_FEED_1','SW']},
  {type:'nmos',ref:'M1',x:3,y:2,nets:['VIN','GATE1','SW']},
  {type:'port',ref:'VIN',x:3,y:0,nets:['VIN']},
  {type:'port',ref:'SW',x:3,y:3,nets:['SW']}
]
const refusal = {error:'允许的器件类型不包含图中的栅极驱动器，无法表示其引脚与 MOS 栅极的连接并满足每个网络至少有两个端点的要求。'}

test('drawing compacts sparse recognition coordinates and leaves room around module pins', () => {
  const points = canvasPositions([
    {ref:'A',x:0,y:0}, {ref:'B',x:36,y:0,pins:['IN','OUT','VDD','VSS']},
    {ref:'C',x:36,y:40}, {ref:'D',x:39,y:0}
  ])
  assert.equal(points.get('B').x,points.get('C').x)
  assert.equal(points.get('B').y,points.get('D').y)
  assert.ok(points.get('B').x-points.get('A').x>=130)
  assert.ok(points.get('D').x-points.get('A').x<450)
  assert.ok(points.get('C').y-points.get('B').y<240)
})

test('source rows, columns, scale and native routing work without a circuit family', () => {
  const frames=[
    {part:{x:0,y:2},half:[20,20]}, {part:{x:2,y:2},half:[80,60]},
    {part:{x:2,y:3},half:[40,50]}, {part:{x:39,y:3},half:[10,10]}
  ]
  const map=sourceMap(frames)
  assert.equal(map([0,2])[1],map([2,2])[1])
  assert.equal(map([2,2])[0],map([2,3])[0])
  assert.ok(map([2,2])[0]-map([0,2])[0]>=150)
  assert.ok(map([2,3])[1]-map([2,2])[1]>=160)
  assert.deepEqual(map([39,3]),sourceMap([...frames].reverse())([39,3]))
  const pins=[
    {id:'a',pin:'1',at:[70,150],net:'X',side:'east'},
    {id:'b',pin:'1',at:[300,150],net:'X',side:'west'},
    {id:'c',pin:'1',at:[140,270],net:'X',side:'north'}
  ]
  const boxes=[{center:[180,150],half:[30,40]}]
  const r=routeCircuit(boxes,pins)
  assert.equal(r.traces.length,3)
  assert.deepEqual(routeCircuit(boxes,[...pins].reverse()).traces,r.traces)
  const point=t=>t.at instanceof Array?t.at:t
  for(const t of r.traces) {
    const pts=[point(t.start),...t.bends,point(t.end)]
    for(let i=1;i<pts.length;i++) {
      const [x,y]=pts[i-1], [a,b]=pts[i]
      assert.ok(x===a || y===b)
      assert.ok(Math.max(x,a)<150 || Math.min(x,a)>210 || Math.max(y,b)<110 || Math.min(y,b)>190)
    }
  }
  const guides=[{net:'X',points:[[80,150],[80,80],[270,80],[270,150]]}]
  assert.ok(routeCircuit(boxes,pins.slice(0,2),guides).traces[0].bends.some(p=>p[1]===80))
})

test('pin alignment follows a chain in both orientations without changing the input or its nets',()=>{
  const original={
    boxes:[{id:'end',center:[210,100],half:[10,20]},
      {id:'middle',center:[100,190],half:[10,20]},
      {id:'load',center:[100,340],half:[20,20]},
      {id:'side',center:[290,310],half:[10,10]}],
    pins:[{id:'end',pin:'P',at:[210,120],side:'south',net:'A'},
      {id:'middle',pin:'a',at:[100,170],side:'north',net:'A'},
      {id:'middle',pin:'b',at:[100,210],side:'south',net:'B'},
      {id:'load',pin:'X',at:[110,320],side:'north',net:'B'},
      {id:'load',pin:'Y',at:[80,340],side:'west',net:'B'},
      {id:'side',pin:'Z',at:[290,310],side:'west',net:'B'}]
  }
  const flip=([x,y])=>[y,x]
  const rotated={boxes:original.boxes.map(b=>({...b,center:flip(b.center),half:flip(b.half)})),
    pins:original.pins.map(t=>({...t,at:flip(t.at),side:({south:'east',north:'west',west:'north'})[t.side]}))}
  for (const [axis,input] of [original,rotated].entries()) {
    const saved=structuredClone(input)
    const base=routeCircuit(input.boxes,input.pins)
    const result=placeAndRoute(input)
    assert.deepEqual(input,saved)
    assert.deepEqual(result.pins.map(t=>[t.id,t.pin,t.net]),input.pins.map(t=>[t.id,t.pin,t.net]))
    assert.equal(new Set(result.pins.slice(0,4).map(t=>t.at[axis])).size,1)
    assert.ok(result.bends<base.bends && result.crossings<=base.crossings)
    assert.deepEqual(placeAndRoute({boxes:input.boxes.slice().reverse(),pins:input.pins.slice().reverse()})
      .pins.reverse(),result.pins)
  }
})

test('alignment preserves obstacles, deliberate offsets and the order of nearby symbols',()=>{
  const input={boxes:[{id:'a',center:[90,90],half:[10,10]},{id:'b',center:[200,240],half:[10,10]}],
    pins:[{id:'a',pin:'P',at:[90,90],side:'south',net:'A'},
      {id:'b',pin:'P',at:[200,240],side:'north',net:'A'}]}
  assert.equal(placeAndRoute(input).bends,0)
  const guided=alignPins(input,[{net:'A',points:[[90,90],[90,160],[200,160],[200,240]]}])
  assert.deepEqual(guided.boxes,input.boxes)
  const blocked={...input,boxes:[...input.boxes,{id:'obstacle',center:[140,160],half:[80,20]}]}
  assert.deepEqual(alignPins(blocked).boxes,blocked.boxes)
  assert.ok(placeAndRoute(blocked).bends>0)
})

test('native re-export keeps the two vertical branches straight at offset symbol pins',
  {skip:process.env.TEST_ANALOG_CANVAS!=='1'},async t=>{
    const dir=await fixture(t)
    const parts=[
      {type:'vdd-port',ref:'VDD',x:20,y:1,nets:['VDD']},
      {type:'resistor',ref:'R1',x:9,y:10,nets:['VDD','REF'],rotation:0,value:'22k'},
      {type:'nmos',ref:'M1',x:9,y:25,nets:['REF','REF','0'],rotation:0},
      {type:'nmos',ref:'M2',x:30,y:25,nets:['OUT','REF','0'],rotation:0},
      {type:'port',ref:'OUT',x:30,y:9,nets:['OUT']},
      {type:'ground',ref:'GND',x:20,y:38,nets:['0']}
    ]
    const report=await exportCircuit(await findCanvas(),dir,JSON.stringify({parts}),()=>{})
    assert.equal(report.layout,'native-layout')
    const read=f=>fs.readFile(path.join(dir,f),'utf8')
    const project=JSON.parse(await read('project.icproj.json'))
    const doc=project.documents.find(d=>d.id===project.topDocumentId)
    const pin=(ref,terminal)=>{
      const item=doc.instances.find(i=>i.name===ref || i.id==='port-'+ref)
      const def=project.componentDefinitions.find(c=>c.symbol.id===item.type)
      const offset=def.symbol.pins.find(p=>p.name===terminal).at
      return item.coordinate.map((v,i)=>v+offset[i])
    }
    const svg=await read('schematic.svg')
    const lines=Array.from(svg.matchAll(/<polyline data-object-id="ps-wire-\d+"[^>]*? points="([^"]+)"/g),
      m=>m[1].split(' ').map(p=>p.split(',').map(Number)))
    for(const [a,b] of [[pin('VDD','P'),pin('R1','1')],[pin('R1','2'),pin('M1','D')],[pin('OUT','P'),pin('M2','D')]]) {
      assert.equal(a[0],b[0])
      // Each ten-unit segment must be covered, even across a branch junction.
      for(let y=a[1];y<b[1];y+=10) {
        assert.ok(lines.some(line=>line.some(([x,v],i)=>i && x===a[0] && line[i-1][0]===x &&
          Math.min(v,line[i-1][1])<=y && Math.max(v,line[i-1][1])>=y+10)))
      }
    }
    verifyNative(project,svg)
  })

test('image hints only accept bounded numbers, text and colors and never change nets', () => {
  const drawing={paths:[{color:'url(x)',points:[[1,1],[3,3]]},{color:'#cc0033',points:[[0,0],[41,20]]}],
    labels:[{at:[4,3],text:'<script>'},{at:[1,1],text:'A'}],guides:[{net:'IN;',points:[[2,2],[3,3]]}]}
  assert.deepEqual(drawingHints(drawing),{labels:[{at:[1,1],text:'A'}]})
  assert.deepEqual(circuitActions(JSON.stringify({parts,drawing})).wire,circuitActions(JSON.stringify({parts})).wire)
  const {cells}=circuitActions(JSON.stringify({parts:[...driverParts,
    {...driverParts[2],ref:'X2',x:2,pinSides:['west','east','north','south']}]}))
  assert.equal(cells.length,2)
})

test('native layout preserves arbitrary module pin sides, annotations and exact re-export',
  {skip:process.env.TEST_ANALOG_CANVAS !== '1'}, async t => {
    const dir=await fixture(t)
    const adapter=await findCanvas()
    const drawing={labels:[{at:[2,0],text:'Timing'}],
      paths:[{color:'#79bacc',points:[[0,1],[1,1],[2,1]],arrow:true}]}
    const parts=driverParts.map(p=>p.ref==='XDRV1'?{...p,type:'block',name:'Control',label:'U1',
      pinSides:['west','east','north','south'],fill:'#e1efef'}:p).reverse()
    const report=await exportCircuit(adapter,dir,JSON.stringify({parts,drawing}),()=>{})
    const read=f=>fs.readFile(path.join(dir,f),'utf8')
    const record=JSON.parse(await read('recognition.json'))
    assert.equal(report.layout,'native-layout',record.warnings[0])
    assert.equal(record.layout,report.layout)
    const project=JSON.parse(await read('project.icproj.json'))
    const doc=project.documents.find(d=>d.id===project.topDocumentId)
    assert.equal(doc.instances.length,parts.length)
    assert.equal(doc.instances.filter(i=>i.bodyFill?.color==='#e1efef').length,1)
    assert.equal(doc.drafting.objects.filter(o=>o.kind==='arrow').length,1)
    assert.ok(doc.routes.length>=4 && doc.routes.every(r=>r.id.startsWith('ps-wire-')))
    const child=project.documents.find(d=>d.id!==doc.id)
    const placements=child.presentation.cellSymbol.pinPlacements
    const sides=Object.fromEntries(child.netlist.terminals.map(t=>[t.name,placements.find(p=>p.terminalId===t.id).side]))
    assert.deepEqual(sides,{IN:'west',OUT:'east',VDD:'north',VSS:'south'})
    const svg=await read('schematic.svg')
    verifyNative(project,svg)
    assert.throws(()=>verifyNative(project,svg.replaceAll('ps-wire-0','missing')),/缺少对象/)
    assert.doesNotMatch(svg,/<(?:image|script|foreignObject)\b/i)
    assert.match(svg,/Timing/)
    const outputPath=path.join(dir,'fresh.svg')
    execFileSync(process.execPath,[adapter,'--local',dir,'--http','export_file'],{
      cwd:dir,windowsHide:true,timeout:60000,env:{...process.env,
        ANALOG_CANVAS_HEADLESS:path.join(path.dirname(adapter),'analog-canvas-headless.mjs')},
      input:JSON.stringify({artifact:'svg',documentId:project.topDocumentId,outputPath})
    })
    assert.equal(await read('fresh.svg'),svg)
  })

test('active feedback with supply pins and a passive filter both use the general native exporter',
  {skip:process.env.TEST_ANALOG_CANVAS !== '1'}, async t=>{
    const adapter=await findCanvas()
    const feedback=[
      {type:'port',ref:'IN',x:1,y:18,nets:['IN']},
      {type:'resistor',ref:'R1',x:7,y:18,nets:['IN','SUM'],rotation:270,value:'1k'},
      {type:'opamp',ref:'X1',x:20,y:21,nets:['0','SUM','OUT','VCC','0']},
      {type:'resistor',ref:'RF',x:20,y:6,nets:['SUM','OUT'],rotation:270,value:'10k'},
      {type:'port',ref:'OUT',x:39,y:21,nets:['OUT']},
      {type:'vdd-port',ref:'VCC',x:20,y:12,nets:['VCC']},
      {type:'ground',ref:'GND',x:20,y:35,nets:['0']}
    ]
    const comparator=feedback.map(p=>p.type==='opamp'?{...p,type:'comparator'}:p)
    for(const input of [feedback,comparator,parts]) {
      const dir=await fixture(t)
      const report=await exportCircuit(adapter,dir,JSON.stringify({parts:input}),()=>{})
      assert.equal(report.layout,'native-layout')
      const read=f=>fs.readFile(path.join(dir,f),'utf8')
      const project=JSON.parse(await read('project.icproj.json'))
      const top=project.documents.find(d=>d.id===project.topDocumentId)
      assert.equal(top.instances.length,input.length)
      assert.ok(!top.drafting.objects.some(o=>o.kind==='arrow'))
      assert.ok(top.instances.every(i=>!i.bodyFill))
      verifyNative(project,await read('schematic.svg'))
      if(input===comparator) assert.match(await read('识别说明.txt'),/vlow/)
      if(input===feedback) assert.match(await read('netlist.sp'),/^X1 VCC VSS VSS \S+ OUT icm_opamp/m)
    }
  })

test('a damaged layout is discarded and the verified ordinary project is restored without another AI call',
  {skip:process.env.TEST_ANALOG_CANVAS !== '1'}, async t => {
    const dir=await fixture(t)
    const file=path.join(dir,'project.icproj.json')
    let corrupted=false
    const report=await exportCircuit(await findCanvas(),dir,JSON.stringify({parts}),p=>{
      if (p===88) { writeFileSync(file,'{}'); corrupted=true }
    })
    assert.ok(corrupted)
    assert.equal(report.layout,'fallback')
    const project=JSON.parse(await fs.readFile(file,'utf8'))
    const doc=project.documents.find(d=>d.id===project.topDocumentId)
    assert.equal(doc.instances.length,parts.length)
    assert.ok(!doc.routes.some(r=>r.id.startsWith('ps-wire-')))
    assert.match(await fs.readFile(path.join(dir,'schematic.svg'),'utf8'),/<svg /)
    assert.match(await fs.readFile(path.join(dir,'识别说明.txt'),'utf8'),/未通过复验/)
    assert.ok(!(await fs.readdir(dir)).some(f=>['schematic.reference.svg','layout-preview.svg'].includes(f)))
  })

test('driver interfaces validate pin names, preserve the draft and never disguise missing hardware', () => {
  const compile = parts => circuitActions(JSON.stringify({parts}))
  const driver = driverParts[2]
  const one = compile([{...driver,pins:['OUT'],nets:['GATE1']},...driverParts.slice(3)])
  assert.deepEqual(one.cells[0].pins,['OUT'])
  assert.deepEqual(one.wire.find(w=>w.from.pin==='OUT').to,{kind:'pin',instance:'M1',pin:'G'})
  const shared = compile([...driverParts,{...driver,ref:'XDRV2',x:2,y:1,pins:['OUT','IN','VDD','VSS'],nets:['GATE1','PWM1','BOOT_FEED_1','SW']}])
  assert.equal(shared.cells.length,1)
  assert.equal(shared.blocks.length,2)
  for (const pins of [[],['IN','in'],['OUT','.end'],['IN',null],Array(17).fill('IN')]) {
    assert.throws(()=>compile([{...driver,pins},...driverParts.slice(3)]),/可见引脚名/)
  }
  assert.throws(()=>compile([{...driver,nets:['GATE1']},...driverParts.slice(3)]),/引脚数量/)
  assert.throws(()=>checkRevision(JSON.stringify(refusal),parts),/缺少原图中的栅极驱动器/)
  const prompt = circuitReview(JSON.stringify({parts:driverParts}),new CircuitCheckError('check'))
  assert.match(prompt,/"pins":\["IN","OUT","VDD","VSS"\]/)
  assert.throws(()=>circuitActions(JSON.stringify({error:'选区截断，无法表示驱动器的连接'})),
    e=>!(e instanceof CircuitCheckError) && e.message.includes('选区截断'))
})

test('a Gate Driver refusal gets one visual review and yields editable cells connected to the MOS gate',
  {skip:process.env.TEST_ANALOG_CANVAS !== '1'}, async t => {
    const root=await fixture(t)
    const { convertCircuit }=bundle(root,'circuitConversion')
    const pdfPath=path.join(root,'driver.pdf')
    await fs.writeFile(pdfPath,'')
    const settings={lastVaultPath:root,activeProvider:'openai',openaiApiKey:'TEST',openaiModel:'vision-test'}
    const req={pdfPath,page:2,image:'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAAB',hint:'',provider:'api'}
    const parts=[...driverParts,
      {type:'block',name:'LevelShift',ref:'X2',pins:['IN','OUT'],x:0,y:1,nets:['CTRL','PWM1']},
      {type:'port',ref:'CTRL',x:0,y:0,nets:['CTRL']}]
    const fetch=globalThis.fetch
    const calls=[]
    const events=[]
    try {
      globalThis.fetch=async (_,options)=>{
        const body=JSON.parse(options.body)
        calls.push(body)
        assert.equal(body.model,'vision-test')
        assert.equal(body.messages.at(-1).content[1].image_url.url,req.image)
        return Response.json({choices:[{message:{content:JSON.stringify(calls.length===1?refusal:{parts})}}]})
      }
      const {dir}=await convertCircuit(settings,req,(_,msg)=>events.push(msg))
      assert.equal(calls.length,2)
      assert.match(calls[0].messages[0].content,/gate-driver/)
      assert.ok(calls[1].messages[0].content.includes(refusal.error))
      assert.ok(events.some(msg=>msg.includes('建立驱动器')))
      const read=file=>fs.readFile(path.join(dir,file),'utf8')
      const netlist=await read('netlist.sp')
      const lines=netlist.split(/\r?\n/)
      const sub=lines.find(l=>/^\.subckt GateDriver /.test(l)).split(/\s+/).slice(2)
      const instance=lines.find(l=>/^XDRV1 /.test(l)).split(/\s+/).slice(1)
      const signal=pin=>instance[sub.indexOf(pin)]
      const mos=lines.find(l=>/^X?M1 /.test(l)).split(/\s+/)
      assert.equal(signal('OUT'),mos[2])
      assert.equal(signal('IN'),'PWM1')
      assert.equal(signal('VDD'),'VB')
      assert.equal(signal('VSS'),'SW')
      assert.match(netlist,/^X2 CTRL PWM1 Block_LevelShift/m)
      assert.match(netlist,/内部功能未建模/)
      assert.match(await read('schematic.svg'),/GateDriver/)
      const project=JSON.parse(await read('project.icproj.json'))
      assert.equal(project.documents.length,3)
      const main=project.documents.find(d=>d.id===project.topDocumentId)
      const target=main.instances.find(i=>i.name==='XDRV1').target.childDocumentId
      const cell=project.documents.find(d=>d.id===target)
      assert.deepEqual(cell.netlist.terminals.map(t=>t.name).sort(),['IN','OUT','VDD','VSS'])
    } finally {globalThis.fetch=fetch}
  })

test('AI reviews all dangling pins against the same crop once before publishing the corrected circuit',
  {skip:process.env.TEST_ANALOG_CANVAS !== '1'}, async t => {
    const root = await fixture(t)
    const {convertCircuit} = bundle(root, 'circuitConversion')
    const pdfPath = path.join(root, 'example.pdf')
    await fs.writeFile(pdfPath,'')
    const settings = {lastVaultPath:root,activeProvider:'openai',openaiApiKey:'TEST',openaiModel:'vision-test'}
    const req = {pdfPath,page:2,image:'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAAB',hint:'核对自举电容',provider:'api'}
    const broken = parts.map(p=>p.ref==='C1'?{...p,nets:['BOOT_FEED_1','0'],other:'DONT_FORWARD'}:p)
    const calls = []
    const progress = []
    const fetch = globalThis.fetch
    let answer = {parts}
    const run = async (signal) => {
      calls.length = 0
      progress.length = 0
      return convertCircuit(settings,req,(p,label)=>progress.push({p,label}),signal)
    }
    try {
      globalThis.fetch = async (url, options) => {
        const body = JSON.parse(options.body)
        calls.push(body)
        assert.equal(body.model,'vision-test')
        assert.equal(body.messages.at(-1).content[1].image_url.url,req.image)
        return Response.json({choices:[{message:{content:JSON.stringify(calls.length===1?{parts:broken}:answer)}}]})
      }
      const result = await run()
      assert.equal(calls.length,2)
      assert.match(calls[0].messages[0].content,/逐脚自检/)
      const review = calls[1].messages[0].content
      for(const term of ['导出前复核','BOOT_FEED_1','C1.1','OUT','R1.2','核对自举电容']) assert.ok(review.includes(term),term)
      assert.doesNotMatch(review,/DONT_FORWARD|example\.pdf/)
      assert.ok(progress.some(e=>e.label.includes('AI 正在对照原图复核')))
      assert.ok(progress.every((e,i)=>!i||e.p>=progress[i-1].p))
      const record = JSON.parse(await fs.readFile(path.join(result.dir,'recognition.json'),'utf8'))
      assert.equal(record.reviewedIssues.length,2)
      assert.deepEqual(record.parts,parts)
      assert.match(await fs.readFile(path.join(result.dir,'netlist.sp'),'utf8'),/^C1 .*1n/m)
      answer={parts:broken}
      await assert.rejects(run(),/AI 复核后仍有问题/)
      assert.equal(calls.length,2)
      answer={parts:[parts[0],{...parts[1],nets:['in','0']},parts[3]]}
      await assert.rejects(run(),/C1 缺失/)
      assert.equal(calls.length,2)
      answer={error:'BOOT_FEED_1 在图外'}
      await assert.rejects(run(),/BOOT_FEED_1 在图外/)
      assert.equal(calls.length,2)
      const ctrl = new AbortController()
      calls.length=0
      await assert.rejects(convertCircuit(settings,req,(_,label)=>{
        if(label.includes('AI 正在对照原图复核')) ctrl.abort()
      },ctrl.signal),{name:'AbortError'})
      assert.equal(calls.length,1)
      assert.deepEqual(await fs.readdir(path.dirname(result.dir)),[path.basename(result.dir)])
    } finally {globalThis.fetch=fetch}
  })

test('model boundary through bundled Analog Canvas to SVG and SPICE',
  {skip:process.env.TEST_ANALOG_CANVAS !== '1'}, async t => {
    const dir = await fixture(t)
    const { convertCircuit } = bundle(dir, 'circuitConversion')
    const root = path.join(dir, '论文库')
    await fs.mkdir(root)
    const pdfPath = path.join(root, '样例.pdf')
    await fs.writeFile(pdfPath, '')
    const settings = {lastVaultPath:root, activeProvider:'openai', openaiApiKey:'fixture'}
    const req = {pdfPath, page:2, image:'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAAB', hint:'', provider:'api'}
    const progress = []
    let requests = 0
    const fetch = globalThis.fetch
    try {
      globalThis.fetch = async (_, options) => {
        requests++
        assert.equal(JSON.parse(options.body).messages.at(-1).content[1].image_url.url, req.image)
        return Response.json({choices:[{message:{content:JSON.stringify({parts})}}]})
      }
      await assert.rejects(convertCircuit(settings, {...req,pdfPath:path.join(dir, 'outside.pdf')}, ()=>{}))
      const result = await convertCircuit(settings, req, p => progress.push(p))
      assert.equal(path.dirname(result.dir),path.join(root,'论文库_data','样例','电路图'))
      assert.match(await fs.readFile(path.join(result.dir, 'netlist.sp'),'utf8'),/R1 .*10k/i)
      assert.match(await fs.readFile(path.join(result.dir, 'schematic.svg'),'utf8'),/<svg /)
      await fs.access(path.join(result.dir, 'project.icproj.json'))
      assert.deepEqual(progress,[5,16,40,48,65,80,84,88,92])
      assert.equal(result.layout,'native-layout')
      assert.equal(requests,1)
      globalThis.fetch = async () => Response.json({choices:[{message:{content:'bad'}}]})
      await assert.rejects(convertCircuit(settings, req, ()=>{}), /JSON/)
      assert.equal((await fs.readdir(path.dirname(result.dir))).length, 1)
    } finally { globalThis.fetch = fetch }
  })

test('note drafts survive navigation, append, same-file Ctrl+S, edits in flight and I/O failure', async t => {
  const dir = await fixture(t)
  const outfile = path.join(dir,'store.cjs')
  buildSync({entryPoints:['src/renderer/src/store/useAppStore.ts'], outfile, bundle:true,platform:'node',
    format:'cjs',alias:{'@shared':path.resolve('src/shared')}})
  const { useAppStore, flushNotes } = require(outfile)
  const get = useAppStore.getState
  const writes = []
  const db = {'A.md':'old','B.md':'B'}
  const writer = async (key,text) => { writes.push([key,text]); db[key]=text; return true }
  const notes = {write:writer, read:async file => db[file], getForPdf:async (_,pdf) => {
    const file = pdf.replace('.pdf','.md')
    return {notePath:file,content:db[file]}
  }}
  globalThis.sessionStorage={setItem(){}}
  globalThis.window={paperApi:{notes, annotations:{get:async()=>[{page:1}]},sidecar:{pdfMeta:async()=>({page_count:2})},
    paperWorkspace:{load:async()=>({})},wm:{broadcastState(){}},vault:{scan:async()=>[]}}}
  const reset = () => useAppStore.setState({activePdfPath:'A.pdf',vaultPath:dir,paperNoteDirty:true,
    paperNoteContent:'NEW DRAFT',paperNotePath:'A.md',activeNotePath:null,noteDirty:false,
    settings:{enabledRightTabs:[]},refreshTranslationCache:async()=>{},refreshTranslationJobs:async()=>{},showToast:()=>{}})
  try {
    reset()
    await get().openPdf('B.pdf')
    assert.equal(db['A.md'],'NEW DRAFT')
    assert.equal(get().paperNotePath,'B.md')
    reset()
    db['A.md']='OLD'
    await get().appendToCurrentPaperNote('excerpt')
    assert.equal(db['A.md'],'NEW DRAFT\n\nexcerpt\n')
    reset()
    writes.length=0
    useAppStore.setState({activeNotePath:'a.MD',activeNoteContent:'OLD',activePdfPath:null})
    await get().saveAllChanges()
    assert.deepEqual(writes,[['A.md','NEW DRAFT']])
    assert.equal(get().activeNoteContent,'NEW DRAFT')
    get().setActiveNoteContent('changed in left')
    assert.equal(get().paperNoteContent,'changed in left')
    await flushNotes()
    reset()
    const first=get().savePaperNote()
    get().setPaperNoteContent('newer while saving')
    await first
    assert.equal(db['A.md'],'newer while saving')
    assert.equal(get().paperNoteDirty,false)
    reset()
    notes.write=async()=>{throw Error('DISK_FULL')}
    await get().openPdf('B.pdf')
    assert.equal(get().activePdfPath,'A.pdf')
    assert.equal(get().paperNoteDirty,true)
    notes.write=writer
    assert.equal(await flushNotes(),true)
  } finally { delete globalThis.window; delete globalThis.sessionStorage }
})

test('duplicate PDFs keep separate directories across scans and never inherit an ambiguous old folder', async t => {
  const root = await fixture(t)
  const vault = bundle(root,'vault')
  const file = rel => path.join(root,rel)
  for (const rel of ['一/A.pdf','二/A.pdf','三/B.pdf','索引.pdf']) {
    await fs.mkdir(path.dirname(file(rel)),{recursive:true})
    await fs.writeFile(file(rel),'')
  }
  vault.scanVault(root)
  const data = rel=>vault.getPaperDataDir(root,file(rel))
  assert.notEqual(data('一/A.pdf'),data('二/A.pdf'))
  assert.notEqual(path.basename(data('一/A.pdf')),'A')
  assert.notEqual(path.basename(data('索引.pdf')),'索引')
  assert.equal(path.basename(data('三/B.pdf')),'B')
  await fs.writeFile(file('B.pdf'),'')
  vault.scanVault(root)
  assert.notEqual(data('三/B.pdf'),data('B.pdf'))
  assert.equal(path.basename(data('三/B.pdf')),'B')
  vault.appendToPaperNote(root,file('一/A.pdf'),'ONLY_ONE')
  assert.doesNotMatch(vault.getOrInitPaperNote(root,file('二/A.pdf')).content,/ONLY_ONE/)
})

test('incremental indexing reads only the edited source, rejects unrelated markdown and respects manual tags', async t => {
  const root=await fixture(t)
  const name=path.basename(root)+'_data'
  const note=name+'/a/笔记1.md'
  const tagFile=name+'/a/keywords-'+createHash('sha256').update('a.pdf').digest('hex').slice(0,16)+'.json'
  for (const rel of ['a.pdf','b.pdf','private/临时.md','other.md',note,name+'/b/笔记2.md','笔记/随记.md']) {
    await fs.mkdir(path.dirname(path.join(root,rel)),{recursive:true})
    await fs.writeFile(path.join(root,rel),rel.endsWith('.md')?'# test\nbody':'')
  }
  const idx=new PaperIndex(root)
  await idx.build()
  const file=path.join(indexFolder(root),'papers.jsonl')
  const read=async()=> (await fs.readFile(file,'utf8')).trim().split('\n').map(s=>JSON.parse(s))
  const rows=await read()
  assert.equal(rows.length,3)
  assert.equal(rows.find(row=>!row.pdf).ragEligible,false)
  assert.ok(!JSON.stringify(rows).includes('临时'))
  const manual=['方向甲','方法乙','创新丙']
  await fs.writeFile(path.join(root,tagFile),JSON.stringify(manual))
  await fs.writeFile(path.join(root,note),'# New heading\nbody')
  const readdir=fs.readdir, readFile=fs.readFile
  const touched=[]
  try {
    fs.readdir=async()=>assert.fail('unexpected directory walk')
    fs.readFile=(file,...args)=>{ touched.push(file);return readFile(file,...args) }
    await idx.build(new Set([note,tagFile]))
  } finally {fs.readdir=readdir; fs.readFile=readFile}
  assert.ok(!touched.some(p=>p.endsWith('笔记2.md')))
  const updated=(await read()).find(row=>row.pdf==='a.pdf')
  assert.deepEqual(updated.tags,manual)
  assert.equal(updated.documents[0].outline[0].heading[0],'New heading')
})

test('CLI preserves structured errors even after partial output and hides the stdin banner',async t=>{
  const dir=await fixture(t)
  const fake=path.join(dir,'cli.cjs')
  const outfile=path.join(dir,'client.cjs')
  await fs.writeFile(fake,[
    "process.stdin.resume();process.stdin.on('end',()=>{",
    "console.error('Reading prompt from stdin...')",
    "console.log(JSON.stringify({type:'item.completed',item:{type:'agent_message',text:'partial'}}))",
    "console.log(JSON.stringify({type:'turn.failed',error:{message:'REJECTED_FIXTURE'}}))",
    "process.exitCode=1})"].join('\n'))
  buildSync({entryPoints:['src/main/codexClient.ts'],outfile,bundle:true,platform:'node',format:'cjs',
    banner:{js:'const old=require;require=n=>n==="child_process"?{...old(n),spawn:(_,_a,opt)=>old(n).spawn(process.execPath,['+JSON.stringify(fake)+'],opt)}:old(n);'}})
  const client=new (require(outfile).CodexCliManager)()
  client.resolveBinary=()=>process.execPath
  const r=await client.runTurn({runId:'1',cwd:dir,prompt:'test',approvalMode:'read-only'},()=>{})
  assert.equal(r.ok,false)
  assert.match(r.error,/REJECTED_FIXTURE/)
  assert.doesNotMatch(r.error,/stdin/)
})

test('independent API routes only to the selected vision endpoint and never falls back',async t=>{
  const dir=await fixture(t)
  const api=bundle(dir,'aiClient')
  const settings={activeProvider:'openai',openaiApiKey:'GLOBAL',openaiModel:'CHAT',circuitModel:'VISION',
    circuitBaseUrl:'https://example.invalid/v1',circuitApiKey:'INDEPENDENT',circuitApiReasoningEffort:'high',
    circuitApiModels:{openai:'VISION-SHARED'}}
  const calls=[]
  const orig=globalThis.fetch
  try {
    globalThis.fetch=async(url,options)=>{
      calls.push({url,options})
      return Response.json({choices:[{message:{content:'ok'}}]})
    }
    const signal=new AbortController().signal
    await api.readCircuitImage(settings,'prompt','data:image/png;base64,AA==','openai',signal)
    assert.equal(calls[0].url,'https://example.invalid/v1/chat/completions')
    assert.equal(calls[0].options.headers.Authorization,'Bearer INDEPENDENT')
    assert.equal(JSON.parse(calls[0].options.body).model,'VISION')
    assert.equal(calls[0].options.redirect,'error')
    assert.equal(JSON.parse(calls[0].options.body).reasoning_effort,'high')
    await assert.rejects(api.readCircuitImage({...settings,circuitApiKey:''},'prompt','image','openai',signal),/API Key/)
    assert.equal(calls.length,1)
    await api.readCircuitImage({...settings,circuitBaseUrl:'https://example.invalid'},'prompt','data:image/png;base64,AA==','gemini',signal)
    assert.match(calls[1].url,/v1beta\/models\/VISION/)
    assert.equal(JSON.parse(calls[1].options.body).contents[0].parts[0].inlineData.data,'AA==')
    assert.equal(JSON.parse(calls[1].options.body).generationConfig.thinkingConfig.thinkingBudget,12288)
    assert.doesNotMatch(JSON.stringify(calls),/GLOBAL|CHAT/)
    await api.readCircuitImage(settings,'prompt','data:image/png;base64,AA==','api',signal)
    assert.equal(JSON.parse(calls[2].options.body).model,'VISION-SHARED')
    assert.equal(calls[2].options.headers.Authorization,'Bearer GLOBAL')
    assert.equal(api.circuitProvider({...settings,circuitApiModels:{}},'api').model,'CHAT')
    assert.equal(settings.openaiModel,'CHAT')
  } finally {globalThis.fetch=orig}
})

test('circuit secret is session-only without OS encryption and cleared on host change', async t=>{
  const dir=await fixture(t)
  const outfile=path.join(dir,'secrets.cjs')
  buildSync({entryPoints:['src/main/vault.ts'],outfile,bundle:true,platform:'node',format:'cjs',external:['electron'],
    banner:{js:'const old=require;require=n=>n==="electron"?{app:{getPath:()=>__dirname}}:old(n);'}})
  const vault=require(outfile)
  vault.saveSettings({circuitBaseUrl:'https://one.invalid',circuitApiKey:'NEVER_CLEAR_TEXT',circuitMode:'openai'})
  assert.equal(vault.loadSettings().circuitApiKey,'NEVER_CLEAR_TEXT')
  assert.doesNotMatch(await fs.readFile(path.join(dir,'paper-studio-settings.json'),'utf8'),/NEVER_CLEAR_TEXT/)
  assert.equal(vault.buildSettingsExportBundle({sections:['ai']}).settings.circuitApiKey,undefined)
  vault.applyImportedSettingsConfig({circuitBaseUrl:'https://two.invalid'})
  assert.equal(vault.loadSettings().circuitApiKey,'')
})

test('bundled self-test, missing bundle, cancellation and MOS default warnings', {skip:process.env.TEST_ANALOG_CANVAS!=='1'}, async t=>{
  const dir=await fixture(t)
  const {testCircuit,convertCircuit}=bundle(dir,'circuitConversion')
  const {exportCircuit,findCanvas}=bundle(dir,'analogCanvas')
  await assert.rejects(findCanvas(dir),/内置组件/)
  assert.match(await testCircuit({},process.cwd()),/本地绘图通过/)
  const pdfPath=path.join(dir,'demo.pdf')
  await fs.writeFile(pdfPath,'')
  const controller=new AbortController()
  controller.abort()
  await assert.rejects(convertCircuit({lastVaultPath:dir},{pdfPath,page:1,image:'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAAB',provider:'codex'},()=>{},controller.signal),{name:'AbortError'})
  const project=path.join(dir,'MOS')
  await fs.mkdir(project)
  const mos=JSON.stringify({parts:[
    {type:'port',ref:'VIN',x:0,y:1,nets:['in']},{type:'port',ref:'VOUT',x:2,y:1,nets:['out']},
    {type:'nmos',ref:'M1',x:1,y:2,nets:['out','in','0']},
    {type:'resistor',ref:'R1',x:1,y:1,nets:['vdd','out'],value:'10k'},
    {type:'vdd-port',ref:'VDD',x:1,y:0,nets:['vdd']},{type:'ground',ref:'GND',x:1,y:3,nets:['0']}
  ]})
  assert.ok((await exportCircuit(await findCanvas(),project,mos,()=>{})).warnings>0)
  assert.match(await fs.readFile(path.join(project,'netlist.sp'),'utf8'),/\* CHECK M1/)
  assert.match(await fs.readFile(path.join(project,'识别说明.txt'),'utf8'),/M1.*默认/)
})

test('circuit auto mode ignores desktop defaults, retries only an explicit model rejection and respects manual choice',async t=>{
  const dir=await fixture(t)
  const before={home:process.env.CODEX_HOME,bin:process.env.CODEX_CLI_PATH}
  process.env.CODEX_HOME=dir
  process.env.CODEX_CLI_PATH=process.execPath
  t.after(()=>{
    if(before.home===undefined) delete process.env.CODEX_HOME
    else process.env.CODEX_HOME=before.home
    if(before.bin===undefined) delete process.env.CODEX_CLI_PATH
    else process.env.CODEX_CLI_PATH=before.bin
  })
  const model=(slug,priority)=>({slug,priority,visibility:'list',input_modalities:['text','image']})
  await fs.writeFile(path.join(dir,'config.toml'),'model = "desktop-unavailable"')
  await fs.writeFile(path.join(dir,'models_cache.json'),JSON.stringify({models:[
    model('desktop-unavailable',0),
    {...model('text-only',1),input_modalities:['text']},model('vision-ok',3),model('vision-stale',2)
  ]}))
  const out=path.join(dir,'auto.cjs')
  const fake=path.join(dir,'fake.cjs')
  const log=path.join(dir,'models.log')
  const response=JSON.stringify({parts})
  await fs.writeFile(fake,[
    "const model=process.argv[2]",
    "if(process.argv[3]!=="+JSON.stringify('model_reasoning_effort="high"')+")throw Error('unexpected reasoning effort')",
    "require('fs').appendFileSync("+JSON.stringify(log)+",model+'\\n')",
    "process.stdin.resume();process.stdin.on('end',()=>{",
    "if(model==='vision-ok'){console.log(JSON.stringify({type:'item.completed',item:{type:'agent_message',text:"+JSON.stringify(response)+"}}));return}",
    "const message=model==='limited'?'429 rate limit':\"The '\"+model+\"' model is not supported when using Codex with a ChatGPT account.\"",
    "console.log(JSON.stringify({type:'turn.failed',error:{message}}));process.exitCode=1})"
  ].join('\n'))
  const mock='const old=require;require=n=>n==="electron"?{}:n==="child_process"?{...old(n),spawn:(_,a,opt)=>old(n).spawn(process.execPath,['+
    JSON.stringify(fake)+',a[a.indexOf("-m")+1],a.find(s=>s.startsWith("model_reasoning_effort="))],opt)}:n==="node:child_process"?{...old(n),execFile:(_bin,_args,_opts,cb)=>cb(null,{stdout:JSON.stringify({models:['+
    [model('vision-ok',1),model('vision-stale',2),model('limited',3)].map(m=>JSON.stringify(m)).join(',')+']})})}:old(n);'
  buildSync({entryPoints:['src/main/circuitConversion.ts'],outfile:out,bundle:true,platform:'node',format:'cjs',
    alias:{'@shared':path.resolve('src/shared')},external:['electron'],banner:{js:mock}})
  const {testCircuit}=require(out)
  const image='data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAAB'
  const testImage=circuitCodexModel=>testCircuit({circuitMode:'codex',codexModel:'desktop-unavailable',circuitCodexEffort:'high',circuitCodexModel},process.cwd(),image)
  assert.match(await testImage(''), /vision-ok/)
  assert.match(await testImage(''), /vision-ok/)
  await assert.rejects(testImage('pinned-unavailable'), /切回自动/)
  await fs.writeFile(path.join(dir,'models_cache.json'),JSON.stringify({models:[model('limited',0),model('vision-ok',2)]}))
  await assert.rejects(testImage(''),/429/)
  assert.deepEqual((await fs.readFile(log,'utf8')).trim().split('\n'),['vision-stale','vision-ok','vision-ok','pinned-unavailable','limited'])
})

test('AGY task routing, model variants, image isolation, quota and cancellation without an account', async t => {
  const dir = await fixture(t)
  const fake = path.join(dir,'fake.cjs')
  const log = path.join(dir,'requests.jsonl')
  await fs.writeFile(fake,[
    "const fs=require('fs'), args=process.argv.slice(2), model=args[args.indexOf('--model')+1]",
    "const payload=JSON.parse(fs.readFileSync(0,'utf8')), prompt=payload.message.content",
    "const image=fs.readdirSync('.').find(f=>f.endsWith('.png'))",
    "const entry={args,model,cwd:process.cwd(),prompt,image:image&&fs.readFileSync(image).toString('base64')}",
    "fs.appendFileSync("+JSON.stringify(log)+",JSON.stringify(entry)+'\\n')",
    "if (model==='hang') setTimeout(()=>{},15000)",
    "else if (model==='limited') console.log(JSON.stringify({event:'result',result:{status:'ERROR',error:'quota exhausted',response:'partial'}}))",
    "else console.log(JSON.stringify({event:'result',result:{status:'SUCCESS',response:image?"+JSON.stringify(JSON.stringify({parts}))+":'模拟回复'}}))"
  ].join('\n'))
  // Substitute the executable at the process boundary. No real CLI is spawned.
  const mock = 'const orig=require;require=n=>n==="electron"?{}:n==="child_process"?{...orig(n),spawn:(_,a,o)=>orig(n).spawn(process.execPath,['+
    JSON.stringify(fake)+',...a],o)}:orig(n);'
  function load(name){
    const outfile = path.join(dir,name+'.cjs')
    buildSync({entryPoints:['src/main/'+name+'.ts'],outfile,bundle:true,platform:'node',format:'cjs',
      alias:{'@shared':path.resolve('src/shared')},external:['electron'],banner:{js:mock}})
    return require(outfile)
  }
  const previous = process.env.AGY_CLI_PATH
  process.env.AGY_CLI_PATH=process.execPath
  t.after(()=>{if(previous===undefined) delete process.env.AGY_CLI_PATH; else process.env.AGY_CLI_PATH=previous})
  const api=load('aiClient'), {testCircuit}=load('circuitConversion'), {runAgyTask}=load('agyClient')
  const settings={generalEngine:'agy',agyModel:'fixture-low',agyApprovalMode:'full-access'}
  const calls=()=>fs.readFile(log,'utf8').then(s=>s.trim().split('\n').map(x=>JSON.parse(x)))
  const replies=await Promise.all([
    api.quickTranslateSelection(settings,'一段原文'),
    api.generateStructuredNote(settings,'论文',['摘录内容']),
    api.chatWithPaper(settings,[{role:'user',content:'问题正文'}],'论文')
  ])
  assert.deepEqual(replies,Array(3).fill('模拟回复'))
  const image='data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAAB'
  assert.match(await testCircuit({...settings,circuitMode:'agy',circuitAgyModel:'vision-high'},process.cwd(),image),/AGY CLI · vision-high/)
  await assert.rejects(runAgyTask('limited','limited'),/额度/)
  const ctrl=new AbortController()
  const waiting=runAgyTask('hold','hang',ctrl.signal)
  for(let n=0;n<100 && (await calls()).length<6;n++) await wait(30)
  ctrl.abort()
  await assert.rejects(waiting,{name:'AbortError'})
  const rows=await calls()
  assert.equal(rows.length,6)
  assert.equal(new Set(rows.map(r=>r.cwd)).size,6)
  assert.equal(rows[3].image,image.split(',')[1])
  for(const text of ['一段原文','摘录内容','问题正文']) assert.ok(rows.some(r=>r.prompt.includes(text)&&r.model==='fixture-low'))
  for(const row of rows){
    assert.ok(row.args.includes('--sandbox')&&!row.args.includes('--dangerously-skip-permissions'))
    assert.ok(JSON.parse(row.args[row.args.indexOf('--settings')+1]).permissions.deny.includes('command(*)'))
    await assert.rejects(fs.stat(row.cwd),{code:'ENOENT'})
  }
})

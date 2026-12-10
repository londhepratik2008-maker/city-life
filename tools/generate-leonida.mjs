// Leonida map generator — spec: 300x400 tiles @128px, GTA1-style top-down.
// Usage: node tools/generate-leonida.mjs
// Outputs: leonida_map.json (canonical) + leonida_map.js (window.LEONIDA_MAP, file:// safe)
import { writeFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { dirname, join } from 'node:path';

const W = 300, H = 400, TILE = 128;
const WATER_DEEP=0, WATER_SHALLOW=1, SAND=2, GRASS=3, MUD=4, DIRT=5, SIDEWALK=6, ROAD=7, BRIDGE=8, CONCRETE=9;

// seeded RNG (mulberry32) — deterministic map every run
let seed = 0x1e041da;
function rnd(){ seed|=0; seed=(seed+0x6D2B79F5)|0; let t=Math.imul(seed^(seed>>>15),1|seed); t=(t+Math.imul(t^(t>>>7),61|t))^t; return ((t^(t>>>14))>>>0)/4294967296; }
const ri=(a,b)=>a+Math.floor(rnd()*(b-a+1));
const pick=a=>a[Math.floor(rnd()*a.length)];

const grid = Array.from({length:H},()=>new Uint8Array(W).fill(WATER_DEEP));
const at=(x,y)=>(x<0||y<0||x>=W||y>=H)?WATER_DEEP:grid[y][x];
const set=(x,y,v)=>{ if(x>=0&&y>=0&&x<W&&y<H) grid[y][x]=v; };
const inRect=(x,y,x1,y1,x2,y2)=>x>=x1&&x<=x2&&y>=y1&&y<=y2;
function fillRect(x1,y1,x2,y2,v){ for(let y=y1;y<=y2;y++)for(let x=x1;x<=x2;x++)set(x,y,v); }
function pointInPoly(x,y,poly){ let inside=false; for(let i=0,j=poly.length-1;i<poly.length;j=i++){ const [xi,yi]=poly[i],[xj,yj]=poly[j]; if(((yi>y)!==(yj>y))&&(x<(xj-xi)*(y-yi)/(yj-yi)+xi)) inside=!inside; } return inside; }

// ---- 1. Landmass ---------------------------------------------------------
const mainland=[[20,0],[265,0],[265,190],[255,230],[255,295],[215,315],[140,315],[90,290],[65,240],[50,175],[20,110]];
for(let y=0;y<H;y++)for(let x=0;x<W;x++) if(pointInPoly(x,y,mainland)) set(x,y,GRASS);

// Lake Leonida: ellipse carve + 2-tile sand/mud ring
for(let y=120;y<=210;y++)for(let x=120;y<=210&&x<=215;x++){
  const inner=((x-165)/38)**2+((y-165)/32)**2<=1;
  const outer=((x-165)/40)**2+((y-165)/34)**2<=1;
  if(inner) set(x,y,WATER_DEEP);
  else if(outer) set(x,y, y>=165?MUD:SAND);
}
// Vice Beach barrier islands + east sand strip
fillRect(272,185,288,255,GRASS); fillRect(272,262,288,312,GRASS);
fillRect(284,185,290,312,SAND);
// Starfish / Venetian islands + Vice Port
fillRect(258,268,263,276,GRASS); fillRect(265,270,270,276,GRASS);
fillRect(256,282,270,294,CONCRETE);
// Leonida Keys
const KEYS=[[215,325,238,334],[175,342,202,350],[132,358,162,366],[80,372,112,382]];
for(const [x1,y1,x2,y2] of KEYS){
  fillRect(x1,y1,x2,y2,GRASS);
  for(let x=x1;x<=x2;x++){ set(x,y1,SAND); set(x,y2,SAND); }
  for(let y=y1;y<=y2;y++){ set(x1,y,SAND); set(x2,y,SAND); }
}
// Coastal smoothing pass (snapshot-based)
{
  const snap=grid.map(r=>Uint8Array.from(r));
  const near=(x,y,test,r=2)=>{ for(let dy=-r;dy<=r;dy++)for(let dx=-r;dx<=r;dx++){ const nx=x+dx,ny=y+dy; if(nx>=0&&ny>=0&&nx<W&&ny<H&&test(snap[ny][nx])) return true; } return false; };
  for(let y=0;y<H;y++)for(let x=0;x<W;x++){
    if(snap[y][x]===WATER_DEEP && near(x,y,v=>v===GRASS||v===MUD||v===CONCRETE)) set(x,y,WATER_SHALLOW);
  }
  for(let y=0;y<H;y++)for(let x=0;x<W;x++){
    if(grid[y][x]===GRASS && (x>230||y>295) && near(x,y,v=>v===WATER_SHALLOW)) set(x,y,SAND);
  }
}

// ---- 2. Districts --------------------------------------------------------
const DISTRICTS=[
 {id:'mount_kalaga',  name:'Mount Kalaga',        box:[20,0,265,75],    block:[24,24], floors:[1,1], roofs:['cabin','ranger'],      density:0.015},
 {id:'ambrosia',      name:'Ambrosia & Heartland',box:[70,76,220,145],  block:[16,16], floors:[1,2], roofs:['warehouse','smalltown'], density:0.16},
 {id:'port_gellhorn', name:'Port Gellhorn',       box:[45,146,115,235], block:[10,12], floors:[1,3], roofs:['industrial','motel'],    density:0.6},
 {id:'grassrivers',   name:'Grassrivers',         box:[75,210,205,315], block:[0,0],   floors:[1,1], roofs:['shack'],                  density:0.05},
 {id:'downtown_vice', name:'Downtown Vice City',  box:[210,215,255,295],block:[8,10],  floors:[4,6], roofs:['concrete_ac','glass'],   density:0.95},
 {id:'vice_beach',    name:'Vice Beach',          box:[272,185,288,312],block:[6,8],   floors:[2,4], roofs:['art_deco_pastel'],       density:0.85},
 {id:'leonida_keys',  name:'Leonida Keys',        box:[80,325,238,382], block:[8,6],   floors:[1,2], roofs:['beach_resort','marina'], density:0.22},
];
function districtAt(x,y){
  // priority order: small/urban districts first
  for(const id of ['downtown_vice','vice_beach','port_gellhorn','ambrosia','grassrivers','leonida_keys','mount_kalaga']){
    const d=DISTRICTS.find(d=>d.id===id),[a,b,c,e]=d.box;
    if(inRect(x,y,a,b,c,e)) return d;
  }
  return DISTRICTS[1]; // heartland default
}

// ---- 3. Highways (width 2 road + 1 sidewalk each side; bridge over water)
function drawSegment(x1,y1,x2,y2,{width=2,dirt=false}={}){
  const horiz=y1===y2, vert=x1===x2;
  const lo1=Math.min(x1,x2),hi1=Math.max(x1,x2),lo2=Math.min(y1,y2),hi2=Math.max(y1,y2);
  for(let y=lo1!==undefined?Math.min(y1,y2):0;y<=Math.max(y1,y2);y++){}
  const xs=horiz?[Math.min(x1,x2),Math.max(x1,x2)]:[x1,x1];
  const ys=vert?[Math.min(y1,y2),Math.max(y1,y2)]:[y1,y1];
  for(let y=Math.min(y1,y2)- (horiz?1:0); y<=Math.max(y1,y2)+(horiz?width:0); y++){
    for(let x=Math.min(x1,x2)-(vert?1:0); x<=Math.max(x1,x2)+(vert?width:0); x++){
      if(x<0||y<0||x>=W||y>=H) continue;
      const isRoad = horiz ? (y>=y1&&y<y1+width) : (x>=x1&&x<x1+width);
      const cur=grid[y][x], overWater=cur===WATER_DEEP||cur===WATER_SHALLOW;
      if(dirt){ if(isRoad) set(x,y,DIRT); continue; }
      if(isRoad) set(x,y, overWater?BRIDGE:ROAD);
      else if(overWater) set(x,y,BRIDGE);            // bridge deck carries its sidewalks over water
      else if(cur===GRASS||cur===SAND||cur===MUD) set(x,y,SIDEWALK);
    }
  }
}
const HSEG=(y,x1,x2)=>drawSegment(x1,y,x2,y,{width:2});
const VSEG=(x,y1,y2)=>drawSegment(x,y1,x,y2,{width:2});
VSEG(235,0,305);                                   // I-95 East Coast Hwy
VSEG(235,305,330);                                 // -> Overseas Hwy start (bridge y316..324 over water)
for(const [x1,y1,x2,y2] of [[235,330,190,330],[190,330,190,346],[190,346,148,346],[148,346,148,362],[148,362,96,362],[96,362,96,377]])
  drawSegment(x1,y1,x2,y2,{width:2});
HSEG(205,235,280); HSEG(272,235,280); HSEG(288,235,268); // causeways
HSEG(205,65,235);                                  // Cross-State Hwy
VSEG(75,20,225);                                   // West Coast Hwy
HSEG(115,75,235);                                  // North Lake Loop
// Mount Kalaga dirt trails + Ambrosia rural roads
drawSegment(120,0,120,75,{width:1,dirt:true}); drawSegment(20,40,265,40,{width:1,dirt:true});
drawSegment(60,60,60,140,{width:1,dirt:true});
HSEG(110,90,190); VSEG(140,76,145);                // Ambrosia main street

// Grassrivers: 65% of grass -> mud swamp (roads/water untouched)
for(let y=210;y<=315;y++)for(let x=75;x<=205;x++) if(grid[y][x]===GRASS&&rnd()<0.65) set(x,y,MUD);

// ---- 4. Landmarks (override before buildings) -----------------------------
// Vice City International Airport
fillRect(195,265,222,288,CONCRETE);
fillRect(195,272,222,273,ROAD); fillRect(195,282,222,283,ROAD); // runways
// Ocean Drive: sidewalk x284, beach stays x285..289
for(let y=265;y<=305;y++) set(284,y,SIDEWALK);
// Port Gellhorn docks + piers jutting west
fillRect(46,170,58,205,CONCRETE);
for(const y of [176,186,196]) fillRect(40,y-1,45,y,CONCRETE);

// ---- 5. Secondary urban roads --------------------------------------------
function urbanRoads(box,bw,bh,width){
  const [x1,y1,x2,y2]=box;
  for(let x=x1+bw;x<x2;x+=bw) drawSegment(x,y1,x,y2,{width});
  for(let y=y1+bh;y<y2;y+=bh) drawSegment(x1,y,x2,y,{width});
}
urbanRoads(DISTRICTS.find(d=>d.id==='downtown_vice').box,8,10,2);
urbanRoads(DISTRICTS.find(d=>d.id==='port_gellhorn').box,10,12,1);
urbanRoads([108,84,172,136],16,16,1); // Ambrosia town grid
// Vice Beach: one N-S avenue (width 1 at x=278) + E-W streets every 8 (stop before beach strip)
drawSegment(278,185,278,312,{width:1});
for(let y=193;y<312;y+=8) drawSegment(272,y,283,y,{width:1});
// Keys: local streets perpendicular to Overseas Hwy on each key
for(const [x1,y1,x2,y2] of KEYS) for(let x=x1+6;x<x2;x+=8) drawSegment(x,y1,x,y2,{width:1});
// Sidewalk pass: grass adjacent to asphalt becomes sidewalk
{
  const snap=grid.map(r=>Uint8Array.from(r));
  for(let y=0;y<H;y++)for(let x=0;x<W;x++){
    if(snap[y][x]!==GRASS) continue;
    if([[1,0],[-1,0],[0,1],[0,-1]].some(([dx,dy])=>at(x+dx,y+dy)===ROAD)) set(x,y,SIDEWALK);
  }
}

// ---- 6. Buildings ----------------------------------------------------------
const buildings=[], occupied=new Uint8Array(W*H);
let bldgSeq=0;
const PALETTES={downtown_vice:['#c8ccd4','#9fb4c8','#d8c9a8','#b8c4cc'],vice_beach:['#f6c9d8','#a8e0d8','#f9e2ae','#c9b8f0','#f5f0e6'],port_gellhorn:['#b09a80','#8a9a8a','#a88a70'],ambrosia:['#d8c8a8','#b8a888','#c4b498'],mount_kalaga:['#8a6a4a','#6a5a44'],grassrivers:['#9a8266','#7a6a52'],leonida_keys:['#f2e2c0','#bfe3e0','#f6d8c8']};
function addBuilding(districtId,x,y,w,h,floors,{roofType,hasHelipad=false,hasPool=false,name=null}={}){
  const id='bldg_'+String(++bldgSeq).padStart(3,'0');
  const b={id,district:districtId,x,y,w,h,floors,roofType:roofType||pick(districtAt(x,y).roofs),
    color:pick(PALETTES[districtId]||PALETTES.ambrosia),hasHelipad,hasPool,
    collisionBox:{x:x*TILE,y:y*TILE,w:w*TILE,h:h*TILE}};
  if(name)b.name=name;
  buildings.push(b);
  for(let yy=y-1;yy<y+h+1;yy++)for(let xx=x-1;xx<x+w+1;xx++) if(xx>=0&&yy>=0&&xx<W&&yy<H) occupied[yy*W+xx]=1; // 1-tile alley
  return b;
}
const freeForBuilding=(x,y,w,h,allowed)=>{
  for(let yy=y;yy<y+h;yy++)for(let xx=x;xx<x+w;xx++){
    if(xx<0||yy<0||xx>=W||yy>=H||occupied[yy*W+xx])return false;
    if(!allowed.includes(grid[yy][xx]))return false;
  } return true;
};
// Hardcoded landmark buildings
addBuilding('starfish',259,269,3,4,1,{roofType:'luxury_villa',hasPool:true,name:'Starfish Mansion West'});
addBuilding('starfish',266,269,3,4,1,{roofType:'luxury_villa',hasPool:true,name:'Starfish Mansion East'});
addBuilding('downtown_vice',202,266,14,5,2,{roofType:'airport_terminal',name:'Vice City International Airport Terminal'});
for(let y=265;y<=301;y+=5) addBuilding('vice_beach',279,y,3,4,2,{roofType:'art_deco_pastel',hasPool:rnd()<0.5}); // Ocean Drive hotels
// Procedural per-district lots (15% of attempts become parks/lots simply by denial)
const BUILDING_CAPS={mount_kalaga:40,ambrosia:120,port_gellhorn:90,grassrivers:55,downtown_vice:70,vice_beach:45,leonida_keys:45};
for(const d of DISTRICTS){
  const [x1,y1,x2,y2]=d.box, area=(x2-x1+1)*(y2-y1+1);
  const attempts=Math.floor(area*d.density*2.2);
  let placed=0;
  for(let i=0;i<attempts&&placed<BUILDING_CAPS[d.id];i++){
    if(rnd()<0.15) continue; // reserved park / parking lot block
    const w=ri(3,Math.min(6,x2-x1)), h=ri(3,Math.min(8,y2-y1));
    const x=ri(x1,Math.max(x1,x2-w)), y=ri(y1,Math.max(y1,y2-h));
    const allowed = d.id==='grassrivers' ? [GRASS,MUD,SIDEWALK]
      : d.id==='vice_beach' ? [GRASS,SIDEWALK]
      : d.id==='port_gellhorn' ? [GRASS,SIDEWALK,CONCRETE]
      : d.id==='leonida_keys' ? [GRASS,SIDEWALK,SAND]
      : [GRASS,SIDEWALK];
    if(!freeForBuilding(x,y,w,h,allowed)) continue;
    // keep footprints off the east beach strip in Vice Beach
    if(d.id==='vice_beach' && x+w>284) continue;
    const floors=ri(d.floors[0],d.floors[1]);
    addBuilding(d.id,x,y,w,h,floors,{hasHelipad:d.id==='downtown_vice'&&floors>=5&&rnd()<0.35,
      hasPool:(d.id==='vice_beach'||d.id==='leonida_keys')&&rnd()<0.3});
    placed++;
  }
}

// ---- 7. Props ---------------------------------------------------------------
const props=[];
function prop(type,x,y,extra={}){ props.push({type,x,y,...extra}); }
for(let y=0;y<H;y++)for(let x=0;x<W;x++){
  const v=grid[y][x];
  if(v===SIDEWALK && (x+y)%6===0 && [[1,0],[-1,0],[0,1],[0,-1]].some(([dx,dy])=>at(x+dx,y+dy)===ROAD||at(x+dx,y+dy)===BRIDGE))
    prop('streetlight',x,y);
  if(v===GRASS){
    const d=districtAt(x,y);
    const p=d.id==='mount_kalaga'?0.14:d.id==='grassrivers'?0.05:0.015;
    if(rnd()<p) prop(d.id==='grassrivers'?'mangrove':'tree',x,y);
  }
  if(v===SAND&&x>=285&&x<=289&&y>=185&&y<=312){
    if(y%22===0)prop('lifeguard_tower',x,y); else if(rnd()<0.12)prop(pick(['beach_umbrella','palm','palm']),x,y);
  }
}
// Traffic lights at 2x2 road intersections (deduplicated by block)
for(let y=0;y<H-1;y++)for(let x=0;x<W-1;x++){
  if(grid[y][x]===ROAD&&grid[y][x+1]===ROAD&&grid[y+1][x]===ROAD&&grid[y+1][x+1]===ROAD
     &&(at(x-1,y)!==ROAD||at(x-1,y+1)!==ROAD)){
    for(const [cx,cy] of [[x-1,y-1],[x+2,y-1],[x-1,y+2],[x+2,y+2]])
      if(at(cx,cy)===SIDEWALK) prop('traffic_light',cx,cy);
    y++; // skip next row of same intersection
  }
}
// Port containers (2x1) + cranes
function containers(x1,y1,x2,y2,n){ for(let i=0;i<n;i++){ const x=ri(x1,x2-1),y=ri(y1,y2); prop('container',x,y,{w:2,h:1,rot:rnd()<0.5?0:90,color:pick(['#c8543c','#3c6dc8','#3fae6a','#e0a83c','#8a8f98'])}); } }
containers(46,170,57,204,90); containers(256,282,269,293,40);
for(const [x,y] of [[48,172],[54,190],[260,284],[266,292]]) prop('crane',x,y);
prop('control_tower',220,268);
prop('airplane',200,271,{rot:90}); prop('airplane',210,280,{rot:90});

// ---- 8. Stats + output -------------------------------------------------------
const counts={}; for(let y=0;y<H;y++)for(let x=0;x<W;x++)counts[grid[y][x]]=(counts[grid[y][x]]||0)+1;
const byDistrict={},byProp={};
for(const b of buildings)byDistrict[b.district]=(byDistrict[b.district]||0)+1;
for(const p of props)byProp[p.type]=(byProp[p.type]||0)+1;

const map={meta:{name:'Leonida (GTA 1 style)',width:W,height:H,tileSize:TILE,seed:'0x1e041da',
  worldPixelWidth:W*TILE,worldPixelHeight:H*TILE,
  tileLegend:{0:'WATER_DEEP',1:'WATER_SHALLOW',2:'SAND_BEACH',3:'GRASS_TERRAIN',4:'MUD_SWAMP',5:'DIRT_ROAD',6:'SIDEWALK',7:'ROAD_ASPHALT',8:'BRIDGE_DECK',9:'CONCRETE_LOT'},
  districts:DISTRICTS.map(d=>({id:d.id,name:d.name,box:d.box,block:d.block,floors:d.floors}))},
  groundGrid:grid.map(r=>Array.from(r)),buildings,props};

const root=dirname(fileURLToPath(import.meta.url)), outDir=join(root,'..');
const json=JSON.stringify(map);
writeFileSync(join(outDir,'leonida_map.json'),json);
writeFileSync(join(outDir,'leonida_map.js'),'window.LEONIDA_MAP='+json+';\n');
console.log(JSON.stringify({map:'leonida_map.json',tiles:W*H,
  tileCounts:counts,buildings:buildings.length,buildingsByDistrict:byDistrict,
  props:props.length,propsByType:byProp,
  jsonKB:Math.round(json.length/1024)},null,2));

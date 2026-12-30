import { spawn } from "node:child_process";
import { StableExtractor, cardName } from "./extractor";
import assert from "node:assert/strict";
const files=process.argv.slice(2);
const times=[104.08,172.83,262.28,335.57,390.67,443.92,479,508,606.93,744.05,104.42,197.60];
// Lectura visual independiente a t+1,4 s.
const truth="Tc9c5s AdKh3h AhQd3d AcQdKs 2dTcJs 7h3d5d 4dAd9d Jc9d5s QdTh4h KhQd9h Td2sKh 8h3dQc".split(" ");
let errors=0;
console.log("video,t,referencia,errores_brutos,errores_estables,ms_confirmacion");
for (const [i,t] of times.entries()) {
 const v=i<10?0:1;
 const child=spawn("ffmpeg",["-loglevel","error","-threads","2","-ss",String(t-.1),"-i",files[v],"-vf","fps=30","-frames:v","51","-pix_fmt","rgba","-f","rawvideo","-"],{stdio:["ignore","pipe","inherit"]});
 const reader=new StableExtractor();
 const data=new Uint8ClampedArray(1080*2340*4);
 let used=0,frame=0,rawErrors=0,stableErrors=0,first=-1;
 for await(const chunk of child.stdout){
  let offset=0;
  while(offset<chunk.length){
   const n=Math.min(data.length-used,chunk.length-offset);
   data.set(chunk.subarray(offset,offset+n),used); used+=n;offset+=n;
   if(used<data.length)continue;
   used=0;
   const ms=frame++*1000/30;
   const {raw,table}=reader.read({width:1080,height:2340,data},ms);
   for(const state of [raw,table]){
    const names=state.board.slice(0,3).map(c=>c===null?"--":cardName(c));
    if(names.some((c,j)=>c!=="--" && c!==truth[i].slice(2*j,2*j+2))){
     if(state===raw)rawErrors++;else stableErrors++;
    }
    if(state===table && names.join("")===truth[i] && first<0) first=Math.round(ms-100);
   }
  }
 }
 assert.equal(frame,51);
 console.log([v+1,t,truth[i],rawErrors,stableErrors,first].join(","));
 if(first<0 || stableErrors)errors++;
}
assert.equal(errors,0);

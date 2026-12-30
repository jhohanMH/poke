import {execFileSync} from "node:child_process";
import {extras,LAYOUTS} from "./extractor";
import assert from "node:assert/strict";
// Referencias visuales. null exige silencio. En 448 hay dos importes cortados.
const rows:[number,number,string|null,number,number|null,number[]][]=[
 [1,105,null,4225,8150,[]],[1,126,"gris",320,null,[]],
 [1,168,"activo",320,null,[2759,3520,4640,5760,8000]],
 [1,182,"activo",5440,null,[1796,2720,4080,5440,8160]],
 [1,252,"gris",320,null,[]],[1,266,null,30560,16850,[]],[1,448,null,32360,null,[]],
 [2,133,"activo",.52,null,[.18,.26,.39,.52,.78]],
 [2,147,"activo",.52,null,[1.04,1.3,1.69,2.08]],[2,175,"activo",1.56,null,[]],
 [2,203,null,.42,.02,[]],[2,208,null,.42,.02,[]]];
let hit=0,miss=0,error=0;
for(const [v,t,fold,pot,side,sizes] of rows){
 const data=execFileSync("ffmpeg",["-v","error","-threads","2","-ss",String(t),"-i",process.argv[v+1],"-frames:v","1","-pix_fmt","rgba","-f","rawvideo","-"],{maxBuffer:12000000});
 const out=extras({width:1080,height:2340,data:new Uint8ClampedArray(data)},LAYOUTS[v-1])!;
 const expected=[fold,pot,side,...Array.from({length:5},(_,i)=>sizes[i]??null)];
 const got=[out.fold,out.pot_recogido,out.botes_laterales,...out.presets];
 got.forEach((n,i)=>{if(n!==null)n===expected[i]?hit++:error++;else if(expected[i]!==null)miss++});
 console.log(v,t,JSON.stringify(got),JSON.stringify(expected));
}
console.log({hit,miss,error});
assert.equal(error,0);
assert.equal(hit,42);
assert.equal(miss,0);

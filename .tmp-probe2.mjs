import { PixelBuffer } from "./src/engine/document/PixelBuffer.ts";
import { render25DSprite } from "./src/engine/tools/rotate3d.ts";
import { normalizeSpriteShape } from "./src/engine/tools/shapes3d.ts";
const size=32, q=8;
function sprite(color=[200,200,200]) {
  const b=new PixelBuffer(size,size);
  for(let y=q;y<size-q;y++)for(let x=q;x<size-q;x++)b.setPixel(x,y,color[0],color[1],color[2],255);
  return b;
}
const shape=(kind,over={})=>normalizeSpriteShape({kind,...over},{minU:q,maxU:size-q-1,minV:q,maxV:size-q-1},{width:size,height:size});
const base={pitchDeg:0,yawDeg:0,rollDeg:0,extrudeDepth:4,perspective:0,shadeDepth:true,supersample:true,outlineColor:null};
const count=b=>b.data.reduce((n,_,i)=>i%4===3&&b.data[i]>0?n+1:n,0);
const rows=b=>{const r=[];for(let y=0;y<size;y++){let n=0,min=size,max=-1;for(let x=0;x<size;x++)if(b.getPixel(x,y)[3]>0){n++;if(x<min)min=x;if(x>max)max=x;}r.push([n,min,max]);}return r;};
const src=sprite();
const sphere=shape("sphere",{segments:12,rings:8});
for(const yaw of [0,45,90,135,180]) console.log("sphere yaw",yaw,"cov",count(render25DSprite(src,{...base,yawDeg:yaw,shape:sphere})));
for(const pitch of [0,45,85]) {
  const out=render25DSprite(src,{...base,pitchDeg:pitch,shape:sphere});
  const bad=rows(out).filter(([n,min,max])=>n>0&&n!==max-min+1).length;
  console.log("sphere pitch",pitch,"cov",count(out),"rowsWithGaps",bad);
}
const graze=render25DSprite(src,{...base,yawDeg:85,shape:sphere});
console.log("sphere yaw85 cov",count(graze),"gaps",rows(graze).filter(([n,min,max])=>n>0&&n!==max-min+1).length);
// ellipsoid taller than wide
const ell=render25DSprite(src,{...base,shape:shape("ellipsoid",{sizeX:12,sizeY:26,sizeZ:8})});
let minY=size,maxY=-1,minX=size,maxX=-1;
for(let y=0;y<size;y++)for(let x=0;x<size;x++)if(ell.getPixel(x,y)[3]>0){minY=Math.min(minY,y);maxY=Math.max(maxY,y);minX=Math.min(minX,x);maxX=Math.max(maxX,x);}
console.log("ellipsoid bbox",maxX-minX+1,"x",maxY-minY+1);
// facet bands: distinct luma with directional lighting
function bands(shapeOpts){const out=render25DSprite(src,{...base,directionalLighting:true,lightAzimuthDeg:-35,lightElevationDeg:45,ambient:0.25,shape:shapeOpts});const set=new Set();for(let i=0;i<out.data.length;i+=4)if(out.data[i+3]>0)set.add(out.data[i]);return set.size;}
console.log("sphere facet bands",bands(shape("sphere",{segments:12,rings:8})),"smooth",bands(shape("sphere",{segments:12,rings:8,facetShading:false})));
console.log("ico0 bands",bands(shape("icosphere",{subdiv:0})),"ico smooth",bands(shape("icosphere",{subdiv:0,facetShading:false})));
// normal pass at front
const nrm=render25DSprite(src,{...base,shape:sphere,renderPass:"normal"});
console.log("normal center",nrm.getPixel(16,16).join(","), "edge", nrm.getPixel(9,16).join(","));
// depth pass
const dep=render25DSprite(src,{...base,shape:sphere,renderPass:"depth"});
console.log("depth center",dep.getPixel(16,16).join(","),"edge",dep.getPixel(9,16).join(","));
// height pass
const hei=render25DSprite(src,{...base,shape:sphere,renderPass:"height"});
console.log("height center",hei.getPixel(16,16).join(","));
// seam: two-tone sprite at yaw 180
const two=new PixelBuffer(size,size);
for(let y=q;y<size-q;y++)for(let x=q;x<size-q;x++){const left=x<16;two.setPixel(x,y,left?220:40,left?40:40,left?40:220,255);}
const s0=render25DSprite(two,{...base,yawDeg:0,shape:sphere});
const s180=render25DSprite(two,{...base,yawDeg:180,shape:sphere});
console.log("seam cov",count(s0),count(s180),"center180",s180.getPixel(16,16).join(","));
let dark=0;for(let y=0;y<size;y++){const p=s180.getPixel(15,y);if(p[3]>0&&p[0]+p[1]+p[2]<60)dark++;}
console.log("dark col",dark);

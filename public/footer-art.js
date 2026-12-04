(() => {
  const button = document.querySelector(".particle-logo");
  const canvas = button.querySelector("canvas");
  const still = button.querySelector(".logo-still");
  const ctx = canvas.getContext("2d");
  if (!ctx) return;
  const stamp = new Image();
  const mask = document.createElement("canvas");
  const maskCtx = mask.getContext("2d", {willReadFrequently:true});
  if (!maskCtx) return;
  const ink = ["#745027","#95612a","#b67c35","#d7983c","#edaf47","#f7c153","#ffcd62","#ffd878","#ffe39a","#fff0b8"];
  const groups = ink.map(() => []);
  let width = 0, height = 0, pitch = 5, raf = 0, lastDraw = 0, visible = false, ready = false;
  let cursor = null, wave = null;
  const motion = () => document.documentElement.dataset.motion === "on";
  const clamp = (x,a,b) => Math.max(a,Math.min(b,x));
  function draw(now) {
    ctx.clearRect(0,0,width,height);
    const age = cursor ? (now-cursor.time)/1000 : Infinity;
    const pulse = wave ? (now-wave.time)/1000 : Infinity;
    const strength = Math.max(0,1-age/.68);
    const hoverRadius = clamp(width*.12,58,156);
    const rim = pulse*(width*.77+110);
    for (let k=0;k<groups.length;k++) {
      ctx.fillStyle=ink[k];ctx.beginPath();
      for (const dot of groups[k]) {
        let x=dot.x, y=dot.y, gain=0;
        if (strength && Math.abs(x-cursor.x)<hoverRadius && Math.abs(y-cursor.y)<hoverRadius) {
          const dx=x-cursor.x,dy=y-cursor.y,dist=Math.hypot(dx,dy);
          const force=Math.max(0,1-dist/hoverRadius)**2*strength;
          const drift=(24+dot.seed*37)*force/Math.max(1,dist);
          x+=dx*drift-dy*drift*.28;
          y+=dy*drift+dx*drift*.28-force*7;
          gain=force;
        }
        if (wave && pulse<1.9) {
          const dx=dot.x-wave.x,dy=dot.y-wave.y,dist=Math.hypot(dx,dy);
          const band = (rim-dist)/Math.max(42,hoverRadius*1.25);
          if (band>0 && band<1) {
            const force=Math.sin(band*Math.PI*2)*(1-band)*(22+dot.seed*18);
            x+=dx/Math.max(1,dist)*force;y+=dy/Math.max(1,dist)*force;
            gain+=Math.abs(force)*.012;
          }
        }
        const r=dot.r*(1+gain*.25);
        ctx.moveTo(x+r,y);ctx.arc(x,y,r,0,Math.PI*2);
      }
      ctx.fill();
    }
  }
  function reset() {
    cancelAnimationFrame(raf);raf=0;lastDraw=0;cursor=null;wave=null;
    if(ready) draw(0);
  }
  function tick(time) {
    raf=0;
    if(!visible || !motion() || document.hidden) { reset(); return; }
    if(time-lastDraw>=1000/32) {
      lastDraw=time;
      if(cursor && time-cursor.time>690) cursor=null;
      if(wave && time-wave.time>1900) wave=null;
      draw(time);
    }
    if(cursor || wave) raf=requestAnimationFrame(tick);
  }
  function run() {
    if(visible && ready && motion() && !document.hidden && !raf) raf=requestAnimationFrame(tick);
  }
  function measure() {
    if (!stamp.complete || !stamp.naturalWidth) return;
    width=button.clientWidth;height=button.clientHeight;
    if(!width || !height) return;
    const density=Math.min(devicePixelRatio || 1,1.5);
    canvas.width=Math.round(width*density);canvas.height=Math.round(height*density);
    ctx.setTransform(canvas.width/width,0,0,canvas.height/height,0,0);
    // Rasterize the actual brand mark and the site's Geist wordmark into a shared grid.
    pitch=clamp(width/254,2.45,6.4);
    const cols=Math.ceil(width/pitch),rows=Math.ceil(height/pitch);
    mask.width=cols;mask.height=rows;
    const proportions=getComputedStyle(still);
    const letters = [
      {text:"J",size:100*Number(proportions.getPropertyValue("--letter-j"))},
      {text:"ar",size:100},
      {text:"X",size:100*Number(proportions.getPropertyValue("--letter-x"))}
    ];
    const metrics = letters.map(({text,size}) => {
      maskCtx.font="650 "+size+"px Geist, sans-serif";
      return maskCtx.measureText(text);
    });
    const spacing=2;
    const textWidth=metrics.reduce((sum,m)=>sum+m.width,spacing*2);
    const ascent=Math.max(...metrics.map(m=>m.actualBoundingBoxAscent));
    const descent=Math.max(...metrics.map(m=>m.actualBoundingBoxDescent));
    const box=Math.min(cols*.88/(textWidth+91),rows*.76/(ascent+descent));
    const icon=79*box,gap=12*box;
    const x0=(cols-icon-gap-textWidth*box)/2;
    const baseline=(rows+(ascent-descent)*box)/2;
    maskCtx.drawImage(stamp,x0,(rows-icon)/2,icon,icon);
    maskCtx.fillStyle="white";
    let left=x0+icon+gap;
    letters.forEach(({text,size},i)=>{
      maskCtx.font="650 "+size*box+"px Geist, sans-serif";
      maskCtx.fillText(text,left,baseline);
      left+=(metrics[i].width+spacing)*box;
    });
    const pixels=maskCtx.getImageData(0,0,cols,rows).data;
    function alpha(x,y) {
      if (x<0 || y<0 || x>=cols || y>=rows) return 0;
      const i=(y*cols+x)*4;
      // The actual SVG has opaque dark ink for the eye and nostril.
      return pixels[i]<65 ? 0 : pixels[i+3];
    }
    groups.forEach(group=>group.length=0);
    for(let y=0;y<rows;y++) for(let x=0;x<cols;x++) {
      const solid=alpha(x,y)>112;
      if(!solid && alpha(x-2,y-3)<160 && alpha(x-1,y-1)<160) continue;
      const px=x/cols,py=y/rows;
      const noise=Math.sin(x*19.27+y*71.19)*3586.29;
      const seed=noise-Math.floor(noise);
      const litEdge=solid && (alpha(x-1,y-1)<100 || alpha(x,y-2)<100);
      const ridge=(1+Math.cos(py*11.3+px*7.2+1.35*Math.sin(px*11.8)))/2;
      const relief=pixels[(y*cols+x)*4]<190 ? -1.5 : 0;
      const tone=solid ? clamp(2+relief+ridge*5.4+(1-py)*1.2+seed*.75+(litEdge?1.6:0),1,9) : .4+seed*1.5;
      const r=pitch*(solid ? .32+.135*ridge+.035*seed : .255+.05*seed);
      groups[Math.floor(tone)].push({x:(x+.5)*pitch,y:(y+.5)*pitch,r,seed});
    }
    ready=true;button.dataset.ready="";button.disabled=!motion();reset();
  }
  function point(event) {
    const r=button.getBoundingClientRect();
    return {x:event.clientX-r.left,y:event.clientY-r.top,time:performance.now()};
  }
  button.addEventListener("pointermove",event=>{
    if(!motion() || event.pointerType==="touch") return;
    cursor=point(event);run();
  },{passive:true});
  button.addEventListener("click",event=>{
    if(!motion()) return;
    wave=event.detail ? point(event) : {x:width/2,y:height/2,time:performance.now()};
    run();
  });
  const observer=new IntersectionObserver(([entry])=>{
    visible=entry.isIntersecting;
    if(!visible) reset();
  });
  observer.observe(button);
  new ResizeObserver(()=>{if(ready) measure();}).observe(button);
  new MutationObserver(()=>{button.disabled=!ready || !motion();reset();}).observe(document.documentElement,{attributes:true,attributeFilter:["data-motion"]});
  document.addEventListener("visibilitychange",()=>{if(document.hidden) reset();});
  const markReady=new Promise((ok,fail)=>{stamp.onload=ok;stamp.onerror=fail;stamp.src="jarx-mark.svg";});
  Promise.all([markReady,document.fonts.load("650 100px Geist")]).then(measure).catch(()=>{button.disabled=true;});
})();

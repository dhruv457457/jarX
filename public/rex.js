(() => {
  const FRAME_W = 116, FRAME_H = 70, HEIGHT = 132;
  const gold = "#ffd15c", cream = "#e2dfbc";

  function loadImage(path) {
    return new Promise((resolve, reject) => {
      const img = new Image();
      img.onload = () => resolve(img);
      img.onerror = reject;
      img.src = path;
    });
  }
  function ease(t) {
    t = Math.max(0, Math.min(1, t));
    return t * t * (3 - 2 * t);
  }
  function token(ctx, x, y, r, spin = 1) {
    const w = Math.max(1, Math.round(r * spin));
    ctx.fillStyle = "#977134"; ctx.fillRect(x-w,y-r+1,2*w+1,2*r-1);
    ctx.fillStyle = gold; ctx.fillRect(x-w+1,y-r,Math.max(1,2*w-1),2*r);
    ctx.fillStyle = "#ffefac"; ctx.fillRect(x-w+1,y-r,Math.max(1,w),1);
    ctx.fillStyle = "#8d692e"; ctx.fillRect(x,y-r+2,1,Math.max(1,2*r-4));
  }
  function line(ctx, x, y, xx, yy, color) {
    // Integer steps preserve the print grid even on diagonal comet trails.
    const length = Math.max(1,Math.abs(xx-x),Math.abs(yy-y));
    ctx.fillStyle = color;
    for (let i=0;i<=length;i++) {
      ctx.fillRect(Math.round(x+(xx-x)*i/length),Math.round(y+(yy-y)*i/length),1,1);
    }
  }
  function ground(ctx, x, y, radius) {
    ctx.fillStyle = "#111510";
    ctx.fillRect(x-radius,y,2*radius,2);
    ctx.fillStyle = "#393d30";
    for (let i=-radius;i<radius;i+=4) ctx.fillRect(x+i,y+2+(i%3===0?1:0),2,1);
  }
  function receiver(ctx, x, y, mode, quantity, blink) {
    ground(ctx,x,y+1,21);
    if (mode === "recipient") {
      ctx.fillStyle="#7c836b"; ctx.fillRect(x-17,y-23,32,22);
      ctx.fillStyle="#242b22"; ctx.fillRect(x-15,y-21,28,17);
      ctx.fillStyle="#c0c5a0"; ctx.fillRect(x-13,y-24,25,2);
      ctx.fillStyle="#535c49"; ctx.fillRect(x+4,y-15,12,7);
      ctx.fillStyle=blink ? gold : "#bdc49a"; ctx.fillRect(x+6,y-13,2,2);
      return;
    }
    const wall="#8a9982", shine="#d8ddbd";
    ctx.fillStyle="#252e26"; ctx.fillRect(x-14,y-26,28,24);
    ctx.fillStyle="#344033"; ctx.fillRect(x-11,y-29,22,29);
    ctx.fillStyle=wall;
    ctx.fillRect(x-15,y-24,2,21); ctx.fillRect(x+13,y-24,2,21);
    ctx.fillRect(x-12,y-3,25,2); ctx.fillRect(x-10,y-30,2,5); ctx.fillRect(x+9,y-30,2,5);
    line(ctx,x-10,y-28,x-15,y-23,shine); line(ctx,x+10,y-28,x+14,y-24,wall);
    for (let i=0;i<quantity;i++) {
      const cx=x+[-6,0,6,-3,4,0][i], cy=y-5-Math.floor(i/3)*4-(i===5?2:0);
      token(ctx,cx,cy,3,.95);
    }
    ctx.fillStyle=shine; ctx.fillRect(x-12,y-32,24,2);ctx.fillRect(x-11,y-23,1,12);
    ctx.fillStyle=blink ? gold : "#a69865";ctx.fillRect(x-12,y-30,24,2);ctx.fillRect(x+11,y-12,1,6);
    ctx.fillStyle="#586153";ctx.fillRect(x-11,y-2,22,1);
  }

  function install(button, atlas, colors, backdrop) {
    const collect = button.dataset.rex === "collect";
    const canvas = button.querySelector("canvas"), ctx = canvas.getContext("2d");
    if (!ctx) return;
    const caption = button.querySelector(".rex-caption");
    let width = 0, visible = false, frame = 0, lastTime = 0, elapsed = 0;
    let mode = collect ? "collect" : document.querySelector(".case-nav [aria-selected=true]").id.slice(4);
    let symbol = document.querySelector(".tokens button[aria-pressed=true]")?.textContent || "USDT";
    let intersectsOnce = false;
    let heat = 0, pointerTime = -Infinity, px = -1000, py = -1000;
    function labelScene() {
      if (caption) caption.textContent = mode === "inventory" ? symbol+" deposit" : mode === "basket" ? "USDT release" : "USDG payout";
    }
    const duration = 3450;
    const row = collect ? 1 : 0;
    function motion() { return document.documentElement.dataset.motion === "on"; }
    function stop() { cancelAnimationFrame(frame); frame=0; lastTime=0; }

    function dino(x,y,scale,step,scatter) {
      ctx.save();
      ctx.translate(x,y);ctx.scale(scale,scale);
      const lx=(px-x)/scale, ly=(py-y)/scale, radius=22;
      const close = scatter>.025 && lx>-radius && ly>-radius && lx<FRAME_W+radius && ly<FRAME_H+radius;
      if (close) {
        ctx.save(); ctx.beginPath();ctx.rect(-1,-1,FRAME_W+2,FRAME_H+2);
        ctx.moveTo(lx+radius,ly);ctx.arc(lx,ly,radius,0,Math.PI*2);
        ctx.clip("evenodd");
      }
      ctx.drawImage(atlas,step*FRAME_W,row*FRAME_H,FRAME_W,FRAME_H,0,0,FRAME_W,FRAME_H);
      if (close) {
        ctx.restore();
        for (let iy=Math.max(0,Math.floor(ly-radius));iy<Math.min(FRAME_H,ly+radius);iy++) {
          for (let ix=Math.max(0,Math.floor(lx-radius));ix<Math.min(FRAME_W,lx+radius);ix++) {
            const dx=ix-lx,dy=iy-ly,dist=Math.hypot(dx,dy);
            if (dist>radius+.4) continue;
            const offset=((row*FRAME_H+iy)*atlas.width+step*FRAME_W+ix)*4;
            if (!colors[offset+3]) continue;
            const force=scatter*Math.max(0,1-dist/radius)**2;
            const spread=(6+(ix*17+iy*7)%13)*force/Math.max(1,dist);
            ctx.fillStyle="rgb("+colors[offset]+","+colors[offset+1]+","+colors[offset+2]+")";
            ctx.fillRect(Math.round(ix+dx*spread),Math.round(iy+dy*spread-force*4),1,1);
          }
        }
      }
      ctx.restore();
    }
    function sparks(x,y,progress) {
      if (progress<=0 || progress>=1) return;
      for (let i=0;i<12;i++) {
        const a=i/12*6.283, r=(10+(i%3)*4)*progress;
        ctx.fillStyle=progress>.7 ? "#a08a53" : (i%3===0?cream:gold);
        ctx.fillRect(Math.round(x+Math.cos(a)*r),Math.round(y+Math.sin(a)*r+7*progress**2),1+(i%4===0?1:0),1);
      }
    }
    function draw() {
      if (!width) return;
      ctx.imageSmoothingEnabled=false;
      const p=elapsed/duration;
      const crop=Math.min(width,backdrop.width);
      const offset=collect ? .74 : .21;
      const skyX=Math.round((backdrop.width-crop)*offset);
      ctx.drawImage(backdrop,skyX,0,crop,HEIGHT,0,0,width,HEIGHT);
      const s = collect ? Math.min(1.36,width/210) : Math.min(1.1,width/230);
      const jx = Math.round(width*(collect ? .83 : .8)), floor=113;
      const startX=Math.round(Math.min(width*.14, jx-FRAME_W*s-15));
      const endX=Math.max(startX+8,jx-111*s-4);
      const march=ease(p/.66);
      const dx=Math.round(startX+(endX-startX)*march);
      const dy=Math.round(floor-64*s);
      const step=p>0 && p<.66 ? Math.floor(elapsed/125)%6 : (p>=.66?5:4);
      const fall=ease((p-.36)/.42);
      const blink=p>.74 && p<.91;
      ground(ctx,Math.round(dx+48*s),floor+1,Math.round(18*s));
      if (march>.07) {
        ctx.fillStyle="#686449";
        const traveled=dx-startX;
        for(let delta=10;delta<traveled;delta+=11) {
          const tx=Math.round(startX+42*s+delta);
          ctx.fillRect(tx,floor+2+(delta%2),3,1);
          ctx.fillRect(tx+2,floor+1+(delta%2),1,1);
        }
      }
      receiver(ctx,jx,floor,mode,mode==="basket"?(fall>.5?3:5):(fall>=.98?6:5),blink);
      dino(dx,dy,s,step,heat);
      let cx,cy;
      if (mode==="basket") {
        cx=Math.round(jx-29*fall);cy=Math.round(floor-34-20*Math.sin(Math.PI*fall)-6*fall);
      } else if (mode==="recipient") {
        cx=Math.round(dx+99*s+(jx-dx-99*s)*fall);cy=Math.round(floor-39-16*Math.sin(Math.PI*fall)+14*fall);
      } else {
        const drift=Math.min(66,width*.19,width-jx-8);
        cx=Math.round(jx+drift*(1-fall));cy=Math.round(15+fall*fall*(floor-45));
      }
      if (p<.78) {
        for (let i=1;i<5;i++) {
          const sx=mode==="basket"?i*2:mode==="recipient"?-i*2:i*2;
          line(ctx,cx+sx,cy-i*2,cx+sx+Math.sign(sx)*2,cy-i*2-2,i<3?"#b49a55":"#655b3e");
        }
        token(ctx,cx,cy,4,Math.max(.42,Math.abs(Math.cos(elapsed/185))));
      }
      const impactY=mode==="basket"?floor-39:floor-(mode==="recipient"?24:32);
      sparks(mode==="basket"?jx-28:jx,impactY,(p-.765)/.18);
      if (collect && p>.08 && p<.57) {
        const rain=(p-.08)/.49;
        for (let i=0;i<2;i++) {
          const age=(rain+i*.48)%1;
          const x=Math.round(width*(.57+i*.18)-age*28);
          const y=Math.round(4+age*age*37+i*5);
          line(ctx,x+7,y-6,x+1,y-1,"#86754e");
          token(ctx,x,y,2,.8);
        }
      }
    }
    function tick(time) {
      frame=0;
      if (!visible || !motion() || document.hidden) return;
      if (lastTime && time-lastTime<1000/24) {frame=requestAnimationFrame(tick);return;}
      if(lastTime) elapsed=Math.min(duration,elapsed+Math.min(100,time-lastTime));
      lastTime=time;
      heat=Math.max(0,Math.min(1,1-(time-pointerTime-120)/650));
      draw();
      if(elapsed<duration || heat>0) frame=requestAnimationFrame(tick);
      else lastTime=0;
    }
    function run(restart=false) {
      if (!visible || !motion() || document.hidden) return;
      if(restart) elapsed=0;
      if(!frame){lastTime=0;frame=requestAnimationFrame(tick);}
    }
    function paintAtPointer(event) {
      const rect=button.getBoundingClientRect();
      px=(event.clientX-rect.left)/rect.width*width;
      py=(event.clientY-rect.top)/rect.height*HEIGHT;
      pointerTime=performance.now();
      run();
    }
    function resize() {
      const w=Math.max(1,button.clientWidth),h=Math.max(1,button.clientHeight);
      width=Math.round(HEIGHT*w/h);
      canvas.width=width;canvas.height=HEIGHT;
      draw();
    }
    function updateMotion() {
      button.disabled=!motion();
      if (!motion() || document.hidden) {stop();heat=0;draw();}
      else if (visible && elapsed<duration) run();
    }
    new ResizeObserver(resize).observe(button);
    new MutationObserver(updateMotion).observe(document.documentElement,{attributes:true,attributeFilter:["data-motion"]});
    document.addEventListener("visibilitychange",updateMotion);
    new IntersectionObserver(([entry])=>{
      visible=entry.isIntersecting;
      if (!visible) {stop();heat=0;pointerTime=-Infinity;return;}
      if (!intersectsOnce && motion()) {elapsed=0;intersectsOnce=true;}
      draw();run();
    },{threshold:.1}).observe(button);
    button.addEventListener("pointerenter",event=>{
      if (event.pointerType==="mouse") {
        paintAtPointer(event);
        if (elapsed>=duration) run(true);
      }
    });
    button.addEventListener("pointermove",paintAtPointer,{passive:true});
    button.addEventListener("pointerdown",paintAtPointer,{passive:true});
    button.addEventListener("pointerleave",()=>{pointerTime=-Infinity;heat=0;draw();});
    button.addEventListener("click",()=>run(true));
    if (!collect) {
      document.addEventListener("jarx:asset",event=>{
        symbol=event.detail.symbol;
        labelScene();
        elapsed=0;draw();run();
      });
      document.addEventListener("jarx:step",event=>{
        mode=event.detail;
        labelScene();
        elapsed=0;heat=0;draw();run();
      });
    }
    labelScene();resize();updateMotion();button.setAttribute("data-ready","");
  }

  async function mount() {
    const [atlas,quarry,basin]=await Promise.all(["rex-walk.png","rex-quarry.webp","rex-basin.webp"].map(name=>loadImage("art/"+name)));
    const sample=document.createElement("canvas");
    sample.width=atlas.width;sample.height=atlas.height;
    const ctx=sample.getContext("2d");
    if(!ctx) return;
    ctx.drawImage(atlas,0,0);
    const colors=ctx.getImageData(0,0,atlas.width,atlas.height).data;
    for (const button of document.querySelectorAll("[data-rex]")) {
      install(button,atlas,colors,button.dataset.rex==="collect"?basin:quarry);
    }
  }
  mount().catch(()=>{
    for(const button of document.querySelectorAll("[data-rex]")) button.disabled=true;
  });
})();

(() => {
  const root = document.documentElement;
  const hero = document.querySelector(".hero");
  const movie = document.getElementById("terrain");
  const control = document.getElementById("motion");
  const reduced = matchMedia("(prefers-reduced-motion: reduce)");
  const fine = matchMedia("(hover: hover) and (pointer: fine)");
  let enabled = root.dataset.motion === "on";
  let heroVisible = true;
  let videoBlocked = false;
  const poster = new Image();
  poster.src = movie.poster;

  // Sample just the small area underneath the pointer. The outer ring stays at
  // its original scale while the ink nearest the pointer is pushed outward.
  const wake = hero.querySelector(".particle-wake");
  const ctx = wake.getContext("2d");
  const size = 216;
  const radius = size / 2;
  const density = Math.min(devicePixelRatio || 1, 1.5);
  wake.width = wake.height = Math.round(size * density);
  const mask = ctx?.createRadialGradient(radius,radius,15,radius,radius,radius);
  if (mask) {
    mask.addColorStop(0,"#fff");
    mask.addColorStop(.49,"#fff");
    mask.addColorStop(.79,"rgba(255,255,255,.54)");
    mask.addColorStop(1,"transparent");
  }

  let cursorX = 0, cursorY = 0, easedX = 0, easedY = 0;
  let lastMove = 0, lastDraw = 0, frame = 0;
  let strength = 0;
  function stopWake() {
    cancelAnimationFrame(frame);
    frame = 0;
    lastDraw = 0;
    strength = 0;
    wake.hidden = true;
  }
  function drawWake(now) {
    frame = 0;
    const elapsed = Math.min(50, now - lastDraw);
    if (elapsed < 1000 / 35) {
      frame = requestAnimationFrame(drawWake);
      return;
    }
    const age = now - lastMove;
    const target = Math.max(0, Math.min(1, (800 - age) / 430));
    strength += (target-strength) * (1-Math.exp(-elapsed / 75));
    if (strength < .012 && target === 0) { stopWake(); return; }
    const lag = 1 - Math.exp(-elapsed / 40);
    easedX += (cursorX-easedX)*lag;
    easedY += (cursorY-easedY)*lag;
    const rect = hero.getBoundingClientRect();
    const x = easedX - rect.left, y = easedY - rect.top;
    const videoRect = movie.getBoundingClientRect();
    const source = movie.readyState >= 2 ? movie : poster;
    const sw = source.videoWidth || source.naturalWidth;
    const sh = source.videoHeight || source.naturalHeight;
    if (!sw || !sh) { stopWake(); return; }
    const scale = Math.max(videoRect.width/sw,videoRect.height/sh);
    const align = parseFloat(getComputedStyle(movie).objectPosition) / 100;
    const sx = (easedX - videoRect.left - (videoRect.width-sw*scale)*align) / scale;
    const sy = (easedY - videoRect.top - (videoRect.height-sh*scale)/2) / scale;

    wake.hidden = false;
    wake.style.transform = "translate(" + (x-radius) + "px," + (y-radius) + "px)";
    ctx.setTransform(density,0,0,density,0,0);
    ctx.clearRect(0,0,size,size);
    ctx.globalAlpha = strength * .91;
    for (let ring = 12; ring > 0; ring--) {
      const r = radius * ring/12;
      const k = 1 - r/radius;
      const magnify = 1 + strength * (.92*k + .42*k*k);
      const srcRadius = r / (scale*magnify);
      ctx.save();
      ctx.beginPath();
      ctx.arc(radius,radius,r,0,Math.PI*2);
      ctx.clip();
      ctx.drawImage(source,sx-srcRadius,sy-srcRadius,2*srcRadius,2*srcRadius,radius-r,radius-r,2*r,2*r);
      ctx.restore();
    }
    // A few grains of warm ink make the displacement visible in dark troughs.
    ctx.fillStyle = "#ffe1a0";
    ctx.beginPath();
    for (let gy = -4; gy <= 4; gy++) {
      for (let gx = -4; gx <= 4; gx++) {
        const bx = gx*13 - x%13, by = gy*13 - y%13;
        const distance = Math.hypot(bx,by);
        if (distance < 1 || distance >= 54) continue;
        const force = strength * (1-distance/54)**2;
        const ox = radius+bx+bx/distance*force*24;
        const oy = radius+by+by/distance*force*24;
        const dot = .4+force*1.35;
        ctx.moveTo(ox+dot,oy);
        ctx.arc(ox,oy,dot,0,Math.PI*2);
      }
    }
    ctx.globalAlpha = strength * .75;
    ctx.fill();
    ctx.globalAlpha = 1;
    ctx.globalCompositeOperation = "destination-in";
    ctx.fillStyle = mask;
    ctx.fillRect(0,0,size,size);
    ctx.globalCompositeOperation = "source-over";
    lastDraw = now;
    frame = requestAnimationFrame(drawWake);
  }
  function moveWake(event) {
    if (!ctx || !enabled || !heroVisible || document.hidden || event.target.closest("button,a")) return;
    if (event.pointerType === "mouse" && !fine.matches) return;
    cursorX = event.clientX;
    cursorY = event.clientY;
    lastMove = performance.now();
    if (!frame) {
      easedX = cursorX; easedY = cursorY;
      frame = requestAnimationFrame(drawWake);
    }
  }
  hero.addEventListener("pointermove", moveWake, {passive:true});
  hero.addEventListener("pointerdown", moveWake, {passive:true});
  hero.addEventListener("pointerleave", () => { lastMove = Math.min(lastMove,performance.now()-480); });
  hero.addEventListener("pointercancel", stopWake);

  function syncMotion() {
    root.dataset.motion = enabled ? "on" : "off";
    control.setAttribute("aria-pressed", String(!enabled));
    control.querySelector("span").textContent = enabled ? "Pause motion" : "Resume motion";
    control.querySelector("img").src = enabled ? "art/pause.svg" : "art/play.svg";
    const running = enabled && heroVisible && !document.hidden;
    hero.toggleAttribute("data-sleep",!running);
    if (!running) {
      movie.pause();
      stopWake();
      return;
    }
    if (videoBlocked) return;
    if (!movie.getAttribute("src")) movie.src = "art/strata.mp4";
    movie.play().catch(error => {
      if (error.name !== "AbortError") videoBlocked = true;
    });
  }
  const finishIntro = () => hero.removeAttribute("data-intro");
  hero.querySelector(".usdt .coin-flight").addEventListener("animationend", event => {
    if (event.animationName === "fly-in") finishIntro();
  });
  if (!enabled) finishIntro();
  control.addEventListener("click", () => {
    finishIntro();
    enabled = !enabled;
    videoBlocked = false;
    syncMotion();
  });
  reduced.addEventListener("change", () => {
    finishIntro();
    enabled = !reduced.matches && !navigator.connection?.saveData;
    syncMotion();
  });
  document.addEventListener("visibilitychange",syncMotion);
  if (window.IntersectionObserver) {
    new IntersectionObserver(entries => {
      heroVisible = entries[0].isIntersecting;
      syncMotion();
    }).observe(hero);
  }
  syncMotion();

  // Keep the actual metric intact for assistive technology while its printed
  // digits arrive separately in the viewport.
  const number = document.querySelector(".print-number strong");
  const value = number.textContent;
  const readable = document.createElement("span");
  readable.className = "sr-value";
  readable.textContent = value;
  number.replaceChildren(readable);
  number.classList.add("digits");
  for (const digit of value) {
    const ink = document.createElement("i");
    ink.textContent = digit;
    ink.setAttribute("aria-hidden","true");
    number.append(ink);
  }
  function stagger(items, getDelay) {
    items.forEach((item,i) => item.style.setProperty("--lag",getDelay(i)+"ms"));
  }
  stagger(document.querySelectorAll(".digits i"), i => i*65);
  stagger(document.querySelectorAll(".deposit-map button"), i => i%10*28+Math.floor(i/10)*54);
  stagger(document.querySelectorAll(".case-nav button"), i => i*75);
  stagger(document.querySelectorAll(".steps article"), i => i*78);
  for (const list of document.querySelectorAll(".case-panel dl,.check dl")) {
    stagger(list.querySelectorAll("div"), i => 120+i*90);
  }

  if (window.IntersectionObserver) {
    const sections = new IntersectionObserver(entries => {
      for (const entry of entries) {
        entry.target.classList.toggle("arrived", entry.isIntersecting);
      }
    },{rootMargin:"0px 0px -20px 0px"});
    const groups = ".map-section h2,.deposit-map,.map-detail,.intro-row,.casebook,.payout-band > div,.steps article,.policy-copy,.check,.faq h2,.faq details,footer .wrap,.afterglow";
    for (const group of document.querySelectorAll(groups)) {
      group.setAttribute("data-entrance","");
      sections.observe(group);
    }
  }

  const grid = document.getElementById("deposit-map");
  let shifted = [];
  function resetGrid() {
    for (const button of shifted) {
      button.style.removeProperty("--push-x");
      button.style.removeProperty("--push-y");
    }
    shifted = [];
  }
  grid.addEventListener("pointermove",event => {
    resetGrid();
    if (!enabled || event.pointerType!=="mouse") return;
    const button = event.target.closest("button");
    if (!button) return;
    const index = Array.prototype.indexOf.call(grid.children,button);
    const rect = button.getBoundingClientRect();
    const px = index%10 + (event.clientX-rect.left)/rect.width;
    const py = Math.floor(index/10) + (event.clientY-rect.top)/rect.height;
    for (let j=0;j<grid.children.length;j++) {
      const dx = j%10+.5-px, dy = Math.floor(j/10)+.5-py;
      const d = Math.hypot(dx,dy);
      if (d>=1.7) continue;
      const tile = grid.children[j];
      const amount = (1.7-d)*3.5/Math.max(.35,d);
      tile.style.setProperty("--push-x",(dx*amount).toFixed(2)+"px");
      tile.style.setProperty("--push-y",(dy*amount).toFixed(2)+"px");
      shifted.push(tile);
    }
  },{passive:true});
  grid.addEventListener("pointerleave",resetGrid);
})();

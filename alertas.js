/* EcoFab Lab: alertas del panel
   - Tiñe la página según la peor zona (verde, amarilla, roja).
   - Muestra una alerta a pantalla completa cuando llega un aviso nuevo (80 % o 95 %).
   - Sonido, aviso del navegador y título parpadeante si la pestaña está en segundo plano.
   - Anima cada registro nuevo que llega desde el QR, en el contenedor que corresponde.
   - Estima cuándo se llena cada contenedor según el ritmo de registros de la semana. */
const Alertas = (() => {
  const K_SON = "ecofab-alertas", K_ULT = "ecofab-ultimo-aviso";
  let activo = lsGet(K_SON) === true;
  let ultimo = lsGet(K_ULT);
  let regsVistos = null;
  const recientes = new Map();
  const cola = [];
  let abierto = null, repetirT = null, cerrarT = null, tituloT = null, foco = null, ctx = null, S = null;
  const tituloBase = document.title;
  const reduce = () => window.matchMedia("(prefers-reduced-motion: reduce)").matches;

  /* ---------- Pronóstico de llenado ---------- */
  function pctPorKg(id, St){
    const b = St.bins[id]; if(!b) return 0;
    const m = (St.mats || []).find(x => x.contenedor === id);
    const porPeso = 100 / Number(b.capacidad_kg || 1);
    const porVol = m ? Number(m.litros_por_kg) / Number(b.capacidad_l || 1) * 100 : 0;
    return Math.max(porPeso, porVol);
  }
  function pronostico(id, St = S){
    const b0 = St.bins[id] || {}, p = Number(b0.pct || 0);
    if(b0.pct_manual != null && !b0.fisico) return {dias:null, c:"Nivel de prueba fijo", t:"El nivel está fijado como prueba. Los registros no lo cambian hasta volver al nivel real."};
    if(p >= 95) return {dias:0, c:"Listo para retiro", t:"Ya está listo para retiro."};
    const desde = Date.now() - 7 * 864e5;
    const rs = (St.regs || []).filter(r => r.contenedor === id && new Date(r.creado).getTime() >= desde);
    if(rs.length < 2) return {dias:null, c:"Faltan registros para estimar", t:"Aún no hay suficientes registros esta semana para estimar cuándo se llena."};
    const kg = rs.reduce((a, r) => a + Number(r.gramos) / 1000, 0);
    const primero = Math.min(...rs.map(r => new Date(r.creado).getTime()));
    const dias = Math.max(1, (Date.now() - primero) / 864e5);
    const ritmo = kg / dias * pctPorKg(id, St);
    if(!(ritmo > 0)) return {dias:null, c:"Faltan registros para estimar", t:"Aún no hay suficientes registros esta semana para estimar cuándo se llena."};
    const f = (95 - p) / ritmo;
    if(f < 1) return {dias:f, c:"Llega al 95 % hoy", t:"Al ritmo de esta semana, llega al 95 % en menos de un día."};
    if(f > 60) return {dias:f, c:"Más de 2 meses para el 95 %", t:"Al ritmo de esta semana, faltan más de dos meses para el 95 %."};
    const n = Math.round(f);
    return {dias:f, c:`Llega al 95 % en ~${n} día${n === 1 ? "" : "s"}`, t:`Al ritmo de esta semana, llega al 95 % en unos ${n} día${n === 1 ? "" : "s"}.`};
  }

  /* ---------- Zona de la página ---------- */
  function zonaDe(){
    let z = "ok";
    IDS.forEach(id => {
      const k = statusOf(Number((S.bins[id] || {}).pct || 0)).k;
      if(k === "full") z = "full"; else if(k === "warn" && z === "ok") z = "warn";
    });
    return z;
  }
  function favicon(z){
    const c = {ok:"#2C8452", warn:"#E59A12", full:"#C8203C"}[z] || "#2C8452";
    const svg = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 32 32"><path d="M7 7h18l-2 20q0 2-2 2H11q-2 0-2-2z" fill="${c}"/><rect x="5" y="3" width="22" height="4" rx="1.5" fill="${c}"/></svg>`;
    let l = document.querySelector("link[rel=icon]");
    if(!l){ l = document.createElement("link"); l.rel = "icon"; document.head.appendChild(l); }
    l.href = "data:image/svg+xml," + encodeURIComponent(svg);
  }
  function titulo(){
    clearInterval(tituloT); tituloT = null;
    const z = document.body.dataset.zona;
    const pre = z === "full" ? "Retiro pendiente – " : z === "warn" ? "Casi lleno – " : "";
    document.title = pre + tituloBase;
    if(abierto && document.hidden){
      const msg = abierto.nivel === "full" ? `Contenedor ${abierto.id} lleno` : `Contenedor ${abierto.id} al ${Math.round(abierto.pct)} %`;
      let alt = false;
      tituloT = setInterval(() => { alt = !alt; document.title = alt ? msg : pre + tituloBase; }, 1000);
    }
  }
  document.addEventListener("visibilitychange", titulo);

  /* ---------- Sonido y avisos del navegador ---------- */
  function audio(){
    if(!ctx){ const AC = window.AudioContext || window.webkitAudioContext; if(!AC) return null; ctx = new AC(); }
    if(ctx.state === "suspended") ctx.resume();
    return ctx;
  }
  document.addEventListener("pointerdown", () => { if(activo) audio(); });
  function tono(tipo){
    if(!activo) return;
    const a = audio(); if(!a) return;
    const notas = tipo === "full" ? [[880,0],[622,.17],[880,.34],[622,.51]] : tipo === "warn" ? [[587,0],[880,.2]] : [[1318,0]];
    const vol = tipo === "reg" ? .06 : .22;
    notas.forEach(([f, t]) => {
      const o = a.createOscillator(), g = a.createGain(), t0 = a.currentTime + t;
      o.type = "triangle"; o.frequency.value = f;
      g.gain.setValueAtTime(.0001, t0);
      g.gain.exponentialRampToValueAtTime(vol, t0 + .02);
      g.gain.exponentialRampToValueAtTime(.0001, t0 + (tipo === "reg" ? .12 : .16));
      o.connect(g).connect(a.destination); o.start(t0); o.stop(t0 + .2);
    });
  }
  function notificar(av){
    if(!activo || !("Notification" in window) || Notification.permission !== "granted" || !document.hidden) return;
    try{
      new Notification(av.nivel === "full" ? `Contenedor ${av.contenedor} listo para retiro` : `Contenedor ${av.contenedor} casi lleno`,
        {body: av.texto, tag: "ecofab-" + av.contenedor, requireInteraction: av.nivel === "full"});
    }catch(e){}
  }
  async function alternar(){
    activo = !activo; lsSet(K_SON, activo);
    if(activo){
      audio(); tono("warn");
      if("Notification" in window && Notification.permission === "default"){ try{ await Notification.requestPermission(); }catch(e){} }
    }
    controles();
    toast(activo ? "Alertas con sonido activadas. También te avisaremos si la pestaña está en segundo plano." : "Alertas con sonido desactivadas.");
  }

  /* ---------- Alerta a pantalla completa ---------- */
  function binAlerta(p){
    const top = 22, bottom = 168, inner = bottom - top, lvl = bottom - inner * p / 100, y80 = bottom - inner * .8, y95 = bottom - inner * .95;
    const shape = "M24 22 H126 L118 168 Q117 176 109 176 H41 Q33 176 32 168 Z";
    const ola = `M-150 ${lvl} q18.75 -7 37.5 0 t37.5 0 t37.5 0 t37.5 0 t37.5 0 t37.5 0 t37.5 0 t37.5 0 t37.5 0 t37.5 0 t37.5 0 t37.5 0 V200 H-150 Z`;
    return `<svg viewBox="0 0 150 190" aria-hidden="true">
      <defs><clipPath id="al-clip"><path d="${shape}"/></clipPath></defs>
      <path d="${shape}" fill="rgba(255,255,255,.14)"/>
      <g clip-path="url(#al-clip)"><g class="al-nivel"><path class="al-ola" d="${ola}" fill="var(--bin)"/></g></g>
      <line x1="16" x2="134" y1="${y80}" y2="${y80}" stroke="currentColor" stroke-opacity=".55" stroke-dasharray="4 4" stroke-width="1.5"/>
      <line x1="16" x2="134" y1="${y95}" y2="${y95}" stroke="currentColor" stroke-dasharray="4 4" stroke-width="1.5"/>
      <path d="${shape}" fill="none" stroke="currentColor" stroke-width="3"/>
      <rect x="14" y="10" width="122" height="12" rx="4" fill="currentColor"/>
    </svg>`;
  }
  function contar(el, hasta){
    if(reduce()){ el.textContent = hasta; return; }
    const t0 = performance.now(), dur = 1300;
    const paso = t => { const k = Math.min(1, (t - t0) / dur), e = 1 - Math.pow(1 - k, 3); el.textContent = Math.round(hasta * e); if(k < 1) requestAnimationFrame(paso); };
    requestAnimationFrame(paso);
  }
  function mostrar(av){
    const id = av.contenedor, b = S.bins[id], B = BINS[id]; if(!b || !B) return;
    const p = Number(b.pct || 0), full = av.nivel === "full", pr = pronostico(id);
    foco = document.activeElement;
    const el = document.createElement("div");
    el.className = "alerta"; el.dataset.nivel = av.nivel;
    el.setAttribute("role", "alertdialog"); el.setAttribute("aria-modal", "true");
    el.setAttribute("aria-labelledby", "alerta-t"); el.setAttribute("aria-describedby", "alerta-d");
    el.style.setProperty("--bin", B.hex);
    el.innerHTML = `<div class="alerta-in">
      <div class="alerta-bin">${binAlerta(p)}<span class="alerta-letra" aria-hidden="true">${id}</span></div>
      <div class="alerta-txt">
        <p class="alerta-zona">${full ? "Zona roja" : "Zona amarilla"}, aviso de las ${hhmm(av.creado)}</p>
        <h2 id="alerta-t">${full ? `El contenedor ${id} está listo para retiro` : `El contenedor ${id} está casi lleno`}</h2>
        <p class="alerta-pct"><b data-cuenta>0</b><span>% lleno</span></p>
        <p id="alerta-d" class="alerta-desc">${esc(B.name)}, ${esc(b.ubicacion.charAt(0).toLowerCase()+b.ubicacion.slice(1))}. ${full ? `Coordina el retiro con el gestor: ${esc(b.gestor)}.` : esc(pr.t)}</p>
        <div class="alerta-acc">
          ${full ? `<button type="button" class="alerta-btn fuerte" data-al="retiro">Registrar retiro</button>` : ""}
          <button type="button" class="alerta-btn" data-al="ok">${full ? "Recordármelo después" : "Entendido"}</button>
        </div>
        ${full ? "" : `<div class="alerta-reloj" aria-hidden="true"><i></i></div>`}
      </div></div>`;
    document.body.appendChild(el);
    document.documentElement.classList.add("con-alerta");
    abierto = {el, id, nivel: av.nivel, pct: p};
    contar(el.querySelector("[data-cuenta]"), Math.round(p));
    const primero = el.querySelector(".alerta-btn"); if(primero) primero.focus();

    el.addEventListener("click", e => {
      const t = e.target.closest("[data-al]"); if(!t) return;
      if(t.dataset.al === "ok"){ cerrar(); return; }
      if(t.dataset.al === "retiro"){
        if(t.dataset.armed !== "1"){ t.dataset.armed = "1"; t.textContent = "Toca otra vez para confirmar"; return; }
        t.disabled = true; t.textContent = "Registrando…";
        Promise.resolve(api.onRetiro && api.onRetiro(id)).finally(cerrar);
      }
    });
    el.addEventListener("keydown", e => {
      if(e.key === "Escape"){ e.preventDefault(); cerrar(); return; }
      if(e.key === "Tab"){
        const bs = [...el.querySelectorAll("button:not([disabled])")]; if(!bs.length) return;
        const i = bs.indexOf(document.activeElement);
        e.preventDefault(); bs[(i + (e.shiftKey ? -1 : 1) + bs.length) % bs.length].focus();
      }
    });
    if(full){
      let n = 0;
      repetirT = setInterval(() => { if(++n > 5){ clearInterval(repetirT); return; } tono("full"); if(navigator.vibrate) navigator.vibrate([200, 100, 200]); }, 10000);
    }else{
      cerrarT = setTimeout(cerrar, 20000);
    }
    titulo();
  }
  function cerrar(){
    if(!abierto) return;
    clearTimeout(cerrarT); clearInterval(repetirT);
    const el = abierto.el; abierto = null;
    el.classList.add("sale"); setTimeout(() => el.remove(), reduce() ? 0 : 260);
    document.documentElement.classList.remove("con-alerta");
    if(foco && foco.focus && document.contains(foco)) foco.focus();
    titulo();
    setTimeout(siguiente, 300);
  }
  function siguiente(){ if(!abierto && cola.length) mostrar(cola.shift()); }
  function encolar(av){
    tono(av.nivel); notificar(av);
    if(navigator.vibrate) navigator.vibrate(av.nivel === "full" ? [300, 120, 300, 120, 300] : [200]);
    for(let i = cola.length - 1; i >= 0; i--) if(cola[i].contenedor === av.contenedor) cola.splice(i, 1);
    if(abierto && abierto.id === av.contenedor){
      clearTimeout(cerrarT); clearInterval(repetirT);
      abierto.el.remove(); abierto = null;
      mostrar(av); return;
    }
    if(abierto) cola.push(av); else mostrar(av);
  }

  /* ---------- Revisión tras cada render ---------- */
  function revisarAvisos(){
    const lista = S.alerts || [];
    const max = lista.reduce((a, x) => Math.max(a, Number(x.id)), 0);
    if(ultimo == null || max < ultimo){ ultimo = max; lsSet(K_ULT, ultimo); return; }
    const nuevos = lista.filter(a => Number(a.id) > ultimo && Date.now() - new Date(a.creado).getTime() < 15 * 60e3)
      .sort((a, b) => Number(a.id) - Number(b.id));
    if(max > ultimo){ ultimo = max; lsSet(K_ULT, ultimo); }
    nuevos.forEach(encolar);
  }
  function pulso(r){
    const card = document.querySelector(`[data-bin-card="${r.contenedor}"]`); if(!card) return;
    card.classList.remove("recibe"); void card.offsetWidth; card.classList.add("recibe");
    const chip = document.createElement("span");
    chip.className = "cae-chip"; chip.style.setProperty("--bin", (BINS[r.contenedor] || BINS.A).hex);
    chip.textContent = `+${fmt(r.gramos, 0)} g${r.submaterial ? ", " + r.submaterial : ""}`;
    card.appendChild(chip); setTimeout(() => chip.remove(), 2800);
  }
  function revisarRegistros(){
    if(!regsVistos){ regsVistos = new Set(S.regs.map(r => r.id)); return; }
    const nuevos = S.regs.filter(r => !regsVistos.has(r.id));
    nuevos.forEach(r => { regsVistos.add(r.id); recientes.set(r.id, Date.now()); });
    for(const [k, t] of recientes) if(Date.now() - t > 12000) recientes.delete(k);
    recientes.forEach((t, id) => { document.querySelectorAll(`[data-reg="${id}"]`).forEach(el => el.classList.add("nuevo")); });
    if(nuevos.length){
      nuevos.slice(0, 4).forEach(pulso);
      tono("reg");
      const r = nuevos[0], m = matOf(r.material);
      let lb = r.submaterial || (m ? m.label : r.material);
      if(lb !== lb.toUpperCase()) lb = lb.charAt(0).toLowerCase() + lb.slice(1);
      if(!abierto) toast(nuevos.length === 1
        ? `Nuevo registro por QR: ${fmt(r.gramos, 0)} g de ${lb} en el contenedor ${r.contenedor}.`
        : `${nuevos.length} registros nuevos por QR.`);
    }
  }
  function controles(mostrarlos){
    const a = $("#btn-alertas"), p = $("#btn-pantalla");
    if(mostrarlos != null){ if(a) a.hidden = !mostrarlos; if(p) p.hidden = !mostrarlos || !document.documentElement.requestFullscreen; }
    if(a){ a.setAttribute("aria-pressed", String(activo)); (a.querySelector(".lbl") || a).textContent = activo ? "Sonido activado" : "Activar sonido"; }
    if(p){ (p.querySelector(".lbl") || p).textContent = document.fullscreenElement ? "Salir de pantalla completa" : "Pantalla completa"; p.setAttribute("aria-pressed", String(!!document.fullscreenElement)); }
  }
  document.addEventListener("fullscreenchange", () => controles());
  document.addEventListener("click", e => {
    if(e.target.closest("#btn-alertas")){ e.preventDefault(); alternar(); }
    if(e.target.closest("#btn-pantalla")){
      e.preventDefault();
      if(document.fullscreenElement) document.exitFullscreen();
      else document.documentElement.requestFullscreen().catch(() => toast("Este navegador no permite la pantalla completa."));
    }
  });

  const api = {
    onRetiro: null,
    pronostico,
    controles,
    trasRender(St){
      S = St;
      const z = zonaDe();
      document.body.dataset.zona = z; favicon(z);
      revisarRegistros();
      revisarAvisos();
      if(abierto){
        const p = Number((S.bins[abierto.id] || {}).pct || 0);
        if(p < (abierto.nivel === "full" ? 95 : 80)) cerrar();
      }
      titulo(); controles();
    },
    apagar(){
      cola.length = 0; if(abierto) cerrar();
      delete document.body.dataset.zona; favicon("ok"); document.title = tituloBase;
      regsVistos = null; controles(false);
    }
  };
  return api;
})();

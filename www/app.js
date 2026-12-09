/* 41 — Registro de actividades.
 * Local-first: todo se guarda en el teléfono (localStorage) y se sincroniza con Supabase
 * cuando hay cuenta y conexión. Cada registro lleva updated_at; gana el cambio más reciente.
 */
(() => {
  'use strict';
  const APP_VERSION = '1.0.1';
  const LS = {
    cats: '41.categories', acts: '41.activities', meta: '41.meta', cfg: '41.config', mode: '41.mode',
  };
  const COLORS = ['#e2b34f', '#6aa9ff', '#5fc48a', '#e2645a', '#b28dff', '#ff9f5a', '#4fd1c5', '#f27eb5', '#a0aec0'];
  const DEFAULT_CATS = [
    { id: 'espiritual', name: 'Espiritual', emoji: '🙏', color: '#e2b34f' },
    { id: 'trabajo', name: 'Trabajo', emoji: '💼', color: '#6aa9ff' },
    { id: 'tiempo-libre', name: 'Tiempo libre', emoji: '🌿', color: '#5fc48a' },
    { id: 'salud', name: 'Salud', emoji: '💪', color: '#e2645a' },
    { id: 'estudio', name: 'Estudio', emoji: '📚', color: '#b28dff' },
    { id: 'familia', name: 'Familia', emoji: '🏡', color: '#ff9f5a' },
  ];

  // ---------- utilidades ----------
  const $ = (s) => document.querySelector(s);
  const $$ = (s) => [...document.querySelectorAll(s)];
  const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  const load = (k, d) => { try { const v = JSON.parse(localStorage.getItem(k)); return v ?? d; } catch { return d; } };
  const save = (k, v) => localStorage.setItem(k, JSON.stringify(v));
  const nowIso = () => new Date().toISOString();
  const uid = () => (crypto.randomUUID ? crypto.randomUUID()
    : 'xxxxxxxx-xxxx-4xxx-yxxx-xxxxxxxxxxxx'.replace(/[xy]/g, (c) => { const r = Math.random() * 16 | 0; return (c === 'x' ? r : (r & 3 | 8)).toString(16); }));
  const pad = (n) => String(n).padStart(2, '0');
  const ymd = (d) => `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
  const parseYmd = (s) => { const [y, m, d] = s.split('-').map(Number); return new Date(y, m - 1, d); };
  const addDays = (s, n) => { const d = parseYmd(s); d.setDate(d.getDate() + n); return ymd(d); };
  const today = () => ymd(new Date());
  const fmtDur = (m) => { m = +m || 0; if (!m) return ''; const h = Math.floor(m / 60), r = m % 60; return h ? (r ? `${h}h ${r}m` : `${h}h`) : `${r}m`; };
  const fmtDay = (s) => {
    const t = today();
    if (s === t) return 'Hoy';
    if (s === addDays(t, -1)) return 'Ayer';
    if (s === addDays(t, 1)) return 'Mañana';
    return parseYmd(s).toLocaleDateString('es-MX', { weekday: 'long', day: 'numeric', month: 'long', year: parseYmd(s).getFullYear() !== new Date().getFullYear() ? 'numeric' : undefined });
  };
  const MOODS = ['', '😞', '😕', '😐', '🙂', '😄'];
  let toastT;
  const toast = (msg) => { const t = $('#toast'); t.textContent = msg; t.classList.remove('hidden'); clearTimeout(toastT); toastT = setTimeout(() => t.classList.add('hidden'), 2600); };

  // ---------- estado ----------
  let cats = load(LS.cats, []);
  let acts = load(LS.acts, []);
  let meta = load(LS.meta, { lastPull: null });
  let cfg = load(LS.cfg, {});
  let sb = null;          // cliente de Supabase
  let user = null;        // usuario autenticado
  let curDay = today();
  let curView = 'today';
  let histCat = null;
  let statsRange = 7;

  const visCats = () => cats.filter((c) => !c.deleted).sort((a, b) => (a.sort ?? 0) - (b.sort ?? 0) || a.name.localeCompare(b.name));
  const visActs = () => acts.filter((a) => !a.deleted);
  const catById = (id) => cats.find((c) => c.id === id) || { name: 'Sin categoría', emoji: '•', color: '#a0aec0' };
  const persist = () => { save(LS.cats, cats); save(LS.acts, acts); save(LS.meta, meta); };

  function ensureDefaults() {
    if (cats.length) return;
    cats = DEFAULT_CATS.map((c, i) => ({ ...c, sort: i, updated_at: '2000-01-01T00:00:00.000Z', deleted: false, dirty: true }));
    persist();
  }

  function upsertLocal(list, rec) {
    rec.updated_at = nowIso();
    rec.dirty = true;
    const i = list.findIndex((x) => x.id === rec.id);
    if (i >= 0) list[i] = rec; else list.push(rec);
    persist();
    scheduleSync();
  }

  // ---------- Supabase ----------
  function serverCfg() {
    const url = (cfg.url || window.APP_CONFIG?.SUPABASE_URL || '').trim();
    const key = (cfg.key || window.APP_CONFIG?.SUPABASE_ANON_KEY || '').trim();
    return url && key ? { url, key } : null;
  }

  function initClient() {
    const c = serverCfg();
    sb = null;
    if (!c || !window.supabase) return;
    try {
      sb = window.supabase.createClient(c.url, c.key, { auth: { persistSession: true, autoRefreshToken: true, detectSessionInUrl: false } });
    } catch (e) { console.error(e); sb = null; }
  }

  function setSync(state, txt) {
    const d = $('#sync-dot'); d.className = state || '';
    $('#sync-txt').textContent = txt || '';
  }

  let syncing = false, syncAgain = false, syncTimer, lastSyncError = '';
  function scheduleSync(delay = 1500) {
    clearTimeout(syncTimer);
    syncTimer = setTimeout(sync, delay);
  }

  const strip = (r, fields) => { const o = { user_id: user.id }; fields.forEach((f) => { o[f] = r[f] ?? null; }); return o; };
  const CAT_F = ['id', 'name', 'emoji', 'color', 'sort', 'updated_at', 'deleted'];
  const ACT_F = ['id', 'category_id', 'title', 'notes', 'date', 'time', 'duration_min', 'mood', 'updated_at', 'deleted'];

  async function sync() {
    if (!sb || !user) { setSync('', user ? '' : 'local'); return; }
    if (!navigator.onLine) { setSync('err', 'sin conexión'); return; }
    if (syncing) { syncAgain = true; return; }
    syncing = true; setSync('busy', 'sincronizando');
    try {
      // 1) bajar cambios del servidor (con margen de 5 min por seguridad).
      //    Se baja primero para que un registro remoto más nuevo no sea pisado por uno local viejo.
      const since = meta.lastPull ? new Date(new Date(meta.lastPull).getTime() - 5 * 60000).toISOString() : '1970-01-01T00:00:00Z';
      let maxSeen = meta.lastPull;
      for (const [table, key] of [['categories', 'cats'], ['activities', 'acts']]) {
        let from = 0;
        for (;;) {
          const { data, error } = await sb.from(table).select('*').gt('synced_at', since).order('synced_at').range(from, from + 999);
          if (error) throw error;
          for (const row of data) {
            if (!maxSeen || row.synced_at > maxSeen) maxSeen = row.synced_at;
            merge(key, row);
          }
          if (data.length < 1000) break;
          from += 1000;
        }
      }
      meta.lastPull = maxSeen;
      persist();
      // 2) subir cambios locales pendientes
      for (const [table, list, fields] of [['categories', cats, CAT_F], ['activities', acts, ACT_F]]) {
        const dirty = list.filter((r) => r.dirty);
        if (!dirty.length) continue;
        const stamp = new Map(dirty.map((r) => [r.id, r.updated_at]));
        for (let i = 0; i < dirty.length; i += 500) {
          const { error } = await sb.from(table).upsert(dirty.slice(i, i + 500).map((r) => strip(r, fields)), { onConflict: 'user_id,id' });
          if (error) throw error;
        }
        // solo limpiar el flag si el registro no cambió mientras se subía
        list.forEach((r) => { if (r.dirty && stamp.get(r.id) === r.updated_at) delete r.dirty; });
      }
      persist();
      lastSyncError = '';
      setSync('ok', 'al día');
      render();
    } catch (e) {
      console.error('sync', e);
      lastSyncError = [e.code, e.message, e.hint, e.details].filter(Boolean).join(' · ') || String(e);
      setSync('err', 'error');
      if (/JWT|token|auth/i.test(e.message || '')) toast('Sesión expirada: vuelve a entrar');
      else if (/relation|does not exist|schema cache/i.test(e.message || '')) toast('Falta crear las tablas en Supabase');
    } finally {
      syncing = false;
      if (syncAgain) { syncAgain = false; scheduleSync(300); }
    }
  }

  function merge(key, row) {
    const list = key === 'cats' ? cats : acts;
    const fields = key === 'cats' ? CAT_F : ACT_F;
    const rec = {}; fields.forEach((f) => { rec[f] = row[f]; });
    const i = list.findIndex((x) => x.id === rec.id);
    if (i < 0) { list.push(rec); return; }
    const local = list[i];
    if (local.dirty && local.updated_at > rec.updated_at) return; // el local es más reciente
    list[i] = rec;
  }

  // ---------- autenticación ----------
  async function startAuthFlow() {
    initClient();
    const mode = localStorage.getItem(LS.mode);
    if (sb) {
      const { data } = await sb.auth.getSession();
      if (data?.session) { user = data.session.user; return showApp(); }
    }
    if (mode === 'local') return showApp();
    showAuth();
  }

  function showAuth() {
    $('#app').classList.add('hidden');
    $('#auth').classList.remove('hidden');
    $('#auth-msg').textContent = serverCfg() ? '' : 'Sincronización no configurada: puedes usar la app sin cuenta o configurarla en Ajustes.';
  }

  function showApp() {
    $('#auth').classList.add('hidden');
    $('#app').classList.remove('hidden');
    ensureDefaults();
    render();
    if (user) sync(); else setSync('', 'local');
  }

  async function doAuth(signup) {
    const email = $('#auth-email').value.trim(), pass = $('#auth-pass').value;
    const msg = $('#auth-msg');
    if (!sb) { msg.textContent = 'Configura primero Supabase en Ajustes (usa la app sin cuenta para llegar ahí).'; return; }
    if (!email || pass.length < 6) { msg.textContent = 'Escribe correo y contraseña (mínimo 6 caracteres).'; return; }
    msg.textContent = signup ? 'Creando cuenta…' : 'Entrando…';
    const fn = signup ? sb.auth.signUp({ email, password: pass }) : sb.auth.signInWithPassword({ email, password: pass });
    const { data, error } = await fn;
    if (error) {
      msg.textContent = /Invalid login/i.test(error.message) ? 'Correo o contraseña incorrectos.'
        : /not confirmed/i.test(error.message) ? 'Confirma tu correo (revisa tu bandeja) y vuelve a entrar.'
        : /already registered/i.test(error.message) ? 'Ese correo ya tiene cuenta: usa Entrar.' : error.message;
      return;
    }
    if (!data.session) { msg.textContent = 'Cuenta creada. Revisa tu correo para confirmarla y luego entra.'; return; }
    await onLogin(data.session.user);
  }

  async function onLogin(u) {
    // si el usuario cambia, se borran los datos locales del anterior
    if (meta.userId && meta.userId !== u.id) { cats = []; acts = []; meta = { lastPull: null }; }
    // datos creados en modo local se suben: se marcan como pendientes
    if (!meta.userId) { cats.forEach((c) => { c.dirty = true; }); acts.forEach((a) => { a.dirty = true; }); }
    meta.userId = u.id;
    user = u;
    localStorage.removeItem(LS.mode);
    persist();
    showApp();
  }

  async function logout() {
    if (!confirm('¿Cerrar sesión? Los datos de este teléfono se borrarán (siguen en la nube).')) return;
    try { await sb?.auth.signOut(); } catch {}
    user = null; cats = []; acts = []; meta = { lastPull: null }; persist();
    showAuth();
  }

  // ---------- render ----------
  function render() {
    if ($('#app').classList.contains('hidden')) return;
    ({ today: renderToday, history: renderHistory, stats: renderStats, settings: renderSettings })[curView]();
  }

  function itemHtml(a, showDate) {
    const c = catById(a.category_id);
    const sub = [showDate ? fmtDay(a.date) : '', a.time || '', c.name].filter(Boolean).join(' · ');
    return `<button class="item" data-act="${esc(a.id)}" style="--c:${esc(c.color)}">
      <div class="em">${esc(c.emoji)}</div>
      <div class="main"><div class="t">${esc(a.title)}</div><div class="s">${esc(sub)}</div>
      ${a.notes ? `<div class="n">${esc(a.notes)}</div>` : ''}</div>
      <div class="right">${fmtDur(a.duration_min)}${a.mood ? `<div>${MOODS[a.mood]}</div>` : ''}</div></button>`;
  }

  const sortActs = (l) => l.sort((a, b) => (b.date.localeCompare(a.date)) || ((a.time || '99').localeCompare(b.time || '99')));

  function renderToday() {
    $('#day-label').textContent = fmtDay(curDay);
    const list = visActs().filter((a) => a.date === curDay).sort((a, b) => (a.time || '99').localeCompare(b.time || '99'));
    const total = list.reduce((s, a) => s + (+a.duration_min || 0), 0);
    const byCat = {};
    list.forEach((a) => { byCat[a.category_id] = (byCat[a.category_id] || 0) + (+a.duration_min || 0); });
    $('#day-summary').innerHTML = list.length
      ? `<div class="total">${list.length} actividad${list.length > 1 ? 'es' : ''}${total ? ` · ${fmtDur(total)} registradas` : ''}</div>
         ${total ? `<div class="stackbar">${Object.entries(byCat).filter(([, m]) => m).map(([id, m]) => `<span style="width:${(m / total) * 100}%;background:${esc(catById(id).color)}"></span>`).join('')}</div>` : ''}`
      : '';
    $('#day-list').innerHTML = list.length ? list.map((a) => itemHtml(a)).join('')
      : `<div class="empty"><b>✦</b>Nada registrado ${curDay === today() ? 'hoy' : 'este día'}.<br>Toca + para agregar una actividad.</div>`;
  }

  function renderHistory() {
    const vc = visCats();
    $('#hist-filters').innerHTML = `<button class="chip ${histCat ? '' : 'on'}" data-hc="">Todas</button>` +
      vc.map((c) => `<button class="chip ${histCat === c.id ? 'on' : ''}" data-hc="${esc(c.id)}" style="--c:${esc(c.color)}">${esc(c.emoji)} ${esc(c.name)}</button>`).join('');
    const q = $('#hist-search').value.trim().toLowerCase();
    let list = visActs();
    if (histCat) list = list.filter((a) => a.category_id === histCat);
    if (q) list = list.filter((a) => `${a.title} ${a.notes || ''}`.toLowerCase().includes(q));
    sortActs(list);
    const shown = list.slice(0, 300);
    let html = '', last = '';
    shown.forEach((a) => {
      if (a.date !== last) { html += `<div class="date-h">${esc(fmtDay(a.date))}</div>`; last = a.date; }
      html += itemHtml(a);
    });
    if (list.length > shown.length) html += `<p class="muted small">Mostrando 300 de ${list.length}. Usa la búsqueda para afinar.</p>`;
    $('#hist-list').innerHTML = html || '<div class="empty"><b>📜</b>Sin resultados.</div>';
  }

  function renderStats() {
    const days = statsRange, end = today(), start = addDays(end, -(days - 1));
    const list = visActs().filter((a) => a.date >= start && a.date <= end);
    const total = list.reduce((s, a) => s + (+a.duration_min || 0), 0);
    const activeDays = new Set(list.map((a) => a.date)).size;
    // racha: días consecutivos con al menos un registro, terminando hoy (o ayer)
    const dates = new Set(visActs().map((a) => a.date));
    let streak = 0, d = dates.has(end) ? end : addDays(end, -1);
    while (dates.has(d)) { streak++; d = addDays(d, -1); }
    const byCat = {};
    list.forEach((a) => {
      const o = byCat[a.category_id] ||= { min: 0, n: 0 };
      o.min += +a.duration_min || 0; o.n++;
    });
    const maxMin = Math.max(1, ...Object.values(byCat).map((o) => o.min));
    const rows = visCats().map((c) => ({ c, ...(byCat[c.id] || { min: 0, n: 0 }) })).sort((a, b) => b.min - a.min || b.n - a.n);
    // actividad por día (o por mes para el año)
    let bars = [];
    if (days <= 30) {
      for (let i = days - 1; i >= 0; i--) { const dd = addDays(end, -i); bars.push(list.filter((a) => a.date === dd).length); }
    } else {
      const now = new Date();
      for (let i = 11; i >= 0; i--) {
        const m = new Date(now.getFullYear(), now.getMonth() - i, 1), key = `${m.getFullYear()}-${pad(m.getMonth() + 1)}`;
        bars.push(list.filter((a) => a.date.startsWith(key)).length);
      }
    }
    const maxB = Math.max(1, ...bars);
    const moods = list.filter((a) => a.mood);
    const avgMood = moods.length ? moods.reduce((s, a) => s + a.mood, 0) / moods.length : 0;
    $('#stats-body').innerHTML = `
      <div class="kpis">
        <div class="kpi"><b>${list.length}</b><span>actividades</span></div>
        <div class="kpi"><b>${fmtDur(total) || '0'}</b><span>tiempo total</span></div>
        <div class="kpi"><b>${streak}🔥</b><span>racha de días</span></div>
        <div class="kpi"><b>${activeDays}/${days}</b><span>días activos</span></div>
        <div class="kpi"><b>${avgMood ? MOODS[Math.round(avgMood)] : '—'}</b><span>ánimo promedio</span></div>
        <div class="kpi"><b>${activeDays ? fmtDur(Math.round(total / activeDays)) || '0' : '0'}</b><span>por día activo</span></div>
      </div>
      <div class="card"><b>${days <= 30 ? 'Actividades por día' : 'Actividades por mes'}</b>
        <div class="days">${bars.map((b) => `<span style="height:${(b / maxB) * 100}%"></span>`).join('')}</div></div>
      <div class="card"><b>Por categoría</b>
        ${rows.map((r) => `<div class="bar-row"><div class="lbl"><span>${esc(r.c.emoji)} ${esc(r.c.name)}</span>
          <span class="muted">${r.n} · ${fmtDur(r.min) || '0m'}</span></div>
          <div class="bar"><span style="width:${(r.min / maxMin) * 100}%;background:${esc(r.c.color)}"></span></div></div>`).join('')}
      </div>`;
  }

  function renderSettings() {
    $('#cat-list').innerHTML = visCats().map((c) =>
      `<button class="item" data-cat="${esc(c.id)}" style="--c:${esc(c.color)}"><div class="em">${esc(c.emoji)}</div>
       <div class="main"><div class="t">${esc(c.name)}</div><div class="s">${visActs().filter((a) => a.category_id === c.id).length} registros</div></div>
       <div class="right">Editar</div></button>`).join('');
    const sc = serverCfg();
    $('#acct-info').innerHTML = user
      ? `<div>Sesión: <b>${esc(user.email)}</b></div>
         <div class="muted small" style="margin:6px 0 12px">Última sincronización: ${meta.lastPull ? new Date(meta.lastPull).toLocaleString('es-MX') : '—'}</div>
         ${lastSyncError ? `<div class="small" style="color:var(--danger);margin-bottom:12px;word-break:break-word">Último error: ${esc(lastSyncError)}</div>` : ''}
         <div class="row"><button class="btn grow" id="sync-now">Sincronizar ahora</button><button class="btn danger" id="logout">Salir</button></div>`
      : `<div>Modo local (sin cuenta)${sc ? '' : ' · servidor no configurado'}</div>
         <div class="muted small" style="margin:6px 0 12px">Tus datos solo están en este teléfono. Al entrar con una cuenta se suben a la nube.</div>
         <button class="btn primary" id="go-login">Entrar o crear cuenta</button>`;
    $('#cfg-url').value = cfg.url || window.APP_CONFIG?.SUPABASE_URL || '';
    $('#cfg-key').value = cfg.key || window.APP_CONFIG?.SUPABASE_ANON_KEY || '';
    $('#version-info').textContent = `41 · versión ${APP_VERSION} · ${visActs().length} actividades`;
  }

  // ---------- hoja de actividad ----------
  let editAct = null, selCat = null, selMood = 0;
  function openAct(a) {
    editAct = a || null;
    const vc = visCats();
    selCat = a ? a.category_id : (selCat && vc.some((c) => c.id === selCat) ? selCat : vc[0]?.id);
    selMood = a?.mood || 0;
    $('#act-title-h').textContent = a ? 'Editar actividad' : 'Nueva actividad';
    $('#act-title').value = a?.title || '';
    $('#act-date').value = a?.date || curDay;
    const n = new Date();
    $('#act-time').value = a ? (a.time || '') : `${pad(n.getHours())}:${pad(n.getMinutes())}`;
    $('#act-dur').value = a?.duration_min || '';
    $('#act-notes').value = a?.notes || '';
    $('#act-del').classList.toggle('hidden', !a);
    drawActCats(); drawMood();
    openSheet('#sheet-act');
  }
  function drawActCats() {
    $('#act-cats').innerHTML = visCats().map((c) => `<button type="button" class="chip ${c.id === selCat ? 'on' : ''}" data-sc="${esc(c.id)}" style="--c:${esc(c.color)}">${esc(c.emoji)} ${esc(c.name)}</button>`).join('');
  }
  function drawMood() { $$('#act-mood button').forEach((b) => b.classList.toggle('on', +b.dataset.m === selMood)); }

  function saveAct(e) {
    e.preventDefault();
    if (!selCat) { toast('Crea una categoría primero'); return; }
    const rec = {
      ...(editAct || { id: uid(), deleted: false }),
      category_id: selCat,
      title: $('#act-title').value.trim(),
      date: $('#act-date').value,
      time: $('#act-time').value || null,
      duration_min: $('#act-dur').value ? Math.max(0, Math.min(1440, parseInt($('#act-dur').value, 10))) : null,
      mood: selMood || null,
      notes: $('#act-notes').value.trim() || null,
    };
    if (!rec.title || !rec.date) return;
    upsertLocal(acts, rec);
    curDay = rec.date;
    closeSheets();
    toast(editAct ? 'Actividad actualizada' : 'Actividad guardada ✓');
    render();
  }

  // ---------- hoja de categoría ----------
  let editCat = null, selColor = COLORS[0];
  function openCat(c) {
    editCat = c || null;
    selColor = c?.color || COLORS[cats.length % COLORS.length];
    $('#cat-name').value = c?.name || '';
    $('#cat-emoji').value = c?.emoji || '';
    $('#cat-del').classList.toggle('hidden', !c);
    $('#cat-colors').innerHTML = COLORS.map((col) => `<button type="button" data-col="${col}" style="background:${col}" class="${col === selColor ? 'on' : ''}"></button>`).join('');
    openSheet('#sheet-cat');
  }
  function saveCat(e) {
    e.preventDefault();
    const name = $('#cat-name').value.trim();
    if (!name) return;
    upsertLocal(cats, {
      ...(editCat || { id: uid(), deleted: false, sort: cats.length }),
      name, emoji: $('#cat-emoji').value.trim() || '•', color: selColor,
    });
    closeSheets(); render();
  }
  function delCat() {
    const n = visActs().filter((a) => a.category_id === editCat.id).length;
    if (!confirm(n ? `Esta categoría tiene ${n} registros. Se ocultará la categoría y sus registros quedarán "Sin categoría". ¿Continuar?` : '¿Eliminar categoría?')) return;
    upsertLocal(cats, { ...editCat, deleted: true });
    closeSheets(); render();
  }

  // ---------- hojas ----------
  function openSheet(sel) { $(sel).classList.remove('hidden'); history.pushState({ sheet: sel }, ''); }
  function closeSheets(fromPop) {
    const open = $$('.sheet:not(.hidden)');
    open.forEach((s) => s.classList.add('hidden'));
    if (open.length && !fromPop && history.state?.sheet) history.back();
  }

  // ---------- respaldo ----------
  function exportJson() {
    const data = JSON.stringify({ app: '41', version: 1, exported_at: nowIso(), categories: cats, activities: acts }, null, 2);
    const blob = new Blob([data], { type: 'application/json' });
    const a = document.createElement('a');
    a.href = URL.createObjectURL(blob);
    a.download = `41-respaldo-${today()}.json`;
    document.body.appendChild(a); a.click(); a.remove();
    // en Android (WebView) la descarga puede no funcionar: copiar al portapapeles como alternativa
    navigator.clipboard?.writeText(data).then(() => toast('Respaldo copiado al portapapeles'), () => {});
  }
  async function importJson(file) {
    try {
      const d = JSON.parse(await file.text());
      if (!Array.isArray(d.activities) || !Array.isArray(d.categories)) throw new Error('formato');
      let n = 0;
      for (const [list, src] of [[cats, d.categories], [acts, d.activities]]) {
        for (const r of src) {
          if (!r.id) continue;
          const i = list.findIndex((x) => x.id === r.id);
          if (i >= 0 && list[i].updated_at >= r.updated_at) continue;
          const rec = { ...r, dirty: true };
          if (i >= 0) list[i] = rec; else list.push(rec);
          n++;
        }
      }
      persist(); scheduleSync(100); render();
      toast(`Importados ${n} registros`);
    } catch { toast('Archivo no válido'); }
  }

  // ---------- eventos ----------
  function bind() {
    $('#auth-form').addEventListener('submit', (e) => { e.preventDefault(); doAuth(false); });
    $('#auth-signup').addEventListener('click', () => doAuth(true));
    $('#auth-local').addEventListener('click', () => { localStorage.setItem(LS.mode, 'local'); showApp(); });

    $$('.tabbar button').forEach((b) => b.addEventListener('click', () => {
      curView = b.dataset.view;
      $$('.tabbar button').forEach((x) => x.classList.toggle('on', x === b));
      $$('.view').forEach((v) => v.classList.toggle('hidden', v.id !== `view-${curView}`));
      $('#view-title').textContent = { today: 'Hoy', history: 'Historial', stats: 'Estadísticas', settings: 'Ajustes' }[curView];
      $('#fab').classList.toggle('hidden', curView === 'settings');
      $('#views').scrollTop = 0;
      render();
    }));

    $('#day-prev').addEventListener('click', () => { curDay = addDays(curDay, -1); render(); });
    $('#day-next').addEventListener('click', () => { curDay = addDays(curDay, 1); render(); });
    $('#day-label').addEventListener('click', () => { curDay = today(); render(); });
    $('#fab').addEventListener('click', () => openAct());
    $('#sync-btn').addEventListener('click', () => {
      if (!user) return toast('Modo local: entra con tu cuenta en Ajustes para sincronizar');
      if (lastSyncError) alert('Error de sincronización:\n\n' + lastSyncError + '\n\nSe reintentará al cerrar este mensaje.');
      sync();
    });

    document.addEventListener('click', (e) => {
      const t = e.target.closest('[data-act],[data-cat],[data-hc],[data-sc],[data-col],[data-d],[data-m],[data-close],#sync-now,#logout,#go-login');
      if (!t) return;
      if (t.dataset.act) openAct(acts.find((a) => a.id === t.dataset.act));
      else if (t.dataset.cat) openCat(cats.find((c) => c.id === t.dataset.cat));
      else if (t.dataset.hc !== undefined) { histCat = t.dataset.hc || null; renderHistory(); }
      else if (t.dataset.sc) { selCat = t.dataset.sc; drawActCats(); }
      else if (t.dataset.col) { selColor = t.dataset.col; $$('#cat-colors button').forEach((b) => b.classList.toggle('on', b === t)); }
      else if (t.dataset.d) $('#act-dur').value = t.dataset.d;
      else if (t.dataset.m) { selMood = selMood === +t.dataset.m ? 0 : +t.dataset.m; drawMood(); }
      else if (t.dataset.close !== undefined) closeSheets();
      else if (t.id === 'sync-now') sync();
      else if (t.id === 'logout') logout();
      else if (t.id === 'go-login') showAuth();
    });

    $('#act-form').addEventListener('submit', saveAct);
    $('#act-del').addEventListener('click', () => {
      if (!confirm('¿Eliminar esta actividad?')) return;
      upsertLocal(acts, { ...editAct, deleted: true }); closeSheets(); toast('Eliminada'); render();
    });
    $('#cat-add').addEventListener('click', () => openCat());
    $('#cat-form').addEventListener('submit', saveCat);
    $('#cat-del').addEventListener('click', delCat);
    $('#hist-search').addEventListener('input', () => renderHistory());
    $$('#stats-range button').forEach((b) => b.addEventListener('click', () => {
      statsRange = +b.dataset.r; $$('#stats-range button').forEach((x) => x.classList.toggle('on', x === b)); renderStats();
    }));
    $('#cfg-save').addEventListener('click', () => {
      cfg = { url: $('#cfg-url').value.trim(), key: $('#cfg-key').value.trim() };
      save(LS.cfg, cfg); initClient(); toast(serverCfg() ? 'Servidor guardado' : 'Configuración borrada'); render();
    });
    $('#export-btn').addEventListener('click', exportJson);
    $('#import-file').addEventListener('change', (e) => { if (e.target.files[0]) importJson(e.target.files[0]); e.target.value = ''; });

    // botón "atrás" de Android: cierra hojas abiertas
    window.addEventListener('popstate', () => closeSheets(true));
    const CapApp = window.Capacitor?.Plugins?.App;
    CapApp?.addListener('backButton', () => {
      if ($$('.sheet:not(.hidden)').length) closeSheets();
      else if (curView !== 'today') $('.tabbar button[data-view=today]').click();
      else CapApp.exitApp();
    });
    CapApp?.addListener('resume', () => { if (curDay !== today() && curView === 'today') curDay = today(); render(); if (user) sync(); });
    document.addEventListener('visibilitychange', () => { if (!document.hidden && user) scheduleSync(200); });
    window.addEventListener('online', () => user && scheduleSync(200));
  }

  bind();
  startAuthFlow();
})();

{
const $ = s => document.querySelector(s);
const esc = v => String(v ?? '').replace(/[&<>"']/g, c => ({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
const today = () => { const d = new Date(); return `${d.getFullYear()}-${String(d.getMonth()+1).padStart(2,'0')}-${String(d.getDate()).padStart(2,'0')}`; };
const S = window.TOKAIDO, K = window.KIRIEZU;
const BUNGEN = 'https://jpsearch.go.jp/item/cobas-118468';

// ===== 保存（城めぐりと同じ IndexedDB の rec を共有。id は k_宿場 / kw_区間番号） =====
let dbp = null;
function db() {
  if (!dbp) dbp = new Promise((res, rej) => {
    const r = indexedDB.open('castlemap', 1);
    r.onupgradeneeded = () => { const d = r.result; d.createObjectStore('rec', {keyPath: 'id'}); d.createObjectStore('custom', {keyPath: 'id'}); d.createObjectStore('photo', {keyPath: 'pid'}).createIndex('spot', 'spot'); };
    r.onsuccess = () => res(r.result); r.onerror = () => rej(r.error);
  });
  return dbp;
}
async function tx(mode, fn) {
  const d = await db();
  return new Promise((res, rej) => { const t = d.transaction('rec', mode); let out; const r = fn(t.objectStore('rec')); if (r) r.onsuccess = () => { out = r.result; }; t.oncomplete = () => res(out); t.onerror = () => rej(t.error); });
}
const recs = new Map();
async function save(id, patch) { const r = {...(recs.get(id) || {}), ...patch, id, updated: Date.now()}; recs.set(id, r); await tx('readwrite', st => st.put(r)); }

// ===== 地図 =====
const top = $('.top');
const setTop = () => document.documentElement.style.setProperty('--topH', top.offsetHeight + 'px');
setTop(); addEventListener('resize', setTop);
const map = L.map('map', {zoomControl: false}).setView([35.3, 138.3], 7);
L.tileLayer('https://cyberjapandata.gsi.go.jp/xyz/pale/{z}/{x}/{y}.png', {maxZoom: 18, attribution: '<a href="https://maps.gsi.go.jp/development/ichiran.html" target="_blank" rel="noopener">国土地理院</a>'}).addTo(map);
L.control.zoom({position: 'topleft'}).addTo(map);
setTimeout(() => map.invalidateSize(), 200);
function hint(t) { const h = $('#hint'); if (t) { h.textContent = t; h.hidden = false; } else h.hidden = true; }
function hintFlash(t) { hint(t); setTimeout(() => hint(''), 2500); }

// ===== 古地図 =====
let old = null, mode = 'none';
const opa = () => $('#opa').value / 100;
$('#sheet').innerHTML = K.map((s, i) => `<option value="${i}">${esc(s[0])} ${esc(s[1])}（${s[2]}年）</option>`).join('');
function setOverlay(m) {
  mode = m;
  document.querySelectorAll('[data-o]').forEach(b => b.classList.toggle('on', b.dataset.o === m));
  if (old) { old.remove(); old = null; }
  $('#ovl').hidden = m === 'none';
  if (m === 'edo') {
    $('#sheetLbl').hidden = false; $('#sheet').hidden = false;
    $('#ovlNote').innerHTML = '国立国会図書館『江戸切絵図』（尾張屋版）。位置合わせ：<a href="https://codh.rois.ac.jp/edo-maps/" target="_blank" rel="noopener">CODH 江戸マップ</a>・日本版Map Warper。切絵図はゆがみがあり、位置はおおよそです。';
    showSheet(+$('#sheet').value, true);
  } else if (m === 'meiji') {
    $('#sheetLbl').hidden = true; $('#sheet').hidden = true;
    old = L.tileLayer('https://ktgis.net/kjmapw/kjtilemap/tokyo50/2man/{z}/{x}/{y}.png', {tms: true, opacity: opa(), minZoom: 8, maxNativeZoom: 16, maxZoom: 18, attribution: '今昔マップ on the web（(C)谷 謙二）'}).addTo(map);
    $('#ovlNote').innerHTML = '明治後期（1896〜1909年）の地形図。この地図は、時系列地形図閲覧サイト「今昔マップ on the web」（(C)谷 謙二）により作成したものです。';
    if (map.getZoom() < 11) map.setView([35.45, 139.6], 11);
  }
}
function showSheet(i, fit) {
  if (old) old.remove();
  const s = K[i];
  old = L.tileLayer(`https://mapwarper.h-gis.jp/maps/tile/${s[3]}/{z}/{x}/{y}.png`, {opacity: opa(), maxZoom: 19, attribution: '国立国会図書館『江戸切絵図』・CODH・日本版Map Warper'}).addTo(map);
  if (fit) map.fitBounds([[s[4], s[5]], [s[6], s[7]]]);
}
$('#chips').addEventListener('click', e => { const b = e.target.closest('[data-o]'); if (b) setOverlay(b.dataset.o); });
$('#sheet').onchange = () => showSheet(+$('#sheet').value, true);
$('#opa').oninput = () => { $('#opaV').textContent = $('#opa').value + '%'; if (old) old.setOpacity(opa()); };

// ===== 東海道 =====
const shukuLayer = L.layerGroup().addTo(map);
let showShuku = true;
$('#tgShuku').onclick = () => { showShuku = !showShuku; $('#tgShuku').classList.toggle('on', showShuku); showShuku ? shukuLayer.addTo(map) : shukuLayer.remove(); };
const label = i => i === 0 ? '起点' : i === S.length - 1 ? '終点' : `${i}番目の宿`;
function draw() {
  shukuLayer.clearLayers();
  for (let i = 0; i < S.length - 1; i++) {
    const w = recs.get('kw_' + i);
    L.polyline([[S[i].lat, S[i].lng], [S[i+1].lat, S[i+1].lng]], w && w.walked ? {color: '#c8361b', weight: 5, opacity: .9} : {color: '#6b6359', weight: 3, opacity: .6, dashArray: '6 6'}).on('click', () => openShuku(i)).addTo(shukuLayer);
  }
  S.forEach((s, i) => {
    const r = recs.get('k_' + s.k) || {};
    const html = `<div class="pin ${r.stamp ? 'done' : ''}" style="width:30px;height:30px;font-size:12px;font-weight:700">${i === 0 || i === S.length - 1 ? '★' : i}${r.stamp ? '<span class="b">✓</span>' : ''}</div>`;
    L.marker([s.lat, s.lng], {icon: L.divIcon({className: '', html, iconSize: [30, 30], iconAnchor: [15, 15]}), title: s.n}).on('click', () => openShuku(i)).addTo(shukuLayer);
  });
  const st = S.filter(s => (recs.get('k_' + s.k) || {}).stamp).length;
  let wk = 0; for (let i = 0; i < S.length - 1; i++) if ((recs.get('kw_' + i) || {}).walked) wk++;
  $('#prog').innerHTML = `東海道　宿場スタンプ <b>${st}</b> / ${S.length} ・ 歩いた区間 <b>${wk}</b> / ${S.length - 1}`;
}

// ===== シート =====
const box = $('#sheetBox'), body = $('#sheetBody');
const open = h => { body.innerHTML = h; box.hidden = false; box.scrollTop = 0; };
const close = () => { box.hidden = true; };
$('#sheetClose').onclick = close;
map.on('click', close);
let cur = -1;
function segHtml(i) {
  if (i < 0 || i >= S.length - 1) return '';
  const w = recs.get('kw_' + i) || {};
  return `<label class="f seg1"><input type="checkbox" data-seg="${i}" ${w.walked ? 'checked' : ''}> ${esc(S[i].n)} → ${esc(S[i+1].n)} を歩いた${w.date ? `（${esc(w.date)}）` : ''}</label>`;
}
function openShuku(i) {
  const s = S[i]; cur = i; const r = recs.get('k_' + s.k) || {};
  open(`<div class="hd"><div class="pin ${r.stamp ? 'done' : ''}" style="font-weight:700">${i === 0 || i === S.length - 1 ? '★' : i}</div><div><h2>${esc(s.n)}</h2><p>東海道 ${label(i)} ・ ${esc(s.p)}${s.approx ? ' ・ 位置は目安' : ''}</p></div></div>
  <div class="wiki" id="wiki" hidden></div>
  <div class="seg" style="grid-template-columns:1fr 1fr"><button id="stampBtn" class="${r.stamp ? 'on' : ''}" data-s="${r.stamp ? 'done' : 'none'}">${r.stamp ? '訪れた（スタンプ済み）' : '訪れたらスタンプ'}</button><button id="zoomBtn" data-s="none">地図で近くを見る</button></div>
  ${r.stamp && r.date ? `<p class="note">訪れた日：${esc(r.date)}</p>` : ''}
  <div class="sec">歩いた区間</div>${segHtml(i - 1)}${segHtml(i)}
  <div class="sec">江戸時代の絵図で見る</div>
  <p class="note">幕府が1800年ごろに作らせた「東海道分間延絵図」で、宿場の様子を見られます（国立文化財機構）。</p>
  <div class="btns"><a class="btn ghost" href="${BUNGEN}" target="_blank" rel="noopener">五海道其外分間延絵図を開く</a></div>`);
  loadWiki(s);
  $('#stampBtn').onclick = async () => { const on = !r.stamp; await save('k_' + s.k, {stamp: on, date: on ? today() : ''}); draw(); openShuku(i); };
  $('#zoomBtn').onclick = () => { close(); map.setView([s.lat, s.lng], 15); };
  body.querySelectorAll('[data-seg]').forEach(c => c.onchange = async () => { await save('kw_' + c.dataset.seg, {walked: c.checked, date: c.checked ? today() : ''}); draw(); openShuku(i); });
}
const wcache = new Map();
async function loadWiki(s) {
  try {
    const t = (s.wiki || s.n).replace(/ /g, '_');
    let j = wcache.get(t);
    if (!j) { const r = await fetch('https://ja.wikipedia.org/api/rest_v1/page/summary/' + encodeURIComponent(t)); if (!r.ok) return; j = await r.json(); wcache.set(t, j); }
    if (j.type === 'disambiguation' || S[cur] !== s) return;
    const el = $('#wiki'); if (!el) return;
    const src = j.thumbnail ? j.thumbnail.source.replace(/\/\d+px-/, '/640px-') : '';
    const ex = j.extract ? j.extract.split('。').slice(0, 2).join('。') + '。' : '';
    const link = j.content_urls && j.content_urls.mobile ? j.content_urls.mobile.page : '';
    el.innerHTML = (src ? `<img src="${esc(src)}" alt="${esc(s.n)}（Wikipediaの写真）" onerror="this.remove()">` : '') + (ex ? `<p class="desc">${esc(ex)}</p>` : '') + `<p class="note">出典：Wikipedia${link ? ` ・ <a href="${esc(link)}" target="_blank" rel="noopener">記事を見る</a>` : ''}</p>`;
    el.hidden = false;
  } catch (e) { /* 圏外では表示しない */ }
}
function km(a, b) { const R = 6371, t = x => x * Math.PI / 180, dLa = t(b.lat - a.lat), dLo = t(b.lng - a.lng); const h = Math.sin(dLa/2)**2 + Math.cos(t(a.lat)) * Math.cos(t(b.lat)) * Math.sin(dLo/2)**2; return 2 * R * Math.asin(Math.sqrt(h)); }
let me = null, meM = null;
function list(near) {
  let arr = S.map((s, i) => ({s, i, d: me ? km(me, s) : null}));
  if (near && me) arr = arr.sort((a, b) => a.d - b.d).slice(0, 10);
  open(`<div class="hd"><h2>${near ? '近くの宿場' : '東海道の宿場'}</h2></div><ul class="list">${arr.map(o => { const r = recs.get('k_' + o.s.k) || {}; return `<li><button data-i="${o.i}"><span class="mini ${r.stamp ? 'done' : ''}"></span><span><span class="nm">${esc(o.s.n)}</span><br><span class="mt">${label(o.i)} ・ ${esc(o.s.p)}</span></span><span class="dist">${o.d !== null ? o.d.toFixed(1) + 'km' : (r.stamp ? '済' : '')}</span></button></li>`; }).join('')}</ul>`);
  body.querySelectorAll('[data-i]').forEach(b => b.onclick = () => { const i = +b.dataset.i; map.setView([S[i].lat, S[i].lng], 13); openShuku(i); });
}
$('#btnList').onclick = () => list(false);
$('#btnLocate').onclick = () => {
  if (me && map.getZoom() >= 10 && map.getCenter().distanceTo([me.lat, me.lng]) < 2000) { list(true); return; }
  if (!navigator.geolocation) { hintFlash('この端末では現在地を使えません'); return; }
  hint('現在地を取得しています…');
  navigator.geolocation.getCurrentPosition(p => {
    me = {lat: p.coords.latitude, lng: p.coords.longitude};
    if (meM) meM.remove();
    meM = L.marker([me.lat, me.lng], {icon: L.divIcon({className: '', html: '<div class="me"></div>', iconSize: [18, 18], iconAnchor: [9, 9]}), interactive: false}).addTo(map);
    close(); map.setView([me.lat, me.lng], 14); hintFlash('もう一度押すと、近くの宿場を一覧で表示します');
  }, () => hintFlash('現在地を取得できませんでした（位置情報の許可を確認してください）'), {enableHighAccuracy: true, timeout: 15000});
};

(async () => {
  try { (await tx('readonly', st => st.getAll())).forEach(r => recs.set(r.id, r)); } catch (e) { hintFlash('記録を読み込めませんでした'); }
  draw();
})();
}

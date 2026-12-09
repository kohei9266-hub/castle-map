{
// ===== 設定 =====
const WALK_OK = 15; // 徒歩何分までなら電車で行くか
const ICON = {
  castle: '<svg viewBox="0 0 24 24"><path d="M4 20h16M6 20v-6h12v6M8 14V9h8v5M10 9V5h4v4M5 14l1-2h12l1 2"/></svg>',
  museum: '<svg viewBox="0 0 24 24"><path d="M3 9l9-5 9 5M5 10v8M9.5 10v8M14.5 10v8M19 10v8M3 20h18"/></svg>',
  site: '<svg viewBox="0 0 24 24"><path d="M6 21V4M6 4h11l-2.5 4L17 12H6"/></svg>'
};
const TYPE_LABEL = {castle: '城', museum: '資料館', site: '史跡'};
const STATUS_LABEL = {none: '未訪問', want: '行きたい', done: '訪問済み'};
const PREFS = {'北海道': ['北海道'], '関東': ['茨城県','栃木県','群馬県','埼玉県','千葉県','東京都','神奈川県'], '中部': ['山梨県','静岡県','愛知県','岐阜県'], '北信越': ['新潟県','富山県','石川県','福井県','長野県']};
const regionOf = p => Object.keys(PREFS).find(r => PREFS[r].includes(p)) || 'その他';
const $ = s => document.querySelector(s);
const esc = v => String(v ?? '').replace(/[&<>"']/g, c => ({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
const today = () => { const d = new Date(); return `${d.getFullYear()}-${String(d.getMonth()+1).padStart(2,'0')}-${String(d.getDate()).padStart(2,'0')}`; };

// ===== 保存（IndexedDB：このスマホの中） =====
let dbp = null;
function db() {
  if (!dbp) dbp = new Promise((res, rej) => {
    const r = indexedDB.open('castlemap', 1);
    r.onupgradeneeded = () => {
      const d = r.result;
      d.createObjectStore('rec', {keyPath: 'id'});
      d.createObjectStore('custom', {keyPath: 'id'});
      d.createObjectStore('photo', {keyPath: 'pid'}).createIndex('spot', 'spot');
    };
    r.onsuccess = () => res(r.result); r.onerror = () => rej(r.error);
  });
  return dbp;
}
async function tx(store, mode, fn) {
  const d = await db();
  return new Promise((res, rej) => {
    const t = d.transaction(store, mode); const s = t.objectStore(store); let out;
    const r = fn(s); if (r) r.onsuccess = () => { out = r.result; };
    t.oncomplete = () => res(out); t.onerror = () => rej(t.error);
  });
}
const getAll = s => tx(s, 'readonly', st => st.getAll());
const put = (s, v) => tx(s, 'readwrite', st => st.put(v));
const del = (s, k) => tx(s, 'readwrite', st => st.delete(k));
const photosOf = id => tx('photo', 'readonly', st => st.index('spot').getAll(id));

// ===== 状態 =====
const recs = new Map();
let custom = [];
const filt = {region: 'all', status: null, train: false};
let me = null, meMarker = null, addMode = false, urls = [];

function spots() {
  return [...window.SPOTS.map(s => ({type: 'castle', ...s})), ...custom].map(s => {
    const r = recs.get(s.id) || {};
    return {...s,
      station: r.station ?? s.station, walk: r.walk !== undefined ? r.walk : s.walk,
      parking: r.parking ?? s.parking ?? '未確認', verified: !!r.verified,
      status: r.status || 'none', rec: r};
  });
}
const trainOK = s => s.walk !== null && s.walk !== undefined && s.walk !== '' && Number(s.walk) <= WALK_OK;
const visible = s => (filt.region === 'all' || s.region === filt.region) && (!filt.status || s.status === filt.status) && (!filt.train || trainOK(s));
function km(a, b) {
  const R = 6371, t = x => x * Math.PI / 180;
  const dLa = t(b.lat - a.lat), dLo = t(b.lng - a.lng);
  const h = Math.sin(dLa/2)**2 + Math.cos(t(a.lat)) * Math.cos(t(b.lat)) * Math.sin(dLo/2)**2;
  return 2 * R * Math.asin(Math.sqrt(h));
}

// ===== 地図 =====
const top = $('.top');
const setTop = () => document.documentElement.style.setProperty('--topH', top.offsetHeight + 'px');
setTop(); addEventListener('resize', setTop);
const map = L.map('map', {zoomControl: false}).setView([36.2, 138.6], 7);
L.tileLayer('https://cyberjapandata.gsi.go.jp/xyz/pale/{z}/{x}/{y}.png', {
  maxZoom: 18, attribution: '<a href="https://maps.gsi.go.jp/development/ichiran.html" target="_blank" rel="noopener">国土地理院</a>'
}).addTo(map);
L.control.zoom({position: 'topleft'}).addTo(map);
const layer = (L.markerClusterGroup ? L.markerClusterGroup({
  maxClusterRadius: 40, showCoverageOnHover: false, spiderfyOnMaxZoom: true,
  iconCreateFunction: c => {
    const ms = c.getAllChildMarkers(), done = ms.filter(m => m.options.st === 'done').length;
    return L.divIcon({className: '', html: `<div class="clu${done ? ' has' : ''}"><b>${ms.length}</b>${done ? `<small>${done}済</small>` : ''}</div>`, iconSize: [42, 42], iconAnchor: [21, 21]});
  }
}) : L.layerGroup()).addTo(map);
setTimeout(() => map.invalidateSize(), 200);
let fitted = false;

function pinHtml(s) {
  const b = s.status === 'done' ? '<span class="b">✓</span>' : s.status === 'want' ? '<span class="b">★</span>' : '';
  return `<div class="pin ${s.status}">${ICON[s.type] || ICON.castle}${b}</div>`;
}
function draw() {
  layer.clearLayers();
  const all = spots();
  all.filter(visible).forEach(s => {
    const m = L.marker([s.lat, s.lng], {icon: L.divIcon({className: '', html: pinHtml(s), iconSize: [34, 34], iconAnchor: [17, 17]}), title: s.name, keyboard: true, st: s.status});
    m.on('click', () => openDetail(s.id));
    layer.addLayer(m);
  });
  if (!fitted && all.length) { fitted = true; map.fitBounds(L.latLngBounds(all.map(s => [s.lat, s.lng])), {padding: [20, 20]}); }
  const base = all.filter(s => filt.region === 'all' || s.region === filt.region);
  const done = base.filter(s => s.status === 'done').length;
  $('#prog').innerHTML = `${filt.region === 'all' ? '全エリア' : esc(filt.region)} 訪問 <b>${done}</b> / ${base.length}`;
}

// ===== フィルター =====
$('#chips').addEventListener('click', e => {
  const b = e.target.closest('button'); if (!b) return;
  const f = b.dataset.f, v = b.dataset.v;
  if (f === 'region') { filt.region = v; document.querySelectorAll('[data-f=region]').forEach(x => x.classList.toggle('on', x === b)); }
  if (f === 'status') { filt.status = filt.status === v ? null : v; document.querySelectorAll('[data-f=status]').forEach(x => x.classList.toggle('on', filt.status === x.dataset.v)); }
  if (f === 'train') { filt.train = !filt.train; b.classList.toggle('on', filt.train); }
  draw();
});

// ===== シート =====
const sheet = $('#sheet'), body = $('#sheetBody');
function freeUrls() { urls.forEach(u => URL.revokeObjectURL(u)); urls = []; }
function openSheet(html) { body.innerHTML = html; sheet.hidden = false; sheet.scrollTop = 0; }
function closeSheet() { sheet.hidden = true; }
$('#sheetClose').onclick = closeSheet;
map.on('click', e => { if (addMode) startAdd(e.latlng); else closeSheet(); });
function hint(t) { const h = $('#hint'); if (t) { h.textContent = t; h.hidden = false; } else h.hidden = true; }

function accessTags(s) {
  const t = [];
  if (trainOK(s)) t.push('<span class="tag ok">電車でOK</span>'); else t.push('<span class="tag car">車がおすすめ</span>');
  t.push(`<span class="tag">駐車場：${esc(s.parking)}</span>`);
  if (!s.verified) t.push('<span class="tag warn">アクセス情報 未確認</span>');
  return t.join('');
}
let cur = null;
async function openDetail(id) {
  const s = spots().find(x => x.id === id); if (!s) return; cur = id;
  const r = s.rec, ph = await photosOf(id);
  freeUrls();
  const walkTxt = (s.walk === null || s.walk === undefined || s.walk === '') ? '駅から遠い（車・バス向き）' : `徒歩 約${Number(s.walk)}分`;
  const photoHtml = ph.map(p => { const u = URL.createObjectURL(p.blob); urls.push(u); return `<div class="ph"><img src="${u}" alt="${esc(s.name)}の写真"><button class="del" data-pid="${esc(p.pid)}" aria-label="写真を削除">×</button></div>`; }).join('');
  const hero = ph.length ? `<div class="hero"><img src="${urls[0]}" alt="${esc(s.name)}（自分の写真）"></div>` : '';
  openSheet(`
    <div class="hd">${pinHtml(s)}<div><h2>${esc(s.name)}</h2><p>${esc(s.pref)} ・ ${esc(TYPE_LABEL[s.type] || '城')}${s.series ? ' ・ ' + esc(s.series) : ''}</p></div></div>
    ${hero}<div class="wiki" id="wiki" hidden></div>
    ${s.desc ? `<p class="desc">${esc(s.desc)}</p><p class="note">概要は目安です。</p>` : ''}
    <div class="tags">${accessTags(s)}</div>
    <div class="seg" id="seg">${['none','want','done'].map(k => `<button data-s="${k}" class="${s.status === k ? 'on' : ''}">${STATUS_LABEL[k]}</button>`).join('')}</div>
    <dl><dt>最寄駅</dt><dd>${esc(s.station || '未登録')}</dd><dt>駅から</dt><dd>${esc(walkTxt)}</dd><dt>駐車場</dt><dd>${esc(s.parking)}</dd>
    ${me ? `<dt>現在地から</dt><dd>約${km(me, s).toFixed(1)}km（直線）</dd>` : ''}</dl>
    <div class="sec">訪問の記録</div>
    <div class="row2"><div><label class="f" for="vDate">訪問日</label><input class="in" type="date" id="vDate" value="${esc(r.date || '')}"></div>
    <div><label class="f">評価</label><div class="stars" id="stars">${[1,2,3,4,5].map(n => `<button data-n="${n}" class="${(r.rating||0) >= n ? 'on' : ''}" aria-label="${n}つ星">★</button>`).join('')}</div></div></div>
    <label class="f"><input type="checkbox" id="vGoshuin" ${r.goshuin ? 'checked' : ''}> 御城印を買った</label>
    <label class="f" for="vMemo">感想・メモ</label><textarea class="in" id="vMemo" placeholder="天守からの眺めが良かった。次は桜の季節に。">${esc(r.memo || '')}</textarea>
    <label class="f">写真</label><div class="photos">${photoHtml}<button class="add" id="addPhoto">＋ 写真を追加</button></div>
    <div class="btns"><button class="btn" id="saveRec">記録を保存</button><button class="btn ghost" id="mapsLink">地図アプリで開く</button></div>
    <details class="sec" id="editAcc"><summary>アクセス情報を確認・修正する</summary>
      <label class="f" for="aSt">最寄駅</label><input class="in" id="aSt" value="${esc(s.station || '')}">
      <div class="row2"><div><label class="f" for="aWalk">徒歩（分）空欄＝遠い</label><input class="in" id="aWalk" type="number" inputmode="numeric" min="0" value="${s.walk ?? ''}"></div>
      <div><label class="f" for="aPark">駐車場</label><select class="in" id="aPark">${['未確認','あり（無料）','あり（有料）','近くにあり','なし'].map(o => `<option ${o === s.parking ? 'selected' : ''}>${o}</option>`).join('')}</select></div></div>
      <label class="f"><input type="checkbox" id="aVer" ${s.verified ? 'checked' : ''}> 公式サイトなどで確認済み</label>
      <p class="note">徒歩${WALK_OK}分以内なら「電車でOK」、それより遠ければ「車がおすすめ」と表示します。</p>
      <div class="btns"><button class="btn" id="saveAcc">アクセス情報を保存</button>${id.startsWith('c_') ? '<button class="btn ghost" id="delSpot">このスポットを削除</button>' : ''}</div>
    </details>`);
  loadWiki(s, ph.length > 0);
  let rating = r.rating || 0;
  $('#seg').onclick = async e => { const b = e.target.closest('button'); if (!b) return; await saveRec({status: b.dataset.s, date: b.dataset.s === 'done' && !$('#vDate').value ? today() : $('#vDate').value}); openDetail(id); };
  $('#stars').onclick = e => { const b = e.target.closest('button'); if (!b) return; rating = +b.dataset.n === rating ? 0 : +b.dataset.n; document.querySelectorAll('#stars button').forEach(x => x.classList.toggle('on', +x.dataset.n <= rating)); };
  $('#saveRec').onclick = async () => { await saveRec({date: $('#vDate').value, rating, memo: $('#vMemo').value, goshuin: $('#vGoshuin').checked}); hintFlash('記録を保存しました'); };
  $('#addPhoto').onclick = () => $('#photoInput').click();
  body.querySelectorAll('.del').forEach(b => b.onclick = async () => { if (confirm('この写真を削除しますか？')) { await del('photo', b.dataset.pid); openDetail(id); } });
  $('#mapsLink').onclick = () => window.open(`https://www.google.com/maps/search/?api=1&query=${s.lat},${s.lng}`, '_blank', 'noopener');
  $('#saveAcc').onclick = async () => { const w = $('#aWalk').value.trim(); await saveRec({station: $('#aSt').value.trim(), walk: w === '' ? null : Number(w), parking: $('#aPark').value, verified: $('#aVer').checked}); openDetail(id); hintFlash('アクセス情報を保存しました'); };
  const ds = $('#delSpot'); if (ds) ds.onclick = async () => { if (!confirm('このスポットと記録を削除しますか？')) return; await del('custom', id); await del('rec', id); custom = custom.filter(c => c.id !== id); recs.delete(id); closeSheet(); draw(); };
}
const wikiCache = new Map();
async function loadWiki(s, hasOwn) {
  if (s.id.startsWith('c_')) return;
  try {
    const title = (s.wiki || s.name).replace(/ /g, '_');
    let j = wikiCache.get(title);
    if (!j) {
      const r = await fetch('https://ja.wikipedia.org/api/rest_v1/page/summary/' + encodeURIComponent(title));
      if (!r.ok) return;
      j = await r.json(); wikiCache.set(title, j);
    }
    if (j.type === 'disambiguation' || cur !== s.id) return;
    const el = $('#wiki'); if (!el) return;
    const link = j.content_urls && j.content_urls.mobile ? j.content_urls.mobile.page : '';
    const src = j.thumbnail ? j.thumbnail.source.replace(/\/\d+px-/, '/640px-') : '';
    const img = !hasOwn && src ? `<img src="${esc(src)}" alt="${esc(s.name)}（Wikipediaの写真）" onerror="this.remove()">` : '';
    el.innerHTML = img + `<p class="note">${img ? '写真・' : ''}出典：Wikipedia${link ? ` ・ <a href="${esc(link)}" target="_blank" rel="noopener">記事を見る</a>` : ''}</p>`;
    el.hidden = false;
  } catch (err) { /* 圏外などでは表示しない */ }
}
async function saveRec(patch) {
  const r = {...(recs.get(cur) || {}), ...patch, id: cur, updated: Date.now()};
  recs.set(cur, r); await put('rec', r); draw();
}
function hintFlash(t) { hint(t); setTimeout(() => hint(''), 2500); }

// ===== 写真（保存時に縮小） =====
$('#photoInput').addEventListener('change', async e => {
  const files = [...e.target.files]; e.target.value = ''; if (!cur) return;
  hint('写真を保存しています…');
  for (const f of files) {
    try { const blob = await shrink(f, 1600, 0.82); await put('photo', {pid: cur + '_' + Date.now() + Math.random().toString(36).slice(2, 6), spot: cur, blob, ts: Date.now()}); }
    catch (err) { hintFlash('写真を読み込めませんでした'); }
  }
  hint(''); openDetail(cur);
});
function shrink(file, max, q) {
  return new Promise((res, rej) => {
    const img = new Image(), u = URL.createObjectURL(file);
    img.onload = () => {
      const k = Math.min(1, max / Math.max(img.width, img.height));
      const c = document.createElement('canvas'); c.width = Math.round(img.width * k); c.height = Math.round(img.height * k);
      c.getContext('2d').drawImage(img, 0, 0, c.width, c.height); URL.revokeObjectURL(u);
      c.toBlob(b => b ? res(b) : rej(new Error('blob')), 'image/jpeg', q);
    };
    img.onerror = () => { URL.revokeObjectURL(u); rej(new Error('img')); }; img.src = u;
  });
}

// ===== 現在地と近くのスポット =====
// 1回目：現在地へ移動 ／ 現在地を表示中にもう一度：近くのスポット一覧
$('#btnLocate').onclick = () => {
  if (me && map.getZoom() >= 10 && map.getCenter().distanceTo([me.lat, me.lng]) < 2000) { showList(true); return; }
  if (!navigator.geolocation) { hintFlash('この端末では現在地を使えません'); return; }
  hint('現在地を取得しています…');
  navigator.geolocation.getCurrentPosition(p => {
    me = {lat: p.coords.latitude, lng: p.coords.longitude};
    if (meMarker) meMarker.remove();
    meMarker = L.marker([me.lat, me.lng], {icon: L.divIcon({className: '', html: '<div class="me"></div>', iconSize: [18, 18], iconAnchor: [9, 9]}), interactive: false}).addTo(map);
    closeSheet(); map.setView([me.lat, me.lng], 12);
    hintFlash('もう一度押すと、近くのスポットを一覧で表示します');
  }, () => hintFlash('現在地を取得できませんでした（位置情報の許可を確認してください）'), {enableHighAccuracy: true, timeout: 15000});
};
function showList(near) {
  let arr = spots().filter(visible);
  if (near && me) arr = arr.map(s => ({...s, d: km(me, s)})).sort((a, b) => a.d - b.d).slice(0, 15);
  else arr.sort((a, b) => a.region.localeCompare(b.region) || a.pref.localeCompare(b.pref) || a.name.localeCompare(b.name));
  openSheet(`<div class="hd"><h2>${near ? '近くのスポット' : '一覧'}</h2></div><p class="note">${arr.length}件（上の絞り込みが反映されます）</p>
  <ul class="list">${arr.map(s => `<li><button data-id="${esc(s.id)}"><span class="mini ${s.status}"></span><span><span class="nm">${esc(s.name)}</span><br><span class="mt">${esc(s.pref)} ・ ${trainOK(s) ? '電車でOK' : '車がおすすめ'}</span></span><span class="dist">${s.d !== undefined ? s.d.toFixed(1) + 'km' : esc(STATUS_LABEL[s.status])}</span></button></li>`).join('')}</ul>`);
  body.querySelectorAll('.list button').forEach(b => b.onclick = () => { const s = arr.find(x => x.id === b.dataset.id); map.setView([s.lat, s.lng], 14); openDetail(s.id); });
}
$('#btnList').onclick = () => showList(false);

// ===== メニュー（集計・追加・バックアップ） =====
$('#btnMenu').onclick = () => {
  const all = spots();
  const stat = Object.keys(PREFS).map(r => { const a = all.filter(s => s.region === r); return `<div><b>${a.filter(s => s.status === 'done').length}<small style="font-size:13px;color:var(--sub)"> / ${a.length}</small></b><span>${r}</span></div>`; }).join('');
  openSheet(`<div class="hd"><h2>メニュー</h2></div>
  <div class="stat">${stat}</div><p class="note">行きたい：${all.filter(s => s.status === 'want').length}件 ・ 御城印：${all.filter(s => s.rec.goshuin).length}件</p>
  <div class="sec">スポットを追加</div><p class="note">資料館や史跡など、地図にないスポットを追加できます。</p>
  <div class="btns"><button class="btn" id="mAdd">地図で場所を選んで追加</button></div>
  <div class="sec">バックアップ</div><p class="note">記録と写真はこのスマホの中に保存されています。機種変更に備えて、ときどき書き出してください。</p>
  <div class="btns"><button class="btn" id="mExport">バックアップを書き出す</button><button class="btn ghost" id="mImport">バックアップを読み込む</button></div>
  <div class="sec">データについて</div><p class="note">初期データは日本100名城・続日本100名城（関東・中部・北信越）です。位置や最寄駅・徒歩分数は目安で、すべて「未確認」から始まります。訪問前に公式サイトで確かめてください。地図：国土地理院。</p>`);
  $('#mAdd').onclick = () => { closeSheet(); addMode = true; hint('地図をタップして場所を選んでください'); };
  $('#mExport').onclick = exportData;
  $('#mImport').onclick = () => $('#importInput').click();
};
function startAdd(ll) {
  addMode = false; hint('');
  openSheet(`<div class="hd"><h2>スポットを追加</h2></div>
  <label class="f" for="nName">名前</label><input class="in" id="nName" placeholder="〇〇歴史資料館">
  <div class="row2"><div><label class="f" for="nType">種類</label><select class="in" id="nType"><option value="museum">資料館</option><option value="site">史跡</option><option value="castle">城</option></select></div>
  <div><label class="f" for="nPref">都県</label><select class="in" id="nPref">${Object.values(PREFS).flat().map(p => `<option>${p}</option>`).join('')}<option>その他</option></select></div></div>
  <div class="row2"><div><label class="f" for="nSt">最寄駅</label><input class="in" id="nSt"></div><div><label class="f" for="nWalk">徒歩（分）</label><input class="in" id="nWalk" type="number" inputmode="numeric" min="0"></div></div>
  <p class="note" id="nErr" style="color:var(--shu)" hidden>名前を入力してください</p>
  <div class="btns"><button class="btn" id="nSave">追加する</button></div>`);
  $('#nName').oninput = () => { $('#nErr').hidden = true; };
  $('#nSave').onclick = async () => {
    const name = $('#nName').value.trim(); if (!name) { $('#nErr').hidden = false; return; }
    const w = $('#nWalk').value.trim(), pref = $('#nPref').value;
    const s = {id: 'c_' + Date.now(), name, type: $('#nType').value, pref, region: regionOf(pref), series: '自分で追加', lat: ll.lat, lng: ll.lng, station: $('#nSt').value.trim(), walk: w === '' ? null : Number(w)};
    await put('custom', s); custom.push(s); draw(); openDetail(s.id);
  };
}
async function exportData() {
  hint('書き出しています…');
  const ph = await getAll('photo');
  const toUrl = b => new Promise(r => { const fr = new FileReader(); fr.onload = () => r(fr.result); fr.readAsDataURL(b); });
  const photos = []; for (const p of ph) photos.push({pid: p.pid, spot: p.spot, ts: p.ts, data: await toUrl(p.blob)});
  const json = JSON.stringify({app: 'castlemap', v: 1, exported: new Date().toISOString(), records: [...recs.values()], custom, photos});
  const a = document.createElement('a'); a.href = URL.createObjectURL(new Blob([json], {type: 'application/json'}));
  a.download = `城めぐり帳_バックアップ_${today()}.json`; document.body.appendChild(a); a.click(); a.remove();
  hintFlash('バックアップを書き出しました');
}
$('#importInput').addEventListener('change', async e => {
  const f = e.target.files[0]; e.target.value = ''; if (!f) return;
  try {
    const d = JSON.parse(await f.text()); if (d.app !== 'castlemap') throw new Error('format');
    if (!confirm('バックアップを読み込みます。同じスポットの記録は上書きされます。よろしいですか？')) return;
    hint('読み込んでいます…');
    for (const r of d.records || []) { await put('rec', r); recs.set(r.id, r); }
    for (const c of d.custom || []) { await put('custom', c); if (!custom.some(x => x.id === c.id)) custom.push(c); }
    for (const p of d.photos || []) { const blob = await (await fetch(p.data)).blob(); await put('photo', {pid: p.pid, spot: p.spot, ts: p.ts, blob}); }
    draw(); closeSheet(); hintFlash('バックアップを読み込みました');
  } catch (err) { hintFlash('このファイルは読み込めませんでした'); }
});

// ===== 起動 =====
(async () => {
  try {
    (await getAll('rec')).forEach(r => recs.set(r.id, r));
    custom = await getAll('custom');
  } catch (err) { hintFlash('記録を読み込めませんでした'); }
  draw();
})();
}

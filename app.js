// Jasmin Clean — экран расчёта внутри Telegram (мини-приложение).
// Считает по тем же правилам, что app/pricing.py. Окончательную сумму бот пересчитывает сам и сумме со страницы не доверяет.
// Панель v8 (версия бота 10): режимы calc (расчёт и оформление), my (мой заказ заказчика), g (заказы менеджера и собственника).
// Данные приходят в ссылке (без имени и телефона), ответ уходит боту через sendData. Права и суммы проверяет бот.
{
  const tg = window.Telegram && window.Telegram.WebApp;
  const $ = id => document.getElementById(id);
  const SVC = {sofa: 'Диван', carpet: 'Ковёр', mattress: 'Матрас', chair: 'Стулья и кресла'};
  const SOIL = [['light', 'Лёгкое'], ['medium', 'Среднее +20%'], ['heavy', 'Сильное +50%']];
  const SOIL_RU = {light: 'лёгкое', medium: 'среднее', heavy: 'сильное'};
  const CITY = {almaty: 'Алматы', batumi: 'Батуми'};
  const Q = new URLSearchParams(location.search);
  let region = Q.get('r') === 'batumi' ? 'batumi' : 'almaty';
  const MODE = ['my', 'g'].includes(Q.get('m')) ? Q.get('m') : 'calc';
  const D = (() => { try { const b = (Q.get('d') || '').replace(/-/g, '+').replace(/_/g, '/'); if (!b) return {};
    return JSON.parse(new TextDecoder().decode(Uint8Array.from(atob(b + '='.repeat((4 - b.length % 4) % 4)), c => c.charCodeAt(0)))); } catch (e) { return {}; } })();
  let P = null, R = null, cur = null, items = [], late = false, FIX = null, day = null, hour = null, editIdx = null, ACC = null;

  const esc = s => String(s).replace(/[&<>"']/g, c => ({'&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;'}[c]));
  const pyRound = x => { const f = Math.floor(x), d = x - f; return d > 0.5 ? f + 1 : d < 0.5 ? f : (f % 2 === 0 ? f : f + 1); };
  const SCREEN = 9;  // версия формата prices.json, с которой умеет считать этот экран
  // «не число» не показываем никогда: нет цены — значит «по запросу»
  const mnb = v => `<span class="nb">${money(v)}</span>`;  // сумма и единица в HTML не разрываются
  const nbs = t => esc(t).replace(/ (м²|₾|₸|шт\.)/g, '\u00a0$1').replace(/× /g, '×\u00a0').replace(/(\d) (\d)/g, '$1\u00a0$2');
  const money = v => Number.isFinite(+v) ? pyRound(+v).toLocaleString('ru-RU').replace(/\u00a0/g, ' ') + ' ' + R.currency : 'по запросу';

  function itemCalc(it) {
    const p = it.p, svc = it.service;
    let base = 0, label = SVC[svc] === 'Стулья и кресла' ? 'Стул / кресло' : SVC[svc], req = [], ns = false;
    const parts = [];  // строки расчёта [текст, сумма]: каждая округляется, итог предмета = их сумма (как в pricing.py)
    const part = (t, a) => parts.push([t, pyRound(a)]);
    if (svc === 'carpet') {
      const area = dim(p.length) * dim(p.width), pr = R.items[p.kind];
      base = pr.price * area; part(`чистка ${fmtA(area)} м² × ${money(pr.price)}`, base); label = `${p.unk && p.kind === 'carpet' ? 'Ковёр (тип не указан)' : pr.name}, ${area.toFixed(1).replace(/\.0$/, '').replace('.', ',')} м²`;
    } else if (p.kind === 'other') {
      label += ' (нестандартный)' + (p.md ? ': ' + String(p.md).slice(0, 60) : '');
      const mp = num(p.mp), mk = nsKind(it);
      if (mk && R.items[mk]) {  // диван по числу мест: минимум из прейскуранта, менеджер может поднять, не ниже (как pricing.py)
        const mn = R.items[mk].price; base = mp !== null ? Math.max(mp, mn) : mn; label += ', ' + seatsText(p);
        part(base > mn ? 'чистка, цена менеджера' : `чистка, ${seatsText(p)} (минимум)`, base);
        if (p.sleep && R.items.sleep_place) { base += R.items.sleep_place.price; part('спальное место', R.items.sleep_place.price); label += ' + спальное место'; }
      } else if (mp === null) { req.push('нестандартный размер/тип — цену уточнит менеджер'); ns = true; } else { base = mp; part('чистка, цена менеджера', mp); }
    } else {
      const pr = R.items[p.kind], q = svc === 'chair' ? (parseInt(p.qty) || 1) : 1;
      base = pr.price * q; part(q > 1 ? `чистка ${money(pr.price)} × ${q}` : 'чистка', base); label = (svc === 'sofa' ? sofaName(pr.name) : pr.name) + (q > 1 ? ` × ${q}` : '');
      if (svc === 'mattress' && p.sides === '2') { base *= (P.mattress_two_sides || 1.4); parts.pop(); part(`чистка с двух сторон ${money(pr.price)} × ${String(P.mattress_two_sides || 1.4).replace('.', ',')}`, base); label = label.replace(/\s*\(1 сторона\)/, '') + ', две стороны'; }
      if (svc === 'sofa' && p.sleep && R.items.sleep_place) { base += R.items.sleep_place.price; part('спальное место', R.items.sleep_place.price); label += ' + спальное место'; }
    }
    let total = base * (1 + P.soil[it.soil] / 100);
    if (P.soil[it.soil] && base) part(`загрязнение ${SOIL_RU[it.soil]} +${P.soil[it.soil]}%`, base * P.soil[it.soil] / 100);
    const ok = x => x && !x.soon && (x.on_request || x.percent || 'price' in x);
    const ex = Object.entries(it.ex).filter(([k, v]) => v && ok(R.extras[k]) && (R.extras[k].for || [svc]).includes(svc));
    const pctBase = total, txt = [];
    for (const [k] of ex) {  // проценты — от цены своего объекта, сумма видна отдельно
      const x = R.extras[k];
      if (x.percent && !x.on_request && !x.per_order && !base) { req.push(x.name); txt.push(x.name + ' (по запросу)'); continue; }
      if (x.percent && !x.on_request && !x.per_order) { const a = pctBase * x.percent / 100; total += a; txt.push(`${x.name} +${x.percent}% — ${money(a)}`); part(`${x.name.toLowerCase()} +${x.percent}%`, a); }
    }
    const coef = sizeCoef(it), qty = svc === 'chair' && p.kind !== 'other' ? (parseInt(p.qty) || 1) : 1;
    for (const [k, v] of ex) {
      const x = R.extras[k];
      if (x.per_order || x.percent) continue;
      if (x.on_request) { req.push(x.name); txt.push(x.name + ' (по запросу)'); }
      else if (x.sized) {  // за объект: цена × коэффициент размера × количество
        const xp = coef === null && p.xp ? num(p.xp[k]) : null;
        if (xp !== null) { total += xp; txt.push(`${x.name} — ${money(xp)}`); part(x.name.toLowerCase(), xp); continue; }  // цену указал менеджер
        if (coef === null) { req.push(x.name); txt.push(x.name + ' (по запросу)'); continue; }
        const a = x.price * coef * qty; total += a; txt.push(`${x.name}${qty > 1 ? ' × ' + qty : ''} — ${money(a)}`); part(x.name.toLowerCase() + (qty > 1 ? ' × ' + qty : ''), a);
      }
      else { total += x.price * v; txt.push(`${x.name} × ${v} — ${money(x.price * v)}`); part(`${x.name.toLowerCase()} ${money(x.price)} × ${v}`, x.price * v); }
    }
    return {label, soil: SOIL_RU[it.soil], extras: txt, parts, req, ns, total: parts.reduce((s, z) => s + z[1], 0)};
  }

  const fmtA = x => x.toFixed(2).replace(/0+$/, '').replace(/\.$/, '').replace('.', ',');
  // размер: «2,5» и «2.5» → 2,5, пробелы по краям не мешают; пусто, «2 5», «2,5м» → NaN (не число)
  const dim = v => { const t = String(v ?? '').trim().replace(',', '.'); return /^\d+(\.\d+)?$|^\.\d+$/.test(t) ? Number(t) : NaN; };
  const areaOk = p => { const a = dim(p.length) * dim(p.width); return a > 0 && a <= 500; };
  // цена, введённая менеджером: 0 … 1 000 000, иначе null
  function num(v) { if (v === undefined || v === null || v === '') return null; const n = parseFloat(String(v).replace(',', '.').replace(/\s/g, '')); return n >= 0 && n <= 1e6 ? n : null; }
  const sofaName = n => /^диван/i.test(n) ? n : 'Диван ' + (n[0] === 'П' ? n : n[0].toLowerCase() + n.slice(1));
  const NO_CARPET = 'шерстяные ковры · шёлк, вискоза, бамбук, тенсель · ковры ручной работы · длинный ворс (шегги) · шкуры и мех';
  function sizeCoef(it) {
    const C = P.size_coef || {}, p = it.p;
    if (it.service === 'carpet') {
      const area = dim(p.length) * dim(p.width) || 0;
      for (const [lim, c] of (C.carpet_area || [[null, 1]])) if (lim === null || area <= lim) return c;
      return 1;
    }
    const k = p.kind === 'other' ? nsKind(it) : p.kind;
    if (!k || k === 'other' || k === 'euro') return null;
    return C[k] !== undefined ? C[k] : 1;
  }

  // нестандартный диван: позиция прейскуранта по числу мест и углу (prices.json nonstd_sofa), как nonstd_kind в pricing.py
  function nsKind(it) {
    const n = parseInt(it.p.seats), T = (P.nonstd_sofa || {})[it.p.corner ? 'corner' : 'plain'] || [];
    if (it.service !== 'sofa' || !(n >= 1 && n <= 50)) return null;
    for (const [lim, k] of T) if (lim === null || n <= lim) return k;
    return null;
  }
  function seatsText(p) {
    const n = parseInt(p.seats), first = p.corner ? 3 : 2;
    return (p.corner ? 'угловой, ' : '') + (n <= first ? `до ${first} мест` : n >= 6 ? '6 мест и больше' : `${n} ${n < 5 ? 'места' : 'мест'}`);
  }
  function orderCalc() {
    const rows = items.map(itemCalc);
    let sub = rows.reduce((s, r) => s + r.total, 0);
    const lateP = late && R.extras.late ? lateFee(sub) : 0;
    sub += lateP;
    const min = R.min_order || 0, topup = (sub > 0 || rows.some(r => r.ns)) && sub < min ? min - sub : 0;
    return {rows, topup, min, lateP, total: sub + topup};
  }
  // работа после 21:00: доля от суммы изделий (до скидки), не меньше минимума — как late_fee в pricing.py
  function lateFee(items) {
    const L = R.extras.late;
    return L.percent ? Math.max(L.min || 0, pyRound(items * L.percent / 100)) : (L.price || 0);
  }

  // ---------- экран выбора услуги ----------
  function renderServices() {
    const minPrice = g => Math.min(...Object.values(R.items).filter(v => v.group === g).map(v => v.price));
    $('services').innerHTML = Object.keys(SVC).map(s =>
      `<button class="svc" type="button" data-s="${s}"><img src="img/${s}.jpg" alt=""><span>${SVC[s]}</span>` +
      `<small>от ${money(minPrice(s))}${s === 'carpet' ? ' за м²' : ''}</small></button>`).join('') +
      `<button class="svc soon" type="button" data-s="auto"><img src="img/auto.jpg" alt=""><span>Салон авто</span><small>Скоро</small></button>`;
  }

  function openEditor(svc) {
    if (svc === 'auto') { toast('Химчистка салона авто скоро появится.'); return; }
    const first = Object.entries(R.items).find(([, v]) => v.group === svc)[0];
    cur = {service: svc, p: {kind: first}, soil: 'light', ex: {}};
    if (svc === 'carpet') Object.assign(cur.p, {length: '', width: ''});
    if (svc === 'chair') cur.p.qty = '1';
    if (svc === 'mattress') cur.p.sides = '1';
    editIdx = null; $('add').textContent = 'Добавить в расчёт';
    $('ed-title').textContent = SVC[svc];
    show('editor'); renderEditor(); window.scrollTo(0, 0);
  }
  function editItem(i) {  // предмет в расчёте открывается тем же экраном и меняется целиком
    cur = JSON.parse(JSON.stringify(items[i])); editIdx = i;
    $('add').textContent = 'Сохранить предмет'; $('ed-title').textContent = SVC[cur.service];
    show('editor'); renderEditor(); window.scrollTo(0, 0);
  }

  function opt(label, price, on, attrs) {
    return `<button class="opt${on ? ' on' : ''}" type="button" ${attrs}><span>${esc(label)}</span><b${String(price).length > 12 ? ' class="long"' : ''}>${price}</b></button>`;
  }

  function renderEditor() {
    const svc = cur.service;
    let k = Object.entries(R.items).filter(([, v]) => v.group === svc)
      .map(([key, v]) => opt(svc === 'sofa' ? sofaName(v.name) : v.name, money(v.price) + (v.unit ? ' / ' + v.unit : ''), cur.p.kind === key && !(key === 'carpet' && cur.p.unk), `data-k="${key}"`)).join('');
    if (svc === 'sofa') k += opt('Другой, нестандартный', 'цена по числу мест', cur.p.kind === 'other', 'data-k="other"');
    if (svc === 'carpet' && R.items.carpet) k += opt('Не знаю — как синтетический', money(R.items.carpet.price) + ' / м²', cur.p.kind === 'carpet' && !!cur.p.unk, 'data-k="unk"');
    $('kinds').innerHTML = k;
    let pr = '';
    if (svc === 'sofa' && R.items.sleep_place)
      pr = `<button class="opt${cur.p.sleep ? ' on' : ''}" type="button" data-sleep><span>Выдвижное спальное место <small style="color:var(--muted)">+${mnb(R.items.sleep_place.price)}</small></span><span class="chk">${cur.p.sleep ? '✓' : ''}</span></button>`;
    if (svc === 'sofa' && cur.p.kind === 'other') {  // нестандартный диван: угол и число мест дают минимум; менеджер может поднять цену
      const first = cur.p.corner ? 3 : 2, n = parseInt(cur.p.seats), mk = nsKind(cur);
      const ch = (cur.p.corner ? [3, 4, 5, 6] : [2, 3, 4, 5, 6]).map(v => `<button type="button" data-seats="${v}" class="${n === v ? 'on' : ''}">${v === first ? 'до ' + v : v === 6 ? '6+' : v}</button>`).join('');
      pr = `<p class="note" style="margin:4px 0">Есть угол? Угол считается местом.</p><div class="chips" style="margin-bottom:8px"><button type="button" data-corner="0" class="${cur.p.corner ? '' : 'on'}">Без угла</button><button type="button" data-corner="1" class="${cur.p.corner ? 'on' : ''}">С углом</button></div>` +
           `<p class="note" style="margin:4px 0">Сколько мест?${mk ? ' Цена от ' + mnb(R.items[mk].price) : ''}</p><div class="chips${n ? '' : ' need'}" id="seats" style="margin-bottom:8px">${ch}</div>` + pr +
           (FIX ? `<label class="fld">Описание или размеры<input id="md" maxlength="60" value="${esc(cur.p.md || '')}" placeholder="модульный, 3 секции, 280×160"></label>` +
                  `<label class="fld">Цена чистки, если диван сложнее${mk ? ' (не ниже ' + money(R.items[mk].price) + ')' : ''}<input id="mp" inputmode="decimal" maxlength="8" value="${esc(cur.p.mp ?? '')}" placeholder="${mk ? 'по умолчанию ' + money(R.items[mk].price) : R.currency}"></label>` : '');
    }
    if (svc === 'mattress')
      pr = `<div class="chips" style="margin-bottom:8px"><button type="button" data-sides="1" class="${cur.p.sides === '1' ? 'on' : ''}">Одна сторона</button>` +
           `<button type="button" data-sides="2" class="${cur.p.sides === '2' ? 'on' : ''}">Две стороны ×${P.mattress_two_sides || 1.4}</button></div>`;
    if (svc === 'chair')
      pr = `<div class="opt"><span>Количество<br><small style="color:var(--muted)">можно ввести числом, до 500</small></span><span class="step"><button type="button" data-q="-1">−</button>` +
           `<input id="qty" class="qty" inputmode="numeric" pattern="[0-9]*" maxlength="3" value="${esc(cur.p.qty)}" aria-label="Количество"><button type="button" data-q="1">+</button></span></div>`;
    if (svc === 'carpet')
      pr = `<div class="nocarpet"><b>Не принимаем</b><span>${NO_CARPET}</span><details><summary>Почему</summary><p>Эти покрытия боятся воды и щелочи: могут сесть, полинять, потерять блеск, а длинный ворс на дому не промывается до основания. Чтобы не испортить вашу вещь, мы за них не берёмся. Синтетические ковры, ковролин и безворсовые покрытия чистим на дому экстрактором: освежаем ворс и убираем загрязнения с поверхности.</p></details>` +
           `<button class="opt${cur.p.ok ? ' on' : ''}" type="button" data-cok><span>Мой ковёр не из этого списка${cur.p.unk ? '<small style="display:block;color:var(--muted);margin-top:2px">насколько мне известно; если на месте окажется иначе, чистить его не будут</small>' : ''}</span><span class="chk">${cur.p.ok ? '✓' : ''}</span></button></div>` +
           `<div class="row2"><label>Длина, м<input id="len" inputmode="decimal" value="${esc(cur.p.length)}" placeholder="2,5"></label>` +
           `<label>Ширина, м<input id="wid" inputmode="decimal" value="${esc(cur.p.width)}" placeholder="3"></label></div>`;
    $('params').innerHTML = pr;
    $('soil').innerHTML = SOIL.map(([k2, t]) => `<button type="button" data-soil="${k2}" class="${cur.soil === k2 ? 'on' : ''}">${t}</button>`).join('');
    renderExtras();
  }
  function renderExtras() {
    const svc = cur.service, noSize = svc === 'carpet' && !areaOk(cur.p);
    $('extras').innerHTML = Object.entries(R.extras).filter(([, x]) => !x.per_order && (x.for || [svc]).includes(svc)).map(([key, x]) => {
      const v = cur.ex[key];
      if (x.soon || !(x.on_request || x.percent || 'price' in x))  // пока не заказывается
        return `<button class="opt soon" type="button" disabled aria-disabled="true"><span>${esc(x.name)} <small style="color:var(--muted)">скоро</small></span><span class="chk"></span></button>`;
      if (x.on_request || x.percent || x.sized) {
        let note = x.on_request ? 'по запросу' : x.percent ? '+' + x.percent + '%' : '';
        if (x.sized) { const c = sizeCoef(cur), q = svc === 'chair' ? (parseInt(cur.p.qty) || 1) : 1; note = noSize ? 'от ' + mnb(x.price * Math.min(...((P.size_coef || {}).carpet_area || [[null, 1]]).map(z => z[1]))) + ' · укажите размер' : c === null ? (FIX ? 'укажите цену' : 'по запросу') : mnb(x.price * c * q) + ' за этот предмет'; }
        if (x.percent && !x.on_request) { const it0 = JSON.parse(JSON.stringify(cur)); it0.ex = {[key]: true}; const z = itemCalc(it0).parts.find(q => q[0].startsWith(x.name.toLowerCase())); note = '+' + x.percent + '% · ' + (noSize ? 'укажите размер' : cur.p.kind === 'other' && !nsKind(cur) && num(cur.p.mp) === null ? (FIX ? 'от вашей цены' : 'от цены менеджера') : z ? mnb(z[1]) : ''); }
        const xin = x.sized && v && FIX && sizeCoef(cur) === null ? `<input class="xp" data-xp="${key}" inputmode="decimal" maxlength="8" value="${esc((cur.p.xp || {})[key] ?? '')}" placeholder="${R.currency}">` : '';
        return `<button class="opt${v ? ' on' : ''}" type="button" data-x="${key}"><span>${esc(x.name)} <small style="color:var(--muted)">${note}</small></span><span class="chk">${v ? '✓' : ''}</span></button>${xin}`;
      }
      return `<div class="opt${v ? ' on' : ''}"><span>${esc(x.name)}<br><small style="color:var(--muted)">${mnb(x.price)} / ${esc(x.unit || '')}</small></span>` +
             `<span class="step"><button type="button" data-xn="${key}" data-d="-1">−</button><output>${v || 0}</output><button type="button" data-xn="${key}" data-d="1">+</button></span></div>`;
    }).join('');
    updAdd();
  }
  // сумма предмета на кнопке — та же, что потом в расчёте; без размера или без цены суммы нет
  function updAdd() {
    const t = editIdx === null ? 'Добавить в расчёт' : 'Сохранить предмет';
    let sum = '';
    if (!(cur.service === 'carpet' && !areaOk(cur.p))) { const r = itemCalc(cur); if (!r.req.length) sum = ' · ' + money(r.total); }
    $('add').textContent = t + sum;
  }

  function carpetOk() {
    if (cur.service !== 'carpet') return true;
    const a = dim(cur.p.length), b = dim(cur.p.width);
    if (!(a > 0 && b > 0 && a * b <= 500)) return false;
    cur.p.length = String(a); cur.p.width = String(b); return true;
  }

  // ---------- расчёт ----------
  // строки расчёта предмета; услуги без цены — отдельной строкой
  function partsHtml(r) {
    const rq = r.req.filter(x => !/^нестандартный/.test(x));
    return '<div class="pts">' + r.parts.map(([t, a]) => `<small class="pt"><span>${nbs(t)}</span><span>${money(a)}</span></small>`).join('') +
      (rq.length ? `<small class="pt"><span>${esc(rq.join(', '))}</span><span>по запросу</span></small>` : '') + '</div>';
  }
  function renderCart() {
    if (!items.length) { $('cartbox').classList.add('hidden'); return; }
    const res = orderCalc();
    $('cart').innerHTML = res.rows.map((r, i) =>
      `<div class="it"><div class="row1"><button class="ed" type="button" data-edit="${i}">${nbs(r.label)}<em>${r.ns && !FIX ? '<span style="color:#e7b98a">цену назовёт менеджер</span> · ' : r.req.length && FIX ? 'нужна цена · ' : ''}Изменить</em></button>` +
      `<span class="sum">${r.ns ? '' : money(r.total)}</span>` +
      `<button class="x" type="button" data-del="${i}" aria-label="Убрать">×</button></div>${partsHtml(r)}</div>`).join('');
    const L = R.extras.late;
    $('late').innerHTML = L ? `<button class="opt${late ? ' on' : ''}" type="button" id="latebtn" style="margin-top:8px"><span>${esc(L.name)} ${L.percent ? `+${L.percent}% <small style="color:var(--muted)">· ${mnb(lateFee(res.rows.reduce((s, r) => s + r.total, 0)))} (не меньше ${mnb(L.min || 0)})</small>` : '+' + money(L.price)}</span><span class="chk">${late ? '✓' : ''}</span></button>` : '';
    const ds = FIX ? (parseInt(($('disc').value || '0').replace(/\D/g, '')) || 0) : 0;
    const np = res.rows.some(r => r.req.length);
    $('total').textContent = (np ? 'от ' : '') + money(res.total) + (ds ? ` · со скидкой ${money(Math.max(0, res.total - ds))}` : '');
    $('minw').classList.toggle('hidden', !res.topup);
    $('minw').textContent = res.topup ? `Минимальная стоимость выезда — ${money(res.min)}.` : '';
    const req = [...new Set(res.rows.flatMap(r => r.req))];  // одна услуга у нескольких предметов — один раз
    const reqN = [...new Set(res.rows.flatMap(r => r.ns ? [r.label].concat(r.req.slice(1)) : r.req))];
    $('req').textContent = reqN.length ? `Сумма предварительная. Без цены пока: ${reqN.join(', ')}. ${FIX ? 'Укажите цену.' : 'Её назовёт менеджер.'}` : '';
    $('cartbox').classList.remove('hidden');
  }

  let ADDING = false;  // в исправлении плитки услуг показываются только после «Добавить ещё предмет»
  function show(id) {
    for (const s of ['pick', 'editor', 'form', 'my', 'mgr', 'mgro']) $(s).classList.toggle('hidden', s !== id || (id === 'pick' && FIX && !ADDING));
    $('fixbar').classList.toggle('hidden', !FIX || !['pick', 'editor'].includes(id));
    if (['form', 'my', 'mgr', 'mgro'].includes(id)) { $('cartbox').classList.add('hidden'); return; }
    if (id === 'editor') $('cartbox').classList.add('hidden'); else renderCart();
  }

  function toast(t) { if (tg && tg.showAlert) tg.showAlert(t); else { $('err').textContent = t; $('err').classList.remove('hidden'); } }

  function canSend() {
    if (!tg || typeof tg.sendData !== 'function' || !tg.platform || tg.platform === 'unknown') { toast('Откройте панель из бота Jasmin Clean кнопкой внизу чата.'); return false; }
    return true;
  }
  function post(obj) {  // окно закроется, ответ придёт боту
    const data = JSON.stringify(obj);
    // предел Telegram — 4096 байт; кириллица — 2 байта на знак
    if (new TextEncoder().encode(data).length > 4000) { toast('Слишком много данных для одного раза. Уберите часть предметов.'); return; }
    if (canSend()) tg.sendData(data);
  }
  function ask(text, fn) {  // переспрос: Telegram 6.2+ — своё окно, иначе окно браузера
    try { if (tg && tg.showConfirm && tg.isVersionAtLeast && tg.isVersionAtLeast('6.2')) { tg.showConfirm(text, ok => ok && fn()); return; } } catch (e) { /* старый Telegram */ }
    if (window.confirm(text)) fn();
  }

  // ---------- общие части панели ----------
  const ST = {new: 'Принят', confirmed: 'Подтверждён', pending: 'Ждём согласия', refused: 'Не согласен', no_chat: 'Согласовать по телефону',
              in_work: 'Выполняется', done: 'Выполнен', cancelled: 'Отменён'};
  const STM = Object.assign({}, ST, {new: 'Нужно подтвердить', refused: 'Клиент не согласен'});
  const mny = (v, c) => pyRound(+v || 0).toLocaleString('ru-RU').replace(/\u00a0/g, ' ') + ' ' + (c || '');
  const badge = (st, map) => `<span class="badge c-${esc(st)}">${esc((map || ST)[st] || st)}</span>`;
  function stages(st) {
    if (st === 'cancelled') return `<div class="banner c-cancelled">Заказ отменён</div>`;
    const idx = {new: 0, confirmed: 1, pending: 1, refused: 1, no_chat: 1, in_work: 2, done: 3}[st] ?? 0;
    const names = [['new', 'Принят'], ['confirmed', 'Подтверждён'], ['in_work', 'Выполняется'], ['done', 'Выполнен']];
    return '<div class="stages">' + names.map(([k, n], i) => `<div class="c-${k} ${i < idx ? 'done' : i === idx ? 'now done' : ''}" style="${i > idx ? 'color:#6d727c' : ''}"><i></i>${n}</div>`).join('') + '</div>';
  }
  function rowsHtml(o) {
    return o.it.map(r => `<div class="li"><div style="flex:1;min-width:0">${nbs(r[0])}${r[2] ? `<small>${esc(r[2])}</small>` : ''}${(r[3] || []).map(z => `<small class="pt"><span>${nbs(z[0])}</span><span>${z[1] === null ? 'по запросу' : mny(z[1], o.cur)}</span></small>`).join('')}</div><div class="r">${r[1] === null ? `<span style="color:#e7b98a">${MODE === 'g' ? 'нужна цена' : 'цену назовёт менеджер'}</span>` : r[1] < 0 ? '−' + mny(-r[1], o.cur) : mny(r[1], o.cur)}</div></div>`).join('') +
      (o.b !== undefined && o.b !== o.t ? `<div class="li"><div style="color:var(--muted)">Было</div><div class="r was">${mny(o.b, o.cur)}</div></div>` : '') +
      `<div class="li"><div><b>${o.b !== undefined && o.b !== o.t ? 'Стало' : 'Итого'}</b></div><div class="r big">${o.np && o.np.length ? '<small style="display:inline;font-size:13px">от </small>' : ''}${mny(o.t, o.cur)}</div></div>` +
      (MODE === 'g' && o.np && o.np.length ? '<div class="li"><div style="color:var(--muted);font-size:13px">предварительно, без цены пока: ' + esc(o.np.join(', ')) + '</div></div>' : '');
  }
  function tabs(list, on, fn) {
    $('tabs').classList.remove('hidden');
    $('tabs').innerHTML = list.map(([k, t]) => `<button type="button" data-tab="${k}" class="${k === on ? 'on' : ''}">${esc(t)}</button>`).join('');
    tabFn = fn;
  }
  let tabFn = null;

  // ---------- заказчик: «Мой заказ» ----------
  function renderMy(tab) {
    $('mode').textContent = tab === 'hist' ? 'История заказов' : tab === 'city' ? 'Город' : 'Ваш заказ';
    tabs([['order', 'Заказ'], ['hist', 'История'], ['city', 'Город']], tab, renderMy);
    const o = D.o; let h = '';
    if (tab === 'order') {
      if (!o) { $('sub').textContent = ''; h = '<div class="box">Действующего заказа нет.</div><button class="btn" type="button" id="gocalc">Новый заказ</button>'; }
      else {
        $('sub').textContent = `${o.n} · ${o.w}`;
        h = stages(o.st === 'cancelled' ? 'cancelled' : (o.sg || o.st));
        if (o.st === 'pending') h += `<div class="banner c-pending">Ждём вашего ответа о сумме</div>`;
        else if (o.st === 'refused') h += `<div class="banner c-refused">Вы не согласились. Менеджер свяжется с вами</div>`;
        else if (o.st !== 'cancelled') h += `<div class="banner c-${esc(o.st)}">${esc(ST[o.st] || '')}</div>`;
        h += `<div class="box sel">${rowsHtml(o)}</div>`;
        if (o.np && o.np.length) h += '<p class="note">Сумма предварительная: цену нестандартного предмета или услуги назовёт менеджер.</p>';
        if (o.st === 'pending') h += `<button class="btn" type="button" data-ag="1">Согласен с суммой</button><button class="btn ghost" type="button" data-ag="0">Не согласен</button>`;
        if (['new', 'confirmed'].includes(o.sg || o.st) && !['done', 'cancelled'].includes(o.st)) h += '<div class="grid2"><button class="btn ghost sm" type="button" data-rq="move">Перенести</button><button class="btn ghost sm" type="button" data-rq="cancel">Отменить</button></div><p class="note">Просьба уйдёт менеджеру, решение за ним.</p>';
        h += '<p class="note" style="border:1px dashed var(--line);border-radius:12px;padding:8px">Оплата — после работы, наличными мастеру. Платите только согласованную сумму.</p>';
        if (D.more) h += '<div class="box"><div style="color:var(--muted);font-size:13px">Другие действующие заказы</div>' + D.more.map(r => `<div class="li"><div>${esc(r[0])}<small>${esc(r[1])}</small></div><div class="r">${badge(r[2])}</div></div>`).join('') + '</div>';
      }
    } else if (tab === 'hist') {
      $('sub').textContent = '';
      h = '<div class="box">' + ((D.h || []).map(r => `<div class="li"><div>${esc(r[0])}<small>${esc(r[1])}</small></div><div class="r">${badge(r[2])}<br>${mny(r[3], r[4])}</div></div>`).join('') || 'Пока пусто.') + '</div>';
    } else {
      $('sub').textContent = 'Цены и приём заказов зависят от города.';
      h = '<div class="chips">' + Object.entries(CITY).map(([k, n]) => `<button type="button" data-city="${k}" class="${k === region ? 'on' : ''}">${n}</button>`).join('') + '</div>';
    }
    $('my').innerHTML = h; show('my');
  }

  // ---------- менеджер и собственник ----------
  function renderMgr(tab) {
    FIX = null;
    $('mode').textContent = 'Заказы клиентов и архив'; $('sub').textContent = D.TS ? `список на ${D.TS}` : '';
    tabs([['act', `Действующие · ${D.N ?? (D.L || []).length}`], ['arc', 'Архив']], tab, renderMgr);
    const L = tab === 'arc' ? (D.A || []) : (D.L || []), N = tab === 'arc' ? (D.NA ?? L.length) : (D.N ?? L.length);
    $('mgr').innerHTML = '<div class="box">' + (L.map(r => `<button class="row" type="button" data-open="${esc(r[0])}"><span><b>${esc(r[0])}</b><small>${esc(r[1])}</small></span>` +
      `<span style="text-align:right">${badge(r[2], STM)}<small>${mny(r[3], r[4])}</small></span></button>`).join('') || 'Пусто.') + '</div>' +
      (L.length < N ? `<p class="note">Показано ${L.length} из ${N}.${tab === 'arc' ? ' Любой заказ бот покажет по номеру: /order в группе.' : ' Сначала — где нужно действие.'}</p>` : '') +
      '<p class="note">Новые заказы появятся после обновления.</p><button class="btn ghost sm" type="button" id="relist">Обновить список</button>';
    show('mgr');
  }
  function renderMgrOrder() {
    const o = D.O; FIX = null;
    tabs([['act', `Действующие · ${D.N ?? (D.L || []).length}`], ['arc', 'Архив']], null, renderMgr);
    $('mode').textContent = o.n; $('sub').textContent = `${o.w} · ${CITY[o.r] || ''}`;
    let h = stages(o.st === 'cancelled' ? 'cancelled' : (o.sg || o.st)) + (o.st === 'cancelled' ? '' : `<div class="banner c-${esc(o.st)}">${esc(STM[o.st] || '')}</div>`) + `<div class="box sel">${rowsHtml(o)}</div>`;
    const wait = ['pending', 'refused', 'no_chat'].includes(o.st);
    if (['done', 'cancelled'].includes(o.st)) {  // закрытый заказ: только просмотр и примечание
      h += `<div class="box" style="font-size:14px;color:var(--muted)">Заказ закрыт. Фото: ДО ${o.ph[0]} · ПОСЛЕ ${o.ph[1]}.${o.lg ? '<br>Последнее действие: ' + esc(o.lg) : ''}</div>`;
      if (o.rv) h += reviewHtml(o);
      h += '<button class="btn ghost sm" type="button" id="noteopen">Добавить примечание</button><button class="btn ghost sm" type="button" data-do="hist">История изменений</button>';
      h += '<p class="note">Полная карточка: отправьте в группе /order ' + esc(o.n) + '</p>';
      h += '<button class="btn ghost sm" type="button" id="tolist">← Все заказы</button>';
      $('mgro').innerHTML = h; return show('mgro');
    }
    const after = o.ph[1] > 0 && !o.ro;  // после фото ПОСЛЕ — приёмка, исправлять нельзя (кроме «Вернуть в работу»)
    if (o.np && o.np.length) h = h.replace('<div class="box sel">', `<div class="banner c-refused">Нужна цена: ${esc(o.np.join(', '))}</div><div class="box sel">`);
    const wmi = (o.wi || []).map(x => `<br>• ${esc(x)}`).join('') + (o.wt ? `<br>✍ ${esc(o.wt)}` : '') + (o.wc ? '<br>Отметки работника: в сообщении группы.' : '');
    if (o.wm && !wait) h += `<div class="banner c-refused">Работник отметил: не совпадает с заказом (в заказе → на месте):${wmi}<br>${o.wf ? '«Исправить» — состав уже собран по отметкам, проверьте и отправьте.' : 'Исправьте состав или ответьте, что он верный.'}</div><button class="btn ghost sm" type="button" data-do="wmok">Состав верный — сообщить работнику</button>`;
    else if (wmi && wait) h += `<div class="banner c-pending">Отметки работника:${wmi}</div>`;
    if (o.st === 'new' && o.np && o.np.length) h += '<button class="btn" type="button" id="fix">Указать цену</button><button class="btn dis sm" type="button" disabled>Подтвердить — сначала цена</button>';
    else if (o.st === 'new') h += '<button class="btn" type="button" data-do="confirm">Подтвердить</button>';
    else if (wait) h += '<button class="btn" type="button" data-do="phone">Согласовано по телефону</button>';
    else if (o.dn) h += '<button class="btn" type="button" id="accept">Принять работу</button>';
    if (after) h += '<div class="grid2"><button class="btn ghost sm" type="button" data-do="reopen">Вернуть в работу</button><button class="btn ghost sm" type="button" data-do="cancel">Отменить заказ</button></div>';
    else h += `<div class="grid2">${o.st === 'new' && o.np && o.np.length ? '' : '<button class="btn ghost sm" type="button" id="fix">Исправить</button>'}<button class="btn ghost sm" type="button" data-do="cancel">Отменить заказ</button></div>`;
    if (!['new'].includes(o.st) && !wait && !o.dn) h += '<button class="btn dis sm" type="button" disabled>Принять работу — нужны фото ДО и ПОСЛЕ</button>';
    if (!after) h += '<button class="btn ghost sm" type="button" id="whenopen">Изменить время или адрес</button>';
    h += `<div class="box" style="font-size:14px;color:var(--muted)">Фото: ДО ${o.ph[0]} · ПОСЛЕ ${o.ph[1]}. Фото смотрят и добавляют в чате, кнопками карточки.<br>Телефон и адрес — в карточке заказа в группе.${o.lg ? '<br>Последнее действие: ' + esc(o.lg) : ''}</div>`;
    h += '<div class="grid2"><button class="btn ghost sm" type="button" data-do="hist">История изменений</button><button class="btn ghost sm" type="button" id="tolist">← Все заказы</button></div>';
    $('mgro').innerHTML = h; show('mgro');
  }
  const hm = m => m >= 60 ? `${Math.floor(m / 60)} ч ${m % 60} мин` : `${m} мин`;
  const OT = [[0, 'нет'], [30, '+0,5 ч'], [60, '+1 ч'], [90, '+1,5 ч'], [120, '+2 ч и больше']];
  const OTS = {0: 'нет', 30: '+0,5', 60: '+1', 90: '+1,5', 120: '+2 и более'};
  function reviewHtml(o) {  // оценка и примечания: видят только менеджер и собственник
    const r = o.rv;
    return '<div class="box" style="font-size:14px">' + 
      (r.rt ? `<div class="li"><div>Оценка мастера</div><div class="r">${r.rt} из 5</div></div>` : '') +
      (r.ot !== undefined && r.ot !== null ? `<div class="li"><div>Превышение времени</div><div class="r">${esc((OT.find(x => x[0] === r.ot) || [0, r.ot + ' мин'])[1])}</div></div>` : '') +
      (o.pt ? `<div class="li"><div>По времени фото в чате</div><div class="r">${hm(o.pt)}</div></div>` : '') +
      (r.nt ? `<p style="margin:6px 0 0">${esc(r.nt)}</p>` : '') + (r.cr ? `<p style="margin:6px 0 0;color:var(--muted)">Отзыв заказчика: ${esc(r.cr)}</p>` : '') + '</div>';
  }
  function renderAccept(noteOnly) {  // приёмка работы (или примечание к закрытому заказу)
    const o = D.O; ACC = ACC || {rt: 0, ot: null, nt: ''};
    $('mode').textContent = noteOnly ? 'Примечание' : 'Приёмка работы'; $('sub').textContent = `${o.n} · фото ДО ${o.ph[0]} · ПОСЛЕ ${o.ph[1]}`;
    let h = '';
    if (!noteOnly) {
      if (o.pt) h += `<div class="box" style="font-size:13px;color:var(--muted)">По времени отправки фото в чат: от первого ДО до последнего ПОСЛЕ — ${hm(o.pt)}</div>`;
      h += '<p class="note">Проверьте фото ПОСЛЕ и примите работу. Оценку мастеру поставит заказчик, время по фото бот посчитал сам.</p>';
    }
    h += `<h2>${noteOnly ? 'Примечание' : 'Замечания и примечание'}</h2><textarea id="note" maxlength="300" rows="4" placeholder="например: пятно на подлокотнике вывели не полностью, заказчик предупреждён">${esc(ACC.nt)}</textarea>`;
    h += `<p class="note">Без имени и телефона заказчика. Видят только менеджер и собственник.</p><button class="btn" type="button" id="accsend">${noteOnly ? 'Сохранить примечание' : 'Принять работу и закрыть заказ'}</button><button class="btn ghost" type="button" id="accback">Назад</button>`;
    ACC.noteOnly = !!noteOnly; $('mgro').innerHTML = h; show('mgro'); window.scrollTo(0, 0);
  }
  let WH = null;
  function renderWhen() {  // менеджер меняет день, время и адрес (Р1); доплата после 21:00 — через «Исправить»
    const o = D.O; WH = WH && WH.n === o.n ? WH : {n: o.n, day: null, hour: null, ad: null};
    if (WH.ad === null) WH.ad = '';
    const now = new Date(), WD = ['вс', 'пн', 'вт', 'ср', 'чт', 'пт', 'сб'], iso = x => `${x.getFullYear()}-${String(x.getMonth() + 1).padStart(2, '0')}-${String(x.getDate()).padStart(2, '0')}`;
    const days = [...Array(14).keys()].map(i => new Date(now.getFullYear(), now.getMonth(), now.getDate() + i));
    const hrs = [...Array(14).keys()].map(i => i + 9);
    $('mode').textContent = 'Время и адрес'; $('sub').textContent = `${o.n} · сейчас ${o.w}`;
    $('mgro').innerHTML = '<h2>День</h2><div class="chips grid4">' + days.map(x => `<button type="button" data-wday="${iso(x)}" class="${iso(x) === WH.day ? 'on' : ''}">${WD[x.getDay()]}<br>${String(x.getDate()).padStart(2, '0')}.${String(x.getMonth() + 1).padStart(2, '0')}</button>`).join('') + '</div>' +
      '<h2>Время начала</h2><div class="chips grid4">' + hrs.map(hh => `<button type="button" data-whour="${hh}" class="${hh === WH.hour ? 'on' : ''}">${String(hh).padStart(2, '0')}:00${hh >= 21 ? ' 🌙' : ''}</button>`).join('') + '</div>' +
      `<h2>Адрес</h2><input id="waddr" maxlength="300" value="${esc(WH.ad)}" placeholder="новый адрес; пусто — прежний">` +
      '<p class="note">Пустое поле — адрес прежний. Доплату после 21:00 время не меняет: если нужна, добавьте её в «Исправить».</p>' +
      '<button class="btn" type="button" id="whensend">Сохранить и сообщить</button><button class="btn ghost" type="button" id="accback">Назад</button>';
    show('mgro'); window.scrollTo(0, 0);
  }
  function startFix() {
    const o = D.O;
    FIX = o; region = o.r; R = P.regions[region]; items = JSON.parse(JSON.stringify(o.wf || o.fi || [])); late = !!o.fl; ADDING = false;
    $('tabs').classList.add('hidden');
    $('mode').textContent = 'Исправление заказа'; $('sub').textContent = `${o.n} · сейчас ${mny(o.t, o.cur)}`;
    const wmi = (o.wi || []).map(x => `<br>• ${esc(x)}`).join('') + (o.wt ? `<br>✍ ${esc(o.wt)}` : '') + (o.wc ? '<br>Отметки работника: в сообщении группы.' : '');
    $('fixbar').innerHTML = (wmi ? `<b>Отметил работник:</b>${wmi}<br>${o.wf ? 'Состав ниже уже собран по этим отметкам. ' : ''}` : '') +
      'У предмета «Изменить» — вид, размер, загрязнение и цена; × — убрать; «Добавить ещё предмет» — внизу. Номер заказа прежний, заказчик получит новую сумму на согласие.' +
      '<button class="btn ghost sm" type="button" id="fixoff">Отменить исправление</button>';
    document.querySelectorAll('.cust').forEach(x => x.classList.add('hidden')); $('carttitle').textContent = 'Новый состав';
    $('discbox').classList.remove('hidden'); $('disc').value = o.ds || ''; $('reason').value = '';
    $('reason').placeholder = o.ds ? 'причина скидки (укажите снова)' : 'постоянный клиент';
    $('send').textContent = 'Сохранить и отправить заказчику'; $('sendcalc').classList.add('hidden');
    renderServices(); show('pick'); window.scrollTo(0, 0);
    if (!items.length) { ADDING = true; show('pick'); }
    if (!items.length) toast('Старый заказ без сохранённого состава: соберите состав заново.');
  }

  // ---------- оформление заказа ----------
  function renderForm() {
    $('mode').textContent = 'Оформление заказа'; $('sub').textContent = CITY[region];
    const now = new Date(), list = [];
    const L = R.extras.late && !R.extras.late.soon, hrs = [...Array(12).keys()].map(i => i + 9).concat(L ? [21, 22] : []);
    const lastH = hrs[hrs.length - 1], start = now.getHours() + 2 <= lastH ? 0 : 1;
    const WD = ['вс', 'пн', 'вт', 'ср', 'чт', 'пт', 'сб'];
    for (let i = 0; i < 8; i++) { const x = new Date(now.getFullYear(), now.getMonth(), now.getDate() + start + i); list.push(x); }
    const iso = x => `${x.getFullYear()}-${String(x.getMonth() + 1).padStart(2, '0')}-${String(x.getDate()).padStart(2, '0')}`;
    $('days').innerHTML = list.map(x => `<button type="button" data-day="${iso(x)}" class="${iso(x) === day ? 'on' : ''}">${WD[x.getDay()]}<br>${String(x.getDate()).padStart(2, '0')}.${String(x.getMonth() + 1).padStart(2, '0')}</button>`).join('');
    const today = iso(now);
    $('hours').innerHTML = hrs.map(hh => { const past = day === today && hh < now.getHours() + 1;
      return `<button type="button" data-hour="${hh}" class="${hh === hour ? 'on' : ''}" ${past ? 'disabled style="opacity:.35"' : ''}>${String(hh).padStart(2, '0')}:00${hh >= 21 ? ' 🌙' : ''}</button>`; }).join('');
    late = L && hour !== null && hour >= 21;
    const oc = orderCalc(), LX = R.extras.late;
    const cond = LX && LX.percent ? `${LX.percent}% от заказа, не меньше ${money(LX.min || 0)}` : LX ? money(LX.price) : '';
    $('latenote').textContent = L ? `🌙 — после 21:00, доплата ${cond}.` : '';
    $('flate').innerHTML = late ? `<span>Работа после 21:00${LX.percent ? ' +' + LX.percent + '%' : ''}${LX.percent && oc.lateP === LX.min ? ' (не меньше ' + mnb(LX.min) + ')' : ''}</span><span class="nb">${money(oc.lateP)}</span>` : '';
    $('flate').classList.toggle('hidden', !late);
    $('ftotal').textContent = money(oc.total);
    show('form');
  }
  function sendOrder() {
    const ad = $('addr').value.trim();
    if (ad.length < 5) return toast('Напишите адрес подробнее: улица, дом, квартира.');
    if (!day) return toast('Выберите день.');
    if (hour === null) return toast('Выберите время начала.');
    post({a: 'order', v: P._version, r: region, i: items, l: late, t: orderCalc().total, ad, dy: day, hr: hour});
  }
  function sendFix() {
    const ds = parseInt(($('disc').value || '0').replace(/\D/g, '')) || 0, rs = $('reason').value.trim();
    if (!items.length) return toast('В заказе нет предметов.');
    if (ds && !rs) return toast('Укажите причину скидки.');
    const tot = Math.max(0, orderCalc().total - ds), req = orderCalc().rows.some(r => r.req.length);
    if (req) return toast('Укажите цену у всех предметов и услуг с пометкой «нужна цена».');
    ask(tot === FIX.t ? `Отправить заказчику новый состав? Сумма прежняя: ${money(tot)}.` : `Отправить заказчику новую сумму ${money(tot)} (было ${mny(FIX.t, FIX.cur)})?`, () => post({a: 'g', n: FIX.n, v: FIX.v, do: 'fix', i: items, l: late, ds, rs}));
  }

  function send() {
    if (!items.length) return;
    const data = JSON.stringify({v: P._version, r: region, i: items, l: late, t: orderCalc().total});
    if (data.length > 4000) { toast('Слишком много предметов для одного расчёта. Отправьте часть, остальное добавьте вторым расчётом.'); return; }
    // При открытии кнопкой клавиатуры initData пустая — это нормально; вне Telegram platform = 'unknown'
    if (!tg || typeof tg.sendData !== 'function' || !tg.platform || tg.platform === 'unknown') { toast('Откройте этот экран из бота Jasmin Clean кнопкой «Рассчитать стоимость».'); return; }
    tg.sendData(data);  // окно закроется, расчёт придёт боту
  }

  // ---------- события ----------
  document.addEventListener('click', e => {
    const b = e.target.closest('button');
    if (!b) return;
    const d = b.dataset;
    if (d.s) return openEditor(d.s);
    if (d.k) { if (d.k === 'unk') { cur.p.kind = 'carpet'; cur.p.unk = true; } else { cur.p.kind = d.k; delete cur.p.unk; }
      if (d.k !== 'other') { delete cur.p.md; delete cur.p.mp; delete cur.p.xp; delete cur.p.seats; delete cur.p.corner; } return renderEditor(); }
    if (d.corner !== undefined) { cur.p.corner = d.corner === '1'; const n = parseInt(cur.p.seats); if (n && n < (cur.p.corner ? 3 : 2)) cur.p.seats = String(cur.p.corner ? 3 : 2); return renderEditor(); }
    if (d.seats) { cur.p.seats = d.seats; return renderEditor(); }
    if ('cok' in d) { cur.p.ok = !cur.p.ok; return renderEditor(); }
    if (d.edit !== undefined) return editItem(parseInt(d.edit));
    if ('sleep' in d) { cur.p.sleep = !cur.p.sleep; return renderEditor(); }
    if (d.sides) { cur.p.sides = d.sides; return renderEditor(); }
    if (d.q) { cur.p.qty = String(Math.min(500, Math.max(1, parseInt(cur.p.qty) + parseInt(d.q)))); return renderEditor(); }
    if (d.soil) { cur.soil = d.soil; return renderEditor(); }
    if (d.x) { if (b.disabled) return; cur.ex[d.x] = !cur.ex[d.x]; if (!cur.ex[d.x]) delete cur.ex[d.x]; return renderEditor(); }
    if (d.xn) { const n = Math.min(100, Math.max(0, (cur.ex[d.xn] || 0) + parseInt(d.d))); if (n) cur.ex[d.xn] = n; else delete cur.ex[d.xn]; return renderEditor(); }
    if (d.del) { items.splice(parseInt(d.del), 1); return renderCart(); }
    if (b.id === 'latebtn') { late = !late; return renderCart(); }
    if (b.id === 'add') {
      if (!carpetOk()) return toast('Укажите длину и ширину ковра в метрах, площадь до 500 м².');
      if (cur.service === 'carpet' && !cur.p.ok && !FIX) { const c = document.querySelector('[data-cok]'); if (c) { c.classList.add('need'); c.scrollIntoView({block: 'center'}); } return toast('Отметьте галочку «Мой ковёр не из этого списка» — она выделена на экране.'); }
      if (cur.service === 'sofa' && cur.p.kind === 'other' && !nsKind(cur)) { const c = $('seats'); if (c) { c.classList.add('need'); c.scrollIntoView({block: 'center'}); } return toast('Укажите, сколько мест у дивана: строка выделена на экране.'); }
      if (FIX && cur.service === 'sofa' && cur.p.kind === 'other' && num(cur.p.mp) !== null && num(cur.p.mp) < R.items[nsKind(cur)].price) { const c = $('mp'); if (c) { c.classList.add('need'); c.scrollIntoView({block: 'center'}); c.focus(); } return toast(`Цена не может быть ниже минимума ${money(R.items[nsKind(cur)].price)}. Оставьте поле пустым или укажите больше.`); }
      if (FIX && itemCalc(cur).req.length) { const c = document.querySelector('.xp') || $('mp'); if (c) { c.classList.add('need'); c.scrollIntoView({block: 'center'}); c.focus(); } return toast('Укажите цену: поле выделено на экране. Без цены предмет не добавляется.'); }
      if (cur.service === 'chair') cur.p.qty = String(Math.min(500, Math.max(1, parseInt(cur.p.qty) || 1)));
      if (editIdx !== null) items[editIdx] = cur; else items.push(cur);
      cur = null; editIdx = null; ADDING = false; $('add').textContent = 'Добавить в расчёт'; show('pick'); return window.scrollTo(0, document.body.scrollHeight);
    }
    if (b.id === 'cancel') { cur = null; editIdx = null; ADDING = false; return show('pick'); }
    if (b.id === 'more') { if (FIX && !ADDING) { ADDING = true; show('pick'); } return $('pick').scrollIntoView({block: 'start'}); }
    if (b.id === 'send') { if (!items.length) return; if (FIX) return sendFix(); renderForm(); return window.scrollTo(0, 0); }
    if (b.id === 'sendcalc') return send();
    if (b.id === 'fsend') return sendOrder();
    if (b.id === 'fback') { $('mode').textContent = 'Расчёт стоимости'; return show('pick'); }
    if (d.day) { day = d.day; return renderForm(); }
    if (d.hour) { hour = parseInt(d.hour); return renderForm(); }
    if (d.tab && tabFn) return tabFn(d.tab);
    if (d.ag !== undefined) { const y = d.ag === '1';
      return ask(y ? `Согласиться с суммой ${mny(D.o.t, D.o.cur)}?` : 'Не согласны с новой суммой? Менеджер свяжется с вами.', () => post({a: 'ag', c: D.o.c, y: y ? 1 : 0, v: D.o.v})); }
    if (d.city) return post({a: 'city', r: d.city});
    if (b.id === 'gocalc') { $('tabs').classList.add('hidden'); $('mode').textContent = 'Расчёт стоимости'; $('sub').textContent = ''; return show('pick'); }
    if (d.open) { if (D.O && D.O.n === d.open) return renderMgrOrder();
      return ask(`Открыть заказ ${d.open}? Окно закроется, бот пришлёт кнопку этого заказа.`, () => post({a: 'g', n: d.open, do: 'open'})); }
    if (b.id === 'tolist') return renderMgr('act');
    if (b.id === 'accept') { ACC = null; return renderAccept(false); }
    if (b.id === 'noteopen') { ACC = null; return renderAccept(true); }
    if (d.rt) { ACC.rt = parseInt(d.rt); return renderAccept(false); }
    if (d.ot !== undefined) { ACC.ot = parseInt(d.ot); return renderAccept(false); }
    if (b.id === 'accback') { ACC = null; return renderMgrOrder(); }
    if (b.id === 'accsend') { const o = D.O, nt = ($('note').value || '').trim();
      if (ACC.noteOnly) { if (!nt) return toast('Напишите примечание.'); return post({a: 'g', n: o.n, v: o.v, do: 'note', nt}); }
      return ask(`Принять работу и закрыть заказ ${o.n}? Это нельзя отменить.`, () => post({a: 'g', n: o.n, v: o.v, do: 'done', nt})); }
    if (b.id === 'relist') return post({a: 'g', do: 'list'});
    if (b.id === 'whenopen') return renderWhen();
    if (b.id === 'whensend') { const o = D.O, ad = ($('waddr').value || '').trim();
      if (ad && ad.length < 5) return toast('Напишите адрес подробнее: улица, дом, квартира. Пустое поле — адрес прежний.');
      if (!WH.day || WH.hour === null) return toast('Выберите день и время.');
      return ask(`Изменить заказ ${o.n}: ${WH.day.split('-').reverse().slice(0, 2).join('.')} в ${String(WH.hour).padStart(2, '0')}:00? Заказчик и работники получат сообщение.`, () => post({a: 'g', n: o.n, v: o.v, do: 'when', dy: WH.day, hr: WH.hour, ad})); }
    if (d.wday) { WH.day = d.wday; return renderWhen(); }
    if (d.whour) { WH.hour = parseInt(d.whour); return renderWhen(); }
    if (b.id === 'fix') return startFix();
    if (b.id === 'fixoff') { document.querySelectorAll('.cust').forEach(x => x.classList.remove('hidden')); $('carttitle').textContent = 'Ваш расчёт'; $('discbox').classList.add('hidden'); $('send').textContent = 'Оформить заказ'; region = D.O.r; FIX = null; return renderMgrOrder(); }
    if (d.rq) { const o = D.o; return ask(d.rq === 'move' ? `Попросить менеджера перенести заказ ${o.n}? Он свяжется с вами.` : `Попросить менеджера отменить заказ ${o.n}? Он свяжется с вами.`, () => post({a: 'rq', n: o.n, w: d.rq})); }
    if (d.do === 'hist') return post({a: 'g', n: D.O.n, do: 'hist'});
    if (d.do === 'reopen') { const o = D.O; $('mode').textContent = 'Вернуть в работу'; $('sub').textContent = o.n;
      $('mgro').innerHTML = '<h2>Что доделать</h2><textarea id="why" maxlength="200" rows="3" placeholder="например: пятно на подлокотнике, переделать"></textarea><p class="note">Текст получат работники. Без имени и телефона заказчика.</p>' +
        '<button class="btn" type="button" id="reosend">Вернуть в работу</button><button class="btn ghost" type="button" id="accback">Назад</button>';
      show('mgro'); return window.scrollTo(0, 0); }
    if (b.id === 'reosend') { const o = D.O, why = ($('why').value || '').trim();
      if (why.length < 3) { $('why').classList.add('need'); return toast('Напишите, что доделать: текст получат работники.'); }
      return ask(`Вернуть заказ ${o.n} в работу? Работники получат: «${why}».`, () => post({a: 'g', n: o.n, v: o.v, do: 'reopen', why})); }
    if (d.do) { const o = D.O, T = {confirm: `Подтвердить заказ ${o.n}?`, phone: `Клиент сам согласился по телефону с суммой ${mny(o.t, o.cur)}? В карточке запишется, кто отметил.`,
      done: `Закрыть заказ ${o.n} как выполненный? Это нельзя отменить.`, cancel: `Отменить заказ ${o.n}? Это нельзя отменить.`,
      wmok: `Сообщить работникам, что состав заказа ${o.n} верный и можно работать?`,
      reopen: `Вернуть заказ ${o.n} в работу? Работникам придёт сообщение, исправление снова станет доступно.`};
      return ask(T[d.do], () => post({a: 'g', n: o.n, v: o.v, do: d.do})); }
  });
  document.addEventListener('input', e => {
    if (e.target.id === 'len') { cur.p.length = e.target.value; renderExtras(); }
    if (e.target.id === 'wid') { cur.p.width = e.target.value; renderExtras(); }
    if (e.target.id === 'qty') { const v = e.target.value.replace(/\D/g, '').slice(0, 3); e.target.value = v; if (v) cur.p.qty = String(Math.min(500, Math.max(1, parseInt(v)))); renderExtras(); }
    if (e.target.id === 'md') cur.p.md = e.target.value;
    if (e.target.id === 'mp') { if (e.target.value.trim()) cur.p.mp = e.target.value.trim(); else delete cur.p.mp; renderExtras(); }
    if (e.target.dataset.xp) { cur.p.xp = cur.p.xp || {}; if (e.target.value.trim()) cur.p.xp[e.target.dataset.xp] = e.target.value.trim(); else delete cur.p.xp[e.target.dataset.xp]; }
    if (cur && ['qty', 'md', 'mp'].includes(e.target.id) || e.target.dataset.xp) updAdd();
    if (e.target.id === 'disc') renderCart();
    if (e.target.id === 'note' && ACC) ACC.nt = e.target.value;
    if (e.target.id === 'waddr' && WH) WH.ad = e.target.value;
  });
  // количество: после ввода — в пределах 1–500, цены доп. услуг пересчитываются
  document.addEventListener('change', e => {
    // экран здесь не перерисовывается: иначе нажатие на загрязнение или галочку сразу после ввода теряется
    if (e.target.id === 'qty') { if (!parseInt(e.target.value)) { cur.p.qty = '1'; e.target.value = '1'; renderExtras(); } }
  });

  if (tg) { tg.ready(); tg.expand(); try { if (tg.disableVerticalSwipes) tg.disableVerticalSwipes(); } catch (e) { /* до Bot API 7.7 */ } try { tg.setHeaderColor('#0C0B0A'); tg.setBackgroundColor('#0C0B0A'); } catch (e) { /* старые версии Telegram */ } }
  fetch('prices.json?v=' + SCREEN + '&t=' + Date.now(), {cache: 'no-store'}).then(r => r.json()).then(j => {
    if (j._screen !== SCREEN) {  // файлы экрана разных версий: не считаем, просим открыть заново
      $('pick').classList.add('hidden');
      $('err').textContent = 'Экран расчёта обновляется. Закройте его и откройте снова кнопкой в боте через пару минут. Посчитать можно и в чате.';
      $('err').classList.remove('hidden');
      return;
    }
    P = j; R = P.regions[region];
    $('city').textContent = CITY[region];
    renderServices();
    if (MODE === 'calc' && Array.isArray(D.I) && D.I.length && !items.length) {  // состав из расчёта в чате
      try { items = D.I.slice(0, 30); late = !!D.l; orderCalc(); renderCart(); } catch (e) { items = []; late = false; }
    }
    if (MODE === 'my') return renderMy('order');
    if (MODE === 'g') { $('city').textContent = 'менеджер'; return D.O ? renderMgrOrder() : renderMgr('act'); }
  }).catch(() => toast('Не удалось загрузить цены. Проверьте интернет и откройте экран ещё раз.'));
}

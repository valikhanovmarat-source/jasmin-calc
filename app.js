// Jasmin Clean — экран расчёта внутри Telegram (мини-приложение).
// Считает по тем же правилам, что app/pricing.py. Окончательную сумму бот пересчитывает сам и сумме со страницы не доверяет.
// Панель v7: режимы calc (расчёт и оформление), my (мой заказ заказчика), g (заказы менеджера и собственника).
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
  let P = null, R = null, cur = null, items = [], late = false, FIX = null, day = null, hour = null;

  const esc = s => String(s).replace(/[&<>"']/g, c => ({'&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;'}[c]));
  const pyRound = x => { const f = Math.floor(x), d = x - f; return d > 0.5 ? f + 1 : d < 0.5 ? f : (f % 2 === 0 ? f : f + 1); };
  const SCREEN = 6;  // версия формата prices.json, с которой умеет считать этот экран
  // «не число» не показываем никогда: нет цены — значит «по запросу»
  const money = v => Number.isFinite(+v) ? pyRound(+v).toLocaleString('ru-RU').replace(/\u00a0/g, ' ') + ' ' + R.currency : 'по запросу';

  function itemCalc(it) {
    const p = it.p, svc = it.service;
    let base = 0, label = SVC[svc] === 'Стулья и кресла' ? 'Стул / кресло' : SVC[svc], req = [];
    if (svc === 'carpet') {
      const area = parseFloat(p.length) * parseFloat(p.width), pr = R.items[p.kind];
      base = pr.price * area; label = `${pr.name}, ${area.toFixed(1).replace(/\.0$/, '').replace('.', ',')} м²`;
    } else if (p.kind === 'other') {
      req.push('нестандартный размер/тип — цену уточнит менеджер'); label += ' (нестандартный)';
    } else {
      const pr = R.items[p.kind], q = svc === 'chair' ? (parseInt(p.qty) || 1) : 1;
      base = pr.price * q; label = pr.name + (q > 1 ? ` × ${q}` : '');
      if (svc === 'mattress' && p.sides === '2') { base *= (P.mattress_two_sides || 1.4); label = label.replace(/\s*\(1 сторона\)/, '') + ', две стороны'; }
      if (svc === 'sofa' && p.sleep && R.items.sleep_place) { base += R.items.sleep_place.price; label += ' + спальное место'; }
    }
    let total = base * (1 + P.soil[it.soil] / 100);
    const ok = x => x && !x.soon && (x.on_request || x.percent || 'price' in x);
    const ex = Object.entries(it.ex).filter(([k, v]) => v && ok(R.extras[k]) && (R.extras[k].for || [svc]).includes(svc));
    const pctBase = total, txt = [];
    for (const [k] of ex) {  // проценты — от цены своего объекта, сумма видна отдельно
      const x = R.extras[k];
      if (x.percent && !x.on_request && !x.per_order) { const a = pctBase * x.percent / 100; total += a; txt.push(`${x.name} +${x.percent}% — ${money(a)}`); }
    }
    const coef = sizeCoef(it), qty = svc === 'chair' && p.kind !== 'other' ? (parseInt(p.qty) || 1) : 1;
    for (const [k, v] of ex) {
      const x = R.extras[k];
      if (x.per_order || x.percent) continue;
      if (x.on_request) { req.push(x.name); txt.push(x.name + ' (по запросу)'); }
      else if (x.sized) {  // за объект: цена × коэффициент размера × количество
        if (coef === null) { req.push(x.name); txt.push(x.name + ' (по запросу)'); continue; }
        const a = x.price * coef * qty; total += a; txt.push(`${x.name}${qty > 1 ? ' × ' + qty : ''} — ${money(a)}`);
      }
      else { total += x.price * v; txt.push(`${x.name} × ${v} — ${money(x.price * v)}`); }
    }
    return {label, soil: SOIL_RU[it.soil], extras: txt, req, total: pyRound(total)};
  }

  function sizeCoef(it) {
    const C = P.size_coef || {}, p = it.p;
    if (it.service === 'carpet') {
      const area = parseFloat(p.length) * parseFloat(p.width) || 0;
      for (const [lim, c] of (C.carpet_area || [[null, 1]])) if (lim === null || area <= lim) return c;
      return 1;
    }
    if (p.kind === 'other' || p.kind === 'euro') return null;
    return C[p.kind] !== undefined ? C[p.kind] : 1;
  }

  function orderCalc() {
    const rows = items.map(itemCalc);
    let sub = rows.reduce((s, r) => s + r.total, 0);
    if (late && R.extras.late) sub += R.extras.late.price;
    const min = R.min_order || 0, topup = sub > 0 && sub < min ? min - sub : 0;
    return {rows, topup, min, total: sub + topup};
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
    $('ed-title').textContent = SVC[svc];
    show('editor'); renderEditor(); window.scrollTo(0, 0);
  }

  function opt(label, price, on, attrs) {
    return `<button class="opt${on ? ' on' : ''}" type="button" ${attrs}><span>${esc(label)}</span><b>${price}</b></button>`;
  }

  function renderEditor() {
    const svc = cur.service;
    let k = Object.entries(R.items).filter(([, v]) => v.group === svc)
      .map(([key, v]) => opt(v.name, money(v.price) + (v.unit ? ' / ' + v.unit : ''), cur.p.kind === key, `data-k="${key}"`)).join('');
    if (svc === 'sofa') k += opt('Другой', 'уточнит менеджер', cur.p.kind === 'other', 'data-k="other"');
    $('kinds').innerHTML = k;
    let pr = '';
    if (svc === 'sofa' && cur.p.kind !== 'other' && R.items.sleep_place)
      pr = `<button class="opt${cur.p.sleep ? ' on' : ''}" type="button" data-sleep><span>Выдвижное спальное место</span><span class="chk">${cur.p.sleep ? '✓' : ''}</span></button>`;
    if (svc === 'mattress')
      pr = `<div class="chips" style="margin-bottom:8px"><button type="button" data-sides="1" class="${cur.p.sides === '1' ? 'on' : ''}">Одна сторона</button>` +
           `<button type="button" data-sides="2" class="${cur.p.sides === '2' ? 'on' : ''}">Две стороны ×${P.mattress_two_sides || 1.4}</button></div>`;
    if (svc === 'chair')
      pr = `<div class="opt"><span>Количество<br><small style="color:var(--muted)">можно ввести числом, до 500</small></span><span class="step"><button type="button" data-q="-1">−</button>` +
           `<input id="qty" class="qty" inputmode="numeric" pattern="[0-9]*" maxlength="3" value="${esc(cur.p.qty)}" aria-label="Количество"><button type="button" data-q="1">+</button></span></div>`;
    if (svc === 'carpet')
      pr = `<div class="row2"><label>Длина, м<input id="len" inputmode="decimal" value="${esc(cur.p.length)}" placeholder="2,5"></label>` +
           `<label>Ширина, м<input id="wid" inputmode="decimal" value="${esc(cur.p.width)}" placeholder="3"></label></div>`;
    $('params').innerHTML = pr;
    $('soil').innerHTML = SOIL.map(([k2, t]) => `<button type="button" data-soil="${k2}" class="${cur.soil === k2 ? 'on' : ''}">${t}</button>`).join('');
    $('extras').innerHTML = Object.entries(R.extras).filter(([, x]) => !x.per_order && (x.for || [svc]).includes(svc)).map(([key, x]) => {
      const v = cur.ex[key];
      if (x.soon || !(x.on_request || x.percent || 'price' in x))  // пока не заказывается
        return `<button class="opt soon" type="button" disabled aria-disabled="true"><span>${esc(x.name)} <small style="color:var(--muted)">скоро</small></span><span class="chk"></span></button>`;
      if (x.on_request || x.percent || x.sized) {
        let note = x.on_request ? 'по запросу' : x.percent ? '+' + x.percent + '%' : '';
        if (x.sized) { const c = sizeCoef(cur), q = svc === 'chair' ? (parseInt(cur.p.qty) || 1) : 1; note = c === null ? 'по запросу' : money(x.price * c * q) + ' за этот предмет'; }
        return `<button class="opt${v ? ' on' : ''}" type="button" data-x="${key}"><span>${esc(x.name)} <small style="color:var(--muted)">${note}</small></span><span class="chk">${v ? '✓' : ''}</span></button>`;
      }
      return `<div class="opt${v ? ' on' : ''}"><span>${esc(x.name)}<br><small style="color:var(--muted)">${money(x.price)} / ${esc(x.unit || '')}</small></span>` +
             `<span class="step"><button type="button" data-xn="${key}" data-d="-1">−</button><output>${v || 0}</output><button type="button" data-xn="${key}" data-d="1">+</button></span></div>`;
    }).join('');
  }

  function carpetOk() {
    if (cur.service !== 'carpet') return true;
    const a = parseFloat(String(cur.p.length).replace(',', '.')), b = parseFloat(String(cur.p.width).replace(',', '.'));
    if (!(a > 0 && b > 0 && a * b <= 500)) return false;
    cur.p.length = String(a); cur.p.width = String(b); return true;
  }

  // ---------- расчёт ----------
  function renderCart() {
    if (!items.length) { $('cartbox').classList.add('hidden'); return; }
    const res = orderCalc();
    $('cart').innerHTML = res.rows.map((r, i) =>
      `<div class="it"><div>${esc(r.label)}<small>загрязнение: ${r.soil}${r.extras.length ? ' · ' + esc(r.extras.join(', ')) : ''}</small></div>` +
      `<span class="sum">${money(r.total)}</span>` +
      `<button class="x" type="button" data-del="${i}" aria-label="Убрать">×</button></div>`).join('');
    const L = R.extras.late;
    $('late').innerHTML = L ? `<button class="opt${late ? ' on' : ''}" type="button" id="latebtn" style="margin-top:8px"><span>${esc(L.name)} +${money(L.price)}</span><span class="chk">${late ? '✓' : ''}</span></button>` : '';
    $('total').textContent = money(res.total);
    $('minw').classList.toggle('hidden', !res.topup);
    $('minw').textContent = res.topup ? `Минимальная стоимость выезда — ${money(res.min)}.` : '';
    const req = [...new Set(res.rows.flatMap(r => r.req))];  // одна услуга у нескольких предметов — один раз
    $('req').textContent = req.length ? `Без учёта услуг по запросу: ${req.join(', ')}. Их цену назовёт менеджер.` : '';
    $('cartbox').classList.remove('hidden');
  }

  function show(id) {
    for (const s of ['pick', 'editor', 'form', 'my', 'mgr', 'mgro']) $(s).classList.toggle('hidden', s !== id);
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
    return o.it.map(r => `<div class="li"><div>${esc(r[0])}${r[2] ? `<small>${esc(r[2])}</small>` : ''}</div><div class="r">${r[1] < 0 ? '−' + mny(-r[1], o.cur) : mny(r[1], o.cur)}</div></div>`).join('') +
      (o.b !== undefined && o.b !== o.t ? `<div class="li"><div style="color:var(--muted)">Было</div><div class="r was">${mny(o.b, o.cur)}</div></div>` : '') +
      `<div class="li"><div><b>${o.b !== undefined ? 'Стало' : 'Итого'}</b></div><div class="r big">${mny(o.t, o.cur)}</div></div>`;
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
        if (o.st === 'pending') h += `<button class="btn" type="button" data-ag="1">Согласен с суммой</button><button class="btn ghost" type="button" data-ag="0">Не согласен</button>`;
        h += '<p class="note" style="border:1px dashed var(--line);border-radius:12px;padding:8px">Оплата появится здесь позже.</p>';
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
    $('mode').textContent = 'Заказы'; $('sub').textContent = 'данные на момент последнего сообщения бота';
    tabs([['act', `Действующие · ${D.N ?? (D.L || []).length}`], ['arc', 'Архив']], tab, renderMgr);
    const L = tab === 'arc' ? (D.A || []) : (D.L || []), N = tab === 'arc' ? (D.NA ?? L.length) : (D.N ?? L.length);
    $('mgr').innerHTML = '<div class="box">' + (L.map(r => `<button class="row" type="button" data-open="${esc(r[0])}"><span><b>${esc(r[0])}</b><small>${esc(r[1])}</small></span>` +
      `<span style="text-align:right">${badge(r[2], STM)}<small>${mny(r[3], r[4])}</small></span></button>`).join('') || 'Пусто.') + '</div>' +
      (L.length < N ? `<p class="note">Показано ${L.length} из ${N}. Сначала — где нужно действие.${tab === 'arc' ? ' Любой заказ бот покажет по номеру: /order в группе.' : ''}</p>` : '');
    show('mgr');
  }
  function renderMgrOrder() {
    const o = D.O; FIX = null;
    $('tabs').classList.add('hidden');
    $('mode').textContent = o.n; $('sub').textContent = `${o.w} · ${CITY[o.r] || ''}`;
    let h = stages(o.st === 'cancelled' ? 'cancelled' : (o.sg || o.st)) + (o.st === 'cancelled' ? '' : `<div class="banner c-${esc(o.st)}">${esc(STM[o.st] || '')}</div>`) + `<div class="box sel">${rowsHtml(o)}</div>`;
    const wait = ['pending', 'refused', 'no_chat'].includes(o.st);
    if (['done', 'cancelled'].includes(o.st)) {  // закрытый заказ: только просмотр
      h += `<div class="box" style="font-size:14px;color:var(--muted)">Заказ закрыт. Фото: ДО ${o.ph[0]} · ПОСЛЕ ${o.ph[1]}.${o.lg ? '<br>Последнее действие: ' + esc(o.lg) : ''}</div>`;
      h += '<button class="btn ghost sm" type="button" id="tolist">← Все заказы</button>';
      $('mgro').innerHTML = h; return show('mgro');
    }
    if (o.st === 'new') h += '<button class="btn" type="button" data-do="confirm">Подтвердить</button>';
    else if (wait) h += '<button class="btn" type="button" data-do="phone">Согласовано по телефону</button>';
    else if (o.dn) h += '<button class="btn" type="button" data-do="done">Выполнен</button>';
    h += '<div class="grid2"><button class="btn ghost sm" type="button" id="fix">Исправить</button><button class="btn ghost sm" type="button" data-do="cancel">Отменить заказ</button></div>';
    if (!['new'].includes(o.st) && !wait && !o.dn) h += '<button class="btn dis sm" type="button" disabled>Выполнен — нужны фото ДО и ПОСЛЕ</button>';
    h += `<div class="box" style="font-size:14px;color:var(--muted)">Фото: ДО ${o.ph[0]} · ПОСЛЕ ${o.ph[1]}. Фото смотрят и добавляют в чате, кнопками карточки.${o.lg ? '<br>Последнее действие: ' + esc(o.lg) : ''}</div>`;
    h += '<button class="btn ghost sm" type="button" id="tolist">← Все заказы</button>';
    $('mgro').innerHTML = h; show('mgro');
  }
  function startFix() {
    const o = D.O;
    FIX = o; region = o.r; R = P.regions[region]; items = JSON.parse(JSON.stringify(o.fi || [])); late = !!o.fl;
    $('tabs').classList.add('hidden');
    $('mode').textContent = 'Исправление заказа'; $('sub').textContent = `${o.n} · сейчас ${mny(o.t, o.cur)}`;
    $('fixbar').innerHTML = 'Измените состав: уберите или добавьте предметы, при необходимости — скидку с причиной. Заказчик получит новую сумму на согласие.' +
      '<button class="btn ghost sm" type="button" id="fixoff">Отменить исправление</button>';
    document.querySelectorAll('.cust').forEach(x => x.classList.add('hidden')); $('carttitle').textContent = 'Новый состав';
    $('discbox').classList.remove('hidden'); $('disc').value = o.ds || ''; $('reason').value = '';
    $('reason').placeholder = o.ds ? 'причина скидки (укажите снова)' : 'постоянный клиент';
    $('send').textContent = 'Сохранить и отправить клиенту'; $('sendcalc').classList.add('hidden');
    renderServices(); show('pick'); window.scrollTo(0, 0);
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
    $('ftotal').textContent = money(orderCalc().total);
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
    ask(`Сохранить исправление заказа ${FIX.n} и отправить клиенту новую сумму?`, () => post({a: 'g', n: FIX.n, v: FIX.v, do: 'fix', i: items, l: late, ds, rs}));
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
    if (d.k) { cur.p.kind = d.k; if (d.k === 'other') delete cur.p.sleep; return renderEditor(); }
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
      if (cur.service === 'chair') cur.p.qty = String(Math.min(500, Math.max(1, parseInt(cur.p.qty) || 1)));
      items.push(cur); cur = null; show('pick'); return window.scrollTo(0, document.body.scrollHeight);
    }
    if (b.id === 'cancel') { cur = null; return show('pick'); }
    if (b.id === 'more') return window.scrollTo(0, 0);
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
    if (b.id === 'fix') return startFix();
    if (b.id === 'fixoff') { document.querySelectorAll('.cust').forEach(x => x.classList.remove('hidden')); $('carttitle').textContent = 'Ваш расчёт'; $('discbox').classList.add('hidden'); $('send').textContent = 'Оформить заказ'; $('sendcalc').classList.remove('hidden'); region = D.O.r; return renderMgrOrder(); }
    if (d.do) { const o = D.O, T = {confirm: `Подтвердить заказ ${o.n}?`, phone: `Клиент сам согласился по телефону с суммой ${mny(o.t, o.cur)}? В карточке запишется, кто отметил.`,
      done: `Закрыть заказ ${o.n} как выполненный? Это нельзя отменить.`, cancel: `Отменить заказ ${o.n}? Это нельзя отменить.`};
      return ask(T[d.do], () => post({a: 'g', n: o.n, v: o.v, do: d.do})); }
  });
  document.addEventListener('input', e => {
    if (e.target.id === 'len') cur.p.length = e.target.value;
    if (e.target.id === 'wid') cur.p.width = e.target.value;
    if (e.target.id === 'qty') { const v = e.target.value.replace(/\D/g, '').slice(0, 3); e.target.value = v; if (v) cur.p.qty = String(Math.min(500, Math.max(1, parseInt(v)))); }
  });
  // количество: после ввода — в пределах 1–500, цены доп. услуг пересчитываются
  document.addEventListener('change', e => {
    if (e.target.id === 'qty') { if (!parseInt(e.target.value)) cur.p.qty = '1'; renderEditor(); }
    if (e.target.id === 'len' || e.target.id === 'wid') renderEditor();  // цена доп. услуг ковра зависит от площади
  });

  if (tg) { tg.ready(); tg.expand(); try { tg.setHeaderColor('#0C0B0A'); tg.setBackgroundColor('#0C0B0A'); } catch (e) { /* старые версии Telegram */ } }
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
    if (MODE === 'my') return renderMy('order');
    if (MODE === 'g') { $('city').textContent = 'менеджер'; return D.O ? renderMgrOrder() : renderMgr('act'); }
  }).catch(() => toast('Не удалось загрузить цены. Проверьте интернет и откройте экран ещё раз.'));
}

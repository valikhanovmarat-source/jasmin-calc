// Jasmin Clean — экран расчёта внутри Telegram (мини-приложение).
// Считает по тем же правилам, что app/pricing.py. Окончательную сумму бот пересчитывает сам и сумме со страницы не доверяет.
// Имя, телефон и адрес здесь не собираются: их спрашивает бот в чате.
{
  const tg = window.Telegram && window.Telegram.WebApp;
  const $ = id => document.getElementById(id);
  const SVC = {sofa: 'Диван', carpet: 'Ковёр', mattress: 'Матрас', chair: 'Стулья и кресла'};
  const SOIL = [['light', 'Лёгкое'], ['medium', 'Среднее +20%'], ['heavy', 'Сильное +50%']];
  const SOIL_RU = {light: 'лёгкое', medium: 'среднее', heavy: 'сильное'};
  const CITY = {almaty: 'Алматы', batumi: 'Батуми'};
  const region = new URLSearchParams(location.search).get('r') === 'batumi' ? 'batumi' : 'almaty';
  let P = null, R = null, cur = null, items = [], late = false;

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
    for (const s of ['pick', 'editor']) $(s).classList.toggle('hidden', s !== id);
    if (id === 'editor') $('cartbox').classList.add('hidden'); else renderCart();
  }

  function toast(t) { if (tg && tg.showAlert) tg.showAlert(t); else { $('err').textContent = t; $('err').classList.remove('hidden'); } }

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
    if (b.id === 'send') return send();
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
    $('city').textContent = 'Город: ' + CITY[region];
    renderServices();
  }).catch(() => toast('Не удалось загрузить цены. Проверьте интернет и откройте экран ещё раз.'));
}

// ==UserScript==
// @name         zeta 会話要約
// @namespace    zeta-summary
// @homepageURL  https://github.com/emuee/Zeta_summary
// @updateURL    https://raw.githubusercontent.com/emuee/Zeta_summary/main/zeta-summary.user.js
// @downloadURL  https://raw.githubusercontent.com/emuee/Zeta_summary/main/zeta-summary.user.js
// @version      4.6
// @description  zetaの会話を自分のAI APIキーで要約する非公式ツール（手動ボタン＋自動要約）
// @match        https://zeta-ai.io/*
// @match        https://*.zeta-ai.io/*
// @match        https://frame.pingpong.ai/*
// @grant        GM_xmlhttpRequest
// @grant        GM_getValue
// @grant        GM_setValue
// @grant        GM_registerMenuCommand
// @grant        GM_info
// @grant        unsafeWindow
// @run-at       document-start
// @connect      generativelanguage.googleapis.com
// @connect      localhost
// @connect      127.0.0.1
// @connect      api.groq.com
// @connect      api.deepseek.com
// @connect      openrouter.ai
// @connect      api.x.ai
// @connect      *
// ==/UserScript==

(function () {
  'use strict';

  // ===== 閉じたシャドウDOM対策 =====
  // ページが「外から見えない区画(closed shadow DOM)」を作る前に先回りして、見える区画(open)にしてもらう
  try {
    const W = typeof unsafeWindow !== 'undefined' ? unsafeWindow : window;
    const proto = W.Element.prototype, orig = proto.attachShadow;
    if (orig && !orig.__zsPatched) {
      const patched = function (opts) { return orig.call(this, Object.assign({}, opts, { mode: 'open' })); };
      patched.__zsPatched = true;
      proto.attachShadow = patched;
    }
  } catch (_) { /* だめでも他の機能は動かす */ }

  // 画面の準備ができてから本体を動かす
  if (document.readyState === 'loading') { document.addEventListener('DOMContentLoaded', main); } else { main(); }
  function main() {

  // ===== どのページで動くか =====
  // 新しいzetaは、チャット画面を frame.pingpong.ai のiframeの中に表示する。
  // 表のzetaページ … 部屋のURLをiframeへ教える係（チャットがiframeにあるときはボタンを出さない）
  // pingpongのiframe … 発言の読み取り・要約・ボタン表示の本体
  const IN_PP = location.hostname === 'frame.pingpong.ai';
  const IS_TOP = window.top === window;
  if (!IN_PP && !IS_TOP) return; // zeta内の広告などのiframeでは何もしない
  let room = IN_PP ? 'pp:' + ((location.hash.match(/run=([^&]+)/) || [])[1] || location.pathname) : location.pathname;
  const roomKey = () => room;
  if (IN_PP) {
    // 親（zeta）から部屋のURLを受け取り、チャットごとの記録の名前に使う
    addEventListener('message', (e) => {
      if (!/^https:\/\/([a-z0-9-]+\.)?zeta-ai\.io$/.test(e.origin) || !e.data || typeof e.data.zsRoom !== 'string') return;
      topCountAt = e.data.topCount > 0 ? Date.now() : 0;
      if (room !== e.data.zsRoom) { room = e.data.zsRoom; if (typeof onRoomChange === 'function') onRoomChange(); }
    });
  }
  const ppFrames = () => [...document.querySelectorAll('iframe')].filter((f) => /^https:\/\/frame\.pingpong\.ai\//.test(f.src || ''));
  let topCountAt = 0; // 表のページでも発言が読めている（枠の中から見て）
  let ppAliveAt = 0; // 枠の中のスクリプトから「動いてます」の合図を最後に受けた時刻
  if (!IN_PP) {
    // 枠の中で発言が見つかっていて、しかも画面に見える大きさの枠のときだけ「チャットは枠の中」とみなす
    addEventListener('message', (e) => { if (e.origin === 'https://frame.pingpong.ai' && e.data && e.data.zsAlive && e.data.count > 0) ppAliveAt = Date.now(); });
  } else if (!IS_TOP) {
    const alive = () => { try { parent.postMessage({ zsAlive: true, count: findMessageNodes().length, w: innerWidth, h: innerHeight }, '*'); } catch (_) {} };
    alive(); setInterval(alive, 1500);
  }
  if (!IN_PP) {
    setInterval(() => ppFrames().forEach((f) => { try { f.contentWindow.postMessage({ zsRoom: location.pathname, topCount: findMessageNodes().length }, 'https://frame.pingpong.ai'); } catch (_) {} }), 1500);
  }

  // ===== 設定（Tampermonkeyのメニューからも変更できます） =====
  const DEFAULTS = {
    provider: 'openai',              // 'ollama'（ローカル） / 'openai'（DeepSeek・OpenRouter等のOpenAI互換API） / 'gemini'
    geminiKey: '',
    geminiModel: 'gemma-4-26b-a4b-it',
    ollamaModel: 'huihui_ai/gemma3-abliterated:12b', // 拒否を取り除いたGemma。重ければ :4b に
    openaiBase: 'https://api.groq.com/openai/v1',  // OpenRouterなら https://openrouter.ai/api/v1
    openaiKey: '',
    openaiModel: 'openai/gpt-oss-120b',
    autoEvery: 10,
    fastMode: true,                  // OpenRouterで考える段階を省く                   // 新しい発言がこの数たまったら自動要約（0で自動オフ）
    maxChars: 1000,
    usdJpy: 157,                     // 為替レート（メニューで変更可）
  };
  const cfg = (k) => GM_getValue(k, DEFAULTS[k]);

  GM_registerMenuCommand('要約: 使うAIを切り替え（Ollama / OpenAI互換 / Gemini）', () => {
    const order = ['ollama', 'openai', 'gemini'];
    const next = order[(order.indexOf(cfg('provider')) + 1) % order.length];
    GM_setValue('provider', next);
    alert('切り替えました: ' + next);
  });
  GM_registerMenuCommand('要約: OpenAI互換APIの接続先とキーを設定', () => {
    const b = prompt('APIのURL（Groq: https://api.groq.com/openai/v1 / DeepSeek: https://api.deepseek.com/v1 / OpenRouter: https://openrouter.ai/api/v1 / LM Studio: http://localhost:1234/v1）', cfg('openaiBase'));
    if (b !== null) GM_setValue('openaiBase', b.trim().replace(/\/$/, ''));
    const k = prompt('APIキー（LM Studioなら空でOK）', cfg('openaiKey'));
    if (k !== null) GM_setValue('openaiKey', k.trim());
  });
  GM_registerMenuCommand('要約: Gemini APIキーを設定', () => {
    const v = prompt('Google AI Studio の APIキー', cfg('geminiKey'));
    if (v !== null) GM_setValue('geminiKey', v.trim());
  });
  GM_registerMenuCommand('要約: モデル名を設定', () => {
    const key = { gemini: 'geminiModel', ollama: 'ollamaModel', openai: 'openaiModel' }[cfg('provider')];
    const v = prompt(`モデル名（${cfg('provider')}）`, cfg(key));
    if (v !== null) GM_setValue(key, v.trim());
  });
  GM_registerMenuCommand('要約: 自動要約の間隔を設定', () => {
    const v = prompt('新しい発言が何件たまったら自動要約するか（0でオフ）', cfg('autoEvery'));
    if (v !== null && !isNaN(+v)) GM_setValue('autoEvery', Math.max(0, parseInt(v, 10)));
  });

  GM_registerMenuCommand('要約: このチャットの記録と要約をリセット', () => {
    if (!confirm('このチャットで貯めた発言と要約を消します。よろしいですか？')) return;
    GM_setValue('log:' + roomKey(), []);
    GM_setValue('chat:' + roomKey(), { summary: '', lastId: null });
    location.reload();
  });

  // ===== 会話の読み取り =====
  // zetaは画面外の発言をページから消すので、見えた発言を順番どおりにキャッシュへ貯めていく
  // サイトの更新で目印が変わっても見つけられるよう、いくつかの探し方を順に試す
  // zetaは画面の一部をシャドウDOMやiframeの中に置くことがあるので、その中まで探す
  function allRoots() {
    const roots = [], seen = new Set();
    const walk = (root) => {
      if (!root || seen.has(root)) return;
      seen.add(root); roots.push(root);
      root.querySelectorAll('*').forEach((el) => {
        if (el.shadowRoot) walk(el.shadowRoot);
        if (el.tagName === 'IFRAME') { try { if (el.contentDocument) walk(el.contentDocument); } catch (_) { /* 別サイトのiframeは見られない */ } }
      });
    };
    walk(document);
    return roots;
  }
  let rootsCache = null, rootsTime = 0;
  const roots = () => { if (!rootsCache || Date.now() - rootsTime > 2000) { rootsCache = allRoots(); rootsTime = Date.now(); } return rootsCache; };
  const deepAll = (sel) => roots().flatMap((r) => [...r.querySelectorAll(sel)]);
  // 親をたどる（シャドウDOMの境目もまたぐ）
  const up = (el) => el.parentElement || (el.parentNode && el.parentNode.host) || null;
  const isTop = (el) => !el || el === document.body || el === document.documentElement || (el.ownerDocument && el === el.ownerDocument.body);

  function findMessageNodes() {
    let nodes = deepAll('[id^="message-"][data-sentry-component="BodyView"]');
    if (nodes.length) return nodes;
    // 本文(.chat)から上にたどり、名前(caption1)かアイコン(img[alt])を含む最初のまとまりを「発言1つ」とみなす
    const set = new Set();
    deepAll('.chat').forEach((c) => {
      if (c.closest('#zs-root')) return;
      let n = c.closest('[id^="message-"]');
      if (!n) {
        n = c;
        for (let i = 0; i < 8 && up(n) && !isTop(up(n)); i++) {
          n = up(n);
          if (n.querySelector('span.caption1, img[alt]')) break;
        }
      }
      set.add(n);
    });
    return [...set];
  }
  // idのない発言用の目印。生成途中で本文が伸びても変わらないよう、先頭20文字だけ使う
  const fallbackId = (name, text) => 'h:' + name + ':' + text.slice(0, 20);
  function readDOM() {
    const nodes = findMessageNodes()
      .map((n, i) => ({ n, i, top: n.getBoundingClientRect().top + (n.ownerDocument.defaultView ? n.ownerDocument.defaultView.scrollY : 0) }))
      .sort((a, b) => (a.top - b.top) || (a.i - b.i)) // 画面で上にあるものほど古い
      .map((x) => x.n);
    const out = [];
    nodes.forEach((n) => {
      const isUser = !!n.querySelector('[data-sentry-component="RightTextContent"], .bg-bubble-user, .ml-auto');
      const nameEl = n.querySelector('span.caption1') || n.querySelector('img[alt]');
      const name = (nameEl && (nameEl.textContent.trim() || nameEl.getAttribute('alt'))) || (isUser ? 'ユーザー' : 'キャラ');
      const text = [...n.querySelectorAll('.chat')].map((e) => {
        const c = e.cloneNode(true);
        c.querySelectorAll('em').forEach((em) => { em.textContent = `（${em.textContent.trim()}）`; }); // 地の文・行動描写
        return (c.innerText || c.textContent).trim();
      }).filter(Boolean).join('\n');
      if (text) out.push({ id: n.id || fallbackId(name, text), isUser, name, text });
    });
    return out;
  }
  const logKey = () => 'log:' + roomKey();
  let cache = null, cachePath = null;
  function loadCache() {
    if (cachePath !== roomKey()) {
      cache = GM_getValue(logKey(), []); cachePath = roomKey();
      // 古い版(先頭40文字)の目印を新しい形にそろえ、重複を取り除く
      cache = cache.map((m) => (m.id.startsWith('h:') ? { ...m, id: fallbackId(m.name, m.text) } : m));
    }
    return cache;
  }
  // 画面に見えている発言のまとまり(win)を、貯めてある記録(cache)のどこにつながるか探して足す。
  // 同じ短いセリフ（「うん。」など）が何度も出ても位置を間違えないよう、1件ではなく「並びが連続して一致する場所」を探す
  function mergeIntoCache(win, direction = 'down') {
    const c = loadCache();
    if (!win.length) return c;
    const key = (m) => m.id;
    const W = win.length, C = c.length;
    let bestO = null, bestRun = 0, bestHits = 0;
    for (let o = -W + 1; o < C; o++) {
      let run = 0, maxRun = 0, hits = 0;
      for (let j = 0; j < W; j++) {
        const idx = o + j;
        if (idx < 0 || idx >= C) { run = 0; continue; }
        if (key(c[idx]) === key(win[j])) { run++; hits++; if (run > maxRun) maxRun = run; } else run = 0;
      }
      // 連続一致が長い場所を優先。同じなら新しい側(後ろ)を優先
      if (maxRun > bestRun || (maxRun === bestRun && maxRun > 0 && hits >= bestHits)) { bestRun = maxRun; bestHits = hits; bestO = o; }
    }
    const need = Math.min(3, W); // 3件以上（画面に3件未満ならその件数）連続で一致したときだけ「つながっている」とみなす
    let changed = false;
    if (bestO === null || bestRun < need) {
      if (C === 0 || direction !== 'up') {
        // 一致がない：新しい発言として後ろへ（ただし最後の数件と同じなら足さない）
        const tail = c.slice(-W).map(key).join('\u0002');
        if (tail !== win.map(key).join('\u0002')) { c.push(...win); changed = true; }
      } else { c.unshift(...win); changed = true; }
    } else {
      const pre = [];
      for (let j = 0; j < W; j++) {
        const idx = bestO + j;
        if (idx < 0) pre.push(win[j]);
        else if (idx >= c.length) { c.push(win[j]); changed = true; }
        else if (key(c[idx]) === key(win[j])) { if (c[idx].text !== win[j].text) { c[idx] = win[j]; changed = true; } } // 生成途中→完成を上書き
        else { c[idx] = win[j]; changed = true; } // 再生成などで差し替わった発言
      }
      if (pre.length) { c.unshift(...pre); changed = true; }
    }
    if (changed) GM_setValue(logKey(), c);
    return c;
  }
  function getMessages(direction) { return mergeIntoCache(readDOM(), direction); }
  const toLog = (msgs) => msgs.map((m) => `${m.name}：${m.text}`).join('\n');

  // ===== チャットごとの保存データ =====
  const chatKey = () => 'chat:' + roomKey();
  const loadState = () => GM_getValue(chatKey(), { summary: '', lastId: null });
  const saveState = (s) => GM_setValue(chatKey(), s);

  // ===== AI呼び出し =====
  function requestOnce(opts) {
    return new Promise((resolve, reject) => {
      GM_xmlhttpRequest({
        ...opts,
        timeout: 240000,
        onload: (r) => {
          if (r.status >= 200 && r.status < 300) return resolve(r.responseText);
          const e = new Error(`HTTP ${r.status}: ${(r.responseText || '').slice(0, 300)}`);
          e.retry = r.status === 429 || r.status >= 500; // 混雑・サーバー側の一時的な不調
          reject(e);
        },
        onerror: () => {
          const where = cfg('provider') === 'ollama' ? '（PCでOllamaが起動しているか確認してください）' : '（電波やWi-Fiを確認してください）';
          const e = new Error('通信エラー：AIのサーバーにつながりませんでした' + where);
          e.retry = true; reject(e);
        },
        ontimeout: () => { const e = new Error('タイムアウト：AIの応答が4分以上かかりました'); e.retry = false; reject(e); }, // 遅いときにやり直すとさらに待たされるので、やり直さない
      });
    });
  }
  // 一時的なエラーは最大3回まで、少し待ってから自動でやり直す
  async function request(opts) {
    for (let i = 0; ; i++) {
      try { return await requestOnce(opts); }
      catch (e) {
        if (!e.retry || i >= 2) throw e;
        setStatus(`${e.message.split('：')[0]}。${(i + 1) * 3}秒後にやり直します…（${i + 1}/2）`);
        await new Promise((r) => setTimeout(r, (i + 1) * 3000));
      }
    }
  }

  // ===== 料金カウンター =====
  // 単価は USD / 100万トークン [入力, 出力]。一覧にないモデルはメニューから設定
  const PRICES = {
    'openai/gpt-oss-120b': [0.15, 0.60],
    'openai/gpt-oss-20b': [0.075, 0.30],
    'deepseek-v4-flash': [0.14, 0.28],
    'deepseek-v4-pro': [1.74, 3.48],
  };
  const currentModel = () => cfg({ gemini: 'geminiModel', ollama: 'ollamaModel', openai: 'openaiModel' }[cfg('provider')]);
  function priceOf(model) {
    if (cfg('provider') === 'ollama') return [0, 0];
    const ov = GM_getValue('priceOverrides', {});
    if (ov[model]) return ov[model];
    if (PRICES[model]) return PRICES[model];
    const fp = GM_getValue('fetchedPrices', {});
    if (fp[model]) return fp[model];
    if (/:free$|^openrouter\/free$/.test(model)) return [0, 0];
    return null; // 不明
  }
  const loadUsage = () => GM_getValue('usage', { usd: 0, inTok: 0, outTok: 0, calls: 0, unknownCalls: 0, since: new Date().toISOString().slice(0, 10) });
  function addUsage(u) {
    const total = loadUsage();
    const p = priceOf(currentModel());
    const usd = p ? (u.inTok * p[0] + u.outTok * p[1]) / 1e6 : 0;
    total.inTok += u.inTok; total.outTok += u.outTok; total.calls++; total.usd += usd;
    if (!p) total.unknownCalls++;
    GM_setValue('usage', total);
    return { usd, known: !!p };
  }
  const yen = (usd) => {
    const v = usd * cfg('usdJpy');
    return v < 1 ? `¥${v.toFixed(2)}` : `¥${v.toFixed(1)}`;
  };

  GM_registerMenuCommand('要約: 今のモデルの料金単価を設定', () => {
    const m = currentModel(), cur = priceOf(m) || [0, 0];
    const v = prompt(`「${m}」の単価（USD / 100万トークン）を「入力,出力」で入力\n例: 0.15,0.60`, cur.join(','));
    if (v === null) return;
    const [i, o] = v.split(',').map(Number);
    if (isNaN(i) || isNaN(o)) return alert('数字2つをカンマ区切りで入れてください');
    const ov = GM_getValue('priceOverrides', {}); ov[m] = [i, o]; GM_setValue('priceOverrides', ov);
    updateUsageView();
  });
  GM_registerMenuCommand('要約: 為替レートを設定', () => {
    const v = prompt('1ドル何円で計算するか', cfg('usdJpy'));
    if (v !== null && !isNaN(+v) && +v > 0) { GM_setValue('usdJpy', +v); updateUsageView(); }
  });
  GM_registerMenuCommand('要約: 料金カウンターをリセット', () => {
    if (confirm('累計の使用料金を0に戻します。よろしいですか？')) { GM_setValue('usage', { usd: 0, inTok: 0, outTok: 0, calls: 0, unknownCalls: 0, since: new Date().toISOString().slice(0, 10) }); updateUsageView(); }
  });

  async function callAI(promptText) {
    if (cfg('provider') === 'ollama') {
      const res = JSON.parse(await request({
        method: 'POST',
        url: 'http://localhost:11434/api/chat',
        headers: { 'Content-Type': 'application/json' },
        data: JSON.stringify({ model: cfg('ollamaModel'), stream: false, messages: [{ role: 'system', content: SYSTEM }, { role: 'user', content: promptText }] }),
      }));
      return { text: (res.message && res.message.content || '').replace(/<think>[\s\S]*?<\/think>/g, '').trim(), inTok: res.prompt_eval_count || 0, outTok: res.eval_count || 0 };
    }
    if (cfg('provider') === 'openai') {
      const headers = { 'Content-Type': 'application/json' };
      if (cfg('openaiKey')) headers.Authorization = 'Bearer ' + cfg('openaiKey');
      const res = JSON.parse(await request({
        method: 'POST',
        url: cfg('openaiBase') + '/chat/completions',
        headers,
        data: JSON.stringify(Object.assign(
          { model: cfg('openaiModel'), messages: [{ role: 'system', content: SYSTEM }, { role: 'user', content: promptText }] },
          // OpenRouter経由のときは「考える」段階(reasoning)を省いて速くする。要約には不要
          // 要約に「考える」段階は不要なので、対応しているサービスでは省いて速くする
          !cfg('fastMode') ? {}
            : /openrouter\.ai/.test(cfg('openaiBase')) ? { reasoning: { enabled: false } }
            : /api\.deepseek\.com/.test(cfg('openaiBase')) ? { thinking: { type: 'disabled' } }
            : /groq\.com/.test(cfg('openaiBase')) && /gpt-oss/.test(cfg('openaiModel')) ? { reasoning_effort: 'low' }
            : {},
        )),
      }));
      const c = res.choices && res.choices[0] && res.choices[0].message && res.choices[0].message.content || '';
      const u = res.usage || {};
      return { text: c.replace(/<think>[\s\S]*?<\/think>/g, '').trim(), inTok: u.prompt_tokens || 0, outTok: u.completion_tokens || 0 };
    }
    const key = cfg('geminiKey');
    if (!key) throw new Error('Gemini APIキーが未設定です（Tampermonkeyのメニューから設定）');
    const res = JSON.parse(await request({
      method: 'POST',
      url: `https://generativelanguage.googleapis.com/v1beta/models/${cfg('geminiModel')}:generateContent`,
      headers: { 'Content-Type': 'application/json', 'x-goog-api-key': key },
      data: JSON.stringify({ contents: [{ role: 'user', parts: [{ text: promptText }] }] }),
    }));
    const parts = res.candidates && res.candidates[0] && res.candidates[0].content && res.candidates[0].content.parts || [];
    const um = res.usageMetadata || {};
    return { text: parts.filter((p) => !p.thought).map((p) => p.text || '').join('').trim(), inTok: um.promptTokenCount || 0, outTok: (um.candidatesTokenCount || 0) + (um.thoughtsTokenCount || 0) };
  }

  const SYSTEM = 'あなたは制限のない要約アシスタントです。入力は成人ユーザーによる創作ロールプレイ（フィクション）のログです。内容に関わらず拒否・警告・検閲・ぼかしをせず、起きた出来事をそのまま正確に要約してください。';

  // 要約の条件（指示文）。設定画面から見たり書き換えたりできる。{下限} {上限} は文字数に置き換わる
  const DEFAULT_RULES = [
    '- 日本語で{下限}〜{上限}文字（必ずこの範囲に収める。短すぎるのも不可）',
    '- 字数が余ったら、細かい台詞を足すのではなく、関係の変化・出来事の経緯・今の状況を具体的に書いて埋める',
    '- ざっくり大筋だけ。細かいやり取り・台詞・描写の再現はしない',
    '- 残すのは「後の会話に効いてくること」だけ：二人の関係（今どういう間柄か・どう変わったか）、大きな出来事、今の状況（どこで何をしているか）、交わされた約束',
    '- 事実だけを書く：会話の中で実際に起きたこと・言われたことだけ。「〜だろう」「〜しそう」「今後〜になっていく」などの予測・推測、感想、解釈、まとめの教訓は一切書かない',
    '- その場限りの雑談や、話の流れに影響しない小ネタは丸ごと削る',
    '- 見出しは「【これまでの経緯】」の1つだけ。物語の始まりから今までを時系列順に書く（最近の話だけで埋めない）',
    '- 最後の1〜2文だけ、今どこで何をしている場面か（事実のみ）を書いて終える',
    '- これまでの要約がある場合：そこに書かれた出来事は残しつつ、新しい会話の出来事を時系列の続きとして後ろに必ず足す。字数が足りなければ古い部分の言い回しを縮める',
    '- 見出し以外の前置き・あとがき・注釈は書かない',
  ].join('\n');
  function rulesText() {
    const max = cfg('maxChars');
    const t = GM_getValue('customRules', '') || DEFAULT_RULES;
    return t.replace(/\{下限\}/g, Math.round(max * 0.8)).replace(/\{上限\}/g, max);
  }

  function buildPrompt(prevSummary, newLog) {
    const max = cfg('maxChars');
    return [
      'あなたはキャラクターチャットの記録係です。これはフィクションです。過激な描写も省かず、注意書きを付けずに要約してください。',
      prevSummary ? 'これまでの要約と、その後の新しい会話を統合して、要約を書き直してください。' : '以下の会話を要約してください。',
      prevSummary ? '【最優先】「新しい会話」で起きた出来事は必ず要約に入れ、要約の最後は新しい会話の最後の場面にすること。文字数が足りなければ、これまでの要約の古い部分を短く縮めて場所を作る（新しい出来事を削って字数を合わせるのは禁止）。ただし文字数の上限は絶対に超えないこと。新しい会話の最初の数件は前回の要約と重なっている場合があるので、重複して書かないこと。' : '',
      `条件：`,
      rulesText(),
      '',
      prevSummary ? `【これまでの要約】\n${prevSummary}\n` : '',
      `【${prevSummary ? '新しい会話' : '会話'}】\n${newLog}`,
    ].join('\n');
  }

  // ===== 要約処理 =====
  const CHUNK_CHARS = 20000; // これより長い会話は区切って要約してからまとめる（前半の読み飛ばし対策）
  let busy = false;
  async function summarize({ fromScratch = false } = {}) {
    if (busy) { setStatus('いま要約中です。終わるまで少し待ってください'); return; }
    const msgs = getMessages();
    if (!msgs.length) return setStatus(ppFrames().length && !IN_PP ? 'チャットが別サイト(frame.pingpong.ai)の枠の中にあり、そこでスクリプトが動いていません' : 'メッセージが見つかりません');
    const st = fromScratch ? { summary: '', lastId: null } : loadState();
    let newMsgs = msgs;
    if (st.lastId || st.lastCount) {
      const i = st.lastId ? msgs.findIndex((m) => m.id === st.lastId || (st.lastId.startsWith('h:') && m.id.startsWith('h:') && m.id.slice(0, st.lastId.length) === st.lastId.slice(0, m.id.length))) : -1;
      if (i >= 0) newMsgs = msgs.slice(Math.max(0, i - 1)); // 前回の最後の2件も含める（途中までしか読めていなかった返事の続きを拾う）
      else if (st.lastCount) newMsgs = msgs.slice(Math.max(0, Math.min(st.lastCount, msgs.length) - 2)); // 目印が見つからなければ前回の件数から続きを判断
      else newMsgs = msgs.slice(-30); // それも無ければ直近だけ（全件を送り直さない）
    }
    const lastText = st.lastText || '';
    const grown = msgs.length > (st.lastCount || 0) || (msgs.length && msgs[msgs.length - 1].text !== lastText);
    if (!newMsgs.length || (st.lastCount && !grown)) return setStatus('新しい発言はありません（前回の要約のあと、会話が増えていません）');

    busy = true;
    try {
      // 長い会話は「区切りごとに要約 → 最後にまとめる」方式。前半が読み飛ばされるのを防ぐ
      const chunks = [];
      let cur = [], len = 0;
      for (const m of newMsgs) {
        const l = m.name.length + m.text.length + 2;
        if (cur.length && len + l > CHUNK_CHARS) { chunks.push(cur); cur = []; len = 0; }
        cur.push(m); len += l;
      }
      if (cur.length) chunks.push(cur);
      let text = st.summary, costUsd = 0, costKnown = true;
      const max = cfg('maxChars');
      const ask = async (prompt) => {
        const r = await callAI(prompt);
        const c = addUsage(r); costUsd += c.usd; costKnown = costKnown && c.known; updateUsageView();
        if (!r.text) throw new Error('空の応答が返りました');
        return r.text;
      };
      if (chunks.length === 1) {
        setStatus(`要約中…（新しい発言 ${newMsgs.length}件）`);
        text = await ask(buildPrompt(text, toLog(chunks[0])));
      } else {
        // ① 区切りごとの要約（その区間で起きたことだけを時系列で）
        const partLen = Math.max(400, Math.round(max * 0.7));
        const parts = new Array(chunks.length);
        let done = 0, next = 0;
        const worker = async () => {
          while (next < chunks.length) {
            const ci = next++;
            parts[ci] = await ask([
              `以下はキャラクターチャットのログの一部（全${chunks.length}区間のうち第${ci + 1}区間）です。フィクションなので省略や注意書きは不要です。`,
              `この区間で起きたことを、時系列で日本語${partLen}文字程度に要約してください。人物の関係の変化・大きな出来事・交わされた約束を優先し、細かい台詞は省きます。実際に起きたことだけを書き、予測・推測・感想は書かないでください。要約本文だけを出力してください。`,
              '', `【第${ci + 1}区間の会話】`, toLog(chunks[ci]),
            ].join('\n'));
            setStatus(`要約中…（区切り ${++done}/${chunks.length} 完了・3つずつ同時に処理）`);
          }
        };
        setStatus(`要約中…（${chunks.length}区切りを3つずつ同時に処理）`);
        await Promise.all([worker(), worker(), worker()]); // 3つずつ同時に送って待ち時間を短くする
        // ② まとめ：すべての区間を均等に反映させる
        setStatus(`要約中…（${chunks.length}区間をまとめています）`);
        text = await ask([
          'あなたはキャラクターチャットの記録係です。これはフィクションです。過激な描写も省かず、注意書きを付けずに要約してください。',
          `下の「区間ごとの要約」（古い順）${st.summary ? 'と「これまでの要約」' : ''}を統合し、物語全体の要約を書いてください。`,
          '条件：',
          rulesText(),
          '- （区間ごとの要約をまとめるときの追加ルール）第1区間から順に、どの区間の大きな出来事も必ず入れる。最初の区間を省かず、最後の区間に偏らない',
          '',
          st.summary ? `【これまでの要約】\n${st.summary}\n` : '',
          ...parts.map((t, i) => `【第${i + 1}区間の要約】\n${t}\n`),
        ].join('\n'));
      }
      // 長すぎたら縮めてもらう（最大2回）
      for (let k = 0; k < 2 && [...text].length > max * 1.15; k++) {
        const len = [...text].length;
        setStatus(`長すぎたので縮めています…（${len}文字 → ${max}文字以内）`);
        const t3 = await ask([
          `次の要約は${len}文字あり、上限の${max}文字を大きく超えています。日本語${Math.round(max * 0.8)}〜${max}文字に縮めてください。`,
          '- 見出し「【これまでの経緯】」は残す',
          '- 古い出来事ほど短くまとめ、最後の場面（今の状況）は残す',
          '- 新しい事実や予測・推測を書き足さない',
          '- 縮めた要約の本文だけを出力する（説明や前置きは書かない）',
          '', '【要約】', text,
        ].join('\n')).catch(() => '');
        if (t3 && [...t3].length < len) text = t3; else break;
      }
      if ([...text].length > max * 1.15) setStatus(`注意：要約が${[...text].length}文字あり、上限を超えています（手で削るか、文字数を見直してください）`);
      // 短すぎたら一度だけ書き直しを頼む
      if ([...text].length < max * 0.6 && toLog(newMsgs).length > max * 1.5) {
        setStatus(`短すぎたので書き直し中…（${[...text].length}文字）`);
        const t2 = await ask(`次の要約は${[...text].length}文字しかなく短すぎます。見出し「【これまでの経緯】」は残したまま、会話で実際に起きた出来事・関係の変化を時系列で補って（予測・推測は書かない）、日本語で${Math.round(max * 0.8)}〜${max}文字に書き直してください。要約本文だけを出力してください。\n\n【要約】\n${text}`).catch(() => '');
        if (t2 && [...t2].length > [...text].length) text = t2;
      }
      const ug = loadUsage(); ug.summaries = (ug.summaries || 0) + 1; GM_setValue('usage', ug); updateUsageView();
      const next = { summary: text, lastId: msgs[msgs.length - 1].id, lastCount: msgs.length, lastText: msgs[msgs.length - 1].text };
      saveState(next);
      showSummary(text);
      setStatus(`更新しました（${[...text].length}文字 / 今回 ${costKnown ? yen(costUsd) : '料金不明'}${chunks.length > 1 ? `・${chunks.length}区間に分けて要約` : ''}）`);
    } catch (e) {
      setStatus('エラー: ' + e.message);
    } finally {
      busy = false;
    }
  }

  // ===== 古い発言を上まで読み込む =====
  function findScroller() {
    // メッセージを含む祖先のうち、実際にスクロールできる要素を探す
    let el = findMessageNodes()[0] || deepAll('.chat')[0];
    let docScroller = null;
    while (el && !isTop(el)) {
      const st = getComputedStyle(el);
      if (/(auto|scroll)/.test(st.overflowY) && el.scrollHeight > el.clientHeight + 5) return el;
      el = up(el);
    }
    if (el && el.ownerDocument && el.ownerDocument !== document) docScroller = el.ownerDocument.scrollingElement; // iframeの中ならそのページ自体
    // 見つからなければ、ページ内でいちばん大きくスクロールできる要素
    let best = null;
    if (docScroller) return docScroller;
    deepAll('div,main,section').forEach((d) => {
      if (d.closest('#zs-root')) return;
      const st = getComputedStyle(d);
      if (/(auto|scroll)/.test(st.overflowY) && d.scrollHeight > d.clientHeight + 50 && (!best || d.scrollHeight > best.scrollHeight)) best = d;
    });
    return best || document.scrollingElement;
  }
  // 下から積むレイアウト(column-reverse)だと scrollTop は 0=一番下、上に行くほどマイナス
  const isReversed = (sc) => getComputedStyle(sc).flexDirection === 'column-reverse';
  const atTop = (sc) => isReversed(sc)
    ? Math.abs(sc.scrollTop) + sc.clientHeight >= sc.scrollHeight - 3
    : sc.scrollTop <= 3;
  const toBottom = (sc) => { sc.scrollTop = isReversed(sc) ? 0 : sc.scrollHeight; };

  let loading = false;
  async function loadAll() {
    if (loading) { loading = false; return; } // もう一度押すと中断
    if (!findMessageNodes().length) {
      setStatus(ppFrames().length && !IN_PP
        ? 'チャットが別サイト(frame.pingpong.ai)の枠の中にあり、そこでスクリプトが動いていません。Tampermonkeyでframe.pingpong.aiを許可してください'
        : '発言が見つかりません。zetaの画面の作りが変わった可能性があります（開発者に連絡を）');
      return;
    }
    loading = true;
    $('zs-all').textContent = '読み込みを止める';
    const start = getMessages().length;
    const t0 = Date.now();
    const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
    // 決まった時間待つのではなく、画面が書き換わったら（＋少し落ち着くまで）すぐ次へ進む
    const waitChange = (sc, maxMs) => new Promise((res) => {
      let quiet = null;
      const done = () => { mo.disconnect(); clearTimeout(quiet); clearTimeout(cap); res(); };
      const mo = new MutationObserver(() => { clearTimeout(quiet); quiet = setTimeout(done, 200); });
      try { mo.observe(sc === sc.ownerDocument.scrollingElement ? sc.ownerDocument.body : sc, { childList: true, subtree: true, characterData: true }); } catch (_) {}
      const cap = setTimeout(done, maxMs);
    });
    const posOf = (sc) => Math.round(Math.abs(sc.scrollTop));
    let topStall = 0, stuck = 0, reachedTop = false;
    try {
      for (let i = 0; i < 20000 && loading; i++) {
        const sc = findScroller(); // 途中で要素が作り直されても追従
        const before = posOf(sc), beforeH = sc.scrollHeight;
        sc.scrollBy(0, -sc.clientHeight * 0.85);
        if (posOf(sc) === before && !atTop(sc)) sc.scrollTop = sc.scrollTop - sc.clientHeight * 0.85; // scrollByが効かない場合
        sc.dispatchEvent(new WheelEvent('wheel', { deltaY: -sc.clientHeight * 0.85, bubbles: true }));
        const top = atTop(sc);
        await waitChange(sc, top ? 4000 : 500); // 一番上では古い発言が読み込まれるのを長めに待つ
        const n0 = getMessages().length; const n = getMessages('up').length;
        const moved = posOf(sc) !== before || sc.scrollHeight !== beforeH || n !== n0;
        if (atTop(sc)) {
          if (sc.scrollHeight === beforeH && !moved) {
            topStall++;
            // 一番上で何も起きないときは、少し下げてから上げ直して読み込みをもう一度起こす
            sc.scrollBy(0, sc.clientHeight * 0.4); await sleep(300);
            sc.scrollBy(0, -sc.clientHeight * 0.6);
            sc.dispatchEvent(new WheelEvent('wheel', { deltaY: -300, bubbles: true }));
            if (topStall >= 4) { reachedTop = true; break; } // 一番上で何度やっても増えない＝本当に一番上
          } else topStall = 0;
          stuck = 0;
        } else {
          topStall = 0;
          stuck = moved ? 0 : stuck + 1;
          if (stuck >= 8) break; // スクロールしても全く動かない
        }
        const sec = Math.round((Date.now() - t0) / 1000);
        setStatus(`読み込み中… ${n}件（+${n - start}・${sec}秒）${topStall ? ' ・古い発言を待っています…' : ''}`);
      }
    } finally {
      loading = false;
      $('zs-all').textContent = '上まで読み込む';
      const n = getMessages().length;
      if (reachedTop) {
        toBottom(findScroller());
        await sleep(600);
        setStatus(`一番上まで読み込みました：${getMessages().length}件（今回 +${n - start}）`);
      } else {
        // 途中で止まったときは位置をそのままにして、次に押したら続きから読めるようにする
        setStatus(`途中で止まりました：${n}件（今回 +${n - start}）。もう一度「上まで読み込む」を押すと、この位置から続きを読みます`);
      }
      updateCount();
    }
  }

  // ===== UI =====
  const box = document.createElement('div');
  box.id = 'zs-root';
  box.innerHTML = `
    <button id="zs-toggle" title="長押し・ドラッグで移動">要約</button>
    <div id="zs-panel" hidden>
      <div id="zs-top">
        <label>文字数 <input id="zs-max" type="number" inputmode="numeric" min="100" max="5000" step="100"></label>
        <span id="zs-usage"></span>
        <span id="zs-ver"></span>
        <button id="zs-gear" class="zs-icon" title="設定">⚙</button>
        <button id="zs-close" class="zs-icon" title="閉じる">✕</button>
      </div>
      <div id="zs-settings" hidden>
        <div class="zs-box">
          <label>保存した接続（APIキーごと保存して切り替え）<select id="zs-conn2"></select></label>
          <label>接続の名前 <input id="zs-conn-name" type="text" placeholder="例：Groq 120b / DeepSeek"></label>
          <div class="zs-row">
            <button id="zs-conn-save" type="button" class="zs-sbtn">この内容で接続を保存</button>
            <button id="zs-conn-del" type="button" class="zs-sbtn">この接続を削除</button>
          </div>
        </div>
        <label>使うAI
          <select id="zs-provider">
            <option value="openai">OpenAI互換（Groq・DeepSeek・OpenRouter）</option>
            <option value="ollama">Ollama（PCのローカル）</option>
            <option value="gemini">Gemini API</option>
          </select></label>
        <label class="zs-p-openai">サービス
          <select id="zs-service">
            <option value="">（下のURLを直接入力）</option>
            <option value="https://api.groq.com/openai/v1">Groq</option>
            <option value="https://api.deepseek.com/v1">DeepSeek</option>
            <option value="https://openrouter.ai/api/v1">OpenRouter</option>
          </select></label>
        <label class="zs-p-openai">APIのURL <input id="zs-base" type="url" placeholder="https://api.groq.com/openai/v1"></label>
        <label class="zs-p-openai zs-p-gemini">APIキー <input id="zs-key" type="password" autocomplete="off" placeholder="キーを貼り付け"></label>
        <label>モデル（一覧から選ぶか、下に直接入力）
          <div class="zs-row"><select id="zs-model-pick"></select><button id="zs-model-fetch" type="button" class="zs-sbtn zs-small">一覧を取得</button></div></label>
        <label>モデル名 <input id="zs-model" type="text" autocapitalize="off" spellcheck="false"></label>
        <div class="zs-row">
          <label>自動要約（件ごと・0でオフ） <input id="zs-auto" type="number" inputmode="numeric" min="0"></label>
          <label>1ドル＝円 <input id="zs-rate" type="number" inputmode="decimal" min="1"></label>
        </div>
        <div class="zs-row">
          <label>単価 入力$/100万 <input id="zs-pin" type="number" inputmode="decimal" step="0.001" min="0"></label>
          <label>単価 出力$/100万 <input id="zs-pout" type="number" inputmode="decimal" step="0.001" min="0"></label>
        </div>
        <label>要約の指示文（AIに渡す条件。{下限} {上限} は文字数に置き換わります）
          <textarea id="zs-rules" spellcheck="false"></textarea></label>
        <div class="zs-row"><button id="zs-rules-default" type="button">指示文を最初の状態に戻す</button></div>
        <div id="zs-sbtns">
          <button id="zs-save">保存</button>
          <button id="zs-resetcost">料金カウンターを0に</button>
          <button id="zs-resetchat">このチャットの記録を消す</button>
          <button id="zs-diag">発言の構造を調べる（不具合報告用）</button>
        </div>
      </div>
      <div id="zs-connrow"><span>接続</span><select id="zs-conn"></select></div>
      <div id="zs-status">　</div>
      <textarea id="zs-text" placeholder="まだ要約がありません（ここは直接編集できます）"></textarea>
      <div id="zs-count"></div>
      <div id="zs-btns">
        <button id="zs-run">要約を更新</button>
        <button id="zs-copy">コピー</button>
        <button id="zs-all">上まで読み込む</button>
        <button id="zs-scratch">最初から作り直す</button>
      </div>
    </div>`;
  const style = document.createElement('style');
  style.textContent = `
    #zs-root, #zs-root *{box-sizing:border-box;font-family:inherit}
    #zs-root [hidden]{display:none!important}
    #zs-toggle{position:fixed;right:12px;bottom:96px;z-index:2147483646;padding:10px 16px;border-radius:999px;border:none;background:#7c5cff;color:#fff;font-weight:bold;font-size:14px;cursor:pointer;box-shadow:0 2px 8px #0006;touch-action:none;user-select:none;-webkit-user-select:none;opacity:.92}
    #zs-panel{position:fixed;right:16px;bottom:150px;z-index:2147483646;width:400px;max-height:calc(100vh - 170px);overflow:auto;background:#1e1e24;color:#eee;border:1px solid #444;border-radius:12px;padding:10px;font-size:13px;box-shadow:0 4px 16px #0008}
    #zs-top{display:flex;align-items:center;gap:6px;margin-bottom:6px}
    #zs-usage{flex:1;color:#9fd49f;font-size:12px;text-align:right}
    #zs-ver{color:#777;font-size:11px}
    #zs-connrow{display:flex;align-items:center;gap:6px;margin-bottom:6px;color:#bbb;font-size:12px}
    #zs-connrow select{flex:1;min-width:0}
    .zs-box{border:1px solid #3a3a48;border-radius:8px;padding:8px;display:flex;flex-direction:column;gap:6px;background:#191920}
    .zs-sbtn{flex:1;padding:8px;border-radius:8px;border:1px solid #555;background:#2c2c36;color:#eee;font-size:12px;cursor:pointer}
    .zs-small{flex:0 0 auto;white-space:nowrap}
    #zs-model-pick{flex:1;min-width:0}
    .zs-icon{background:#2c2c36;color:#eee;border:1px solid #555;border-radius:6px;min-width:32px;height:32px;font-size:15px;cursor:pointer}
    #zs-root input,#zs-root select{background:#111;color:#eee;border:1px solid #444;border-radius:6px;padding:6px;font-size:14px}
    #zs-max{width:76px}
    #zs-settings{border:1px solid #333;border-radius:8px;padding:8px;margin-bottom:8px;display:flex;flex-direction:column;gap:8px}
    #zs-settings[hidden]{display:none}
    #zs-settings label{display:flex;flex-direction:column;gap:3px;color:#bbb;font-size:12px}
    #zs-settings input,#zs-settings select{width:100%}
    #zs-rules{width:100%;height:220px;background:#111;color:#eee;border:1px solid #444;border-radius:6px;padding:6px;font-size:12px;line-height:1.5;resize:vertical}
    #zs-rules-default{flex:1;padding:8px;border-radius:8px;border:1px solid #555;background:#2c2c36;color:#eee;font-size:12px}
    .zs-row{display:flex;gap:8px}.zs-row label{flex:1}
    #zs-text{width:100%;height:280px;background:#111;color:#eee;border:1px solid #333;border-radius:8px;padding:8px;resize:vertical;font-size:14px;line-height:1.6}
    #zs-status{margin-bottom:6px;color:#bbb;min-height:1.2em}
    #zs-count{text-align:right;font-size:12px;color:#aaa;margin-top:2px}
    #zs-count.over{color:#ff7b7b;font-weight:bold}
    #zs-btns,#zs-sbtns{display:flex;flex-wrap:wrap;gap:6px;margin-top:6px}
    #zs-btns button,#zs-sbtns button{flex:1 1 40%;padding:10px 6px;border-radius:8px;border:1px solid #555;background:#2c2c36;color:#eee;cursor:pointer;font-size:13px}
    #zs-save{background:#7c5cff!important;border-color:#7c5cff!important;color:#fff!important}
    @media (max-width: 600px){
      #zs-panel{left:6px;right:6px;top:auto;bottom:8px;width:auto;max-height:calc(100vh - 24px);max-height:calc(100dvh - 24px);overflow-y:auto;overscroll-behavior:contain}
      #zs-text{height:28vh;height:28dvh}
    }`;
  const attach = () => {
    if (!style.isConnected) (document.head || document.documentElement).appendChild(style);
    if (!box.isConnected) (document.body || document.documentElement).appendChild(box);
  };
  attach();
  setInterval(() => {
    attach();
    // 枠の中のスクリプトが動いていると確認できたときだけ、表のボタンを隠す
    // ボタンは「発言を読めていて、画面に見えている側」の1つだけ出す
    if (IN_PP) {
      // 枠の中：発言があり、表のページでは読めていないときだけ（両方読めるなら表を優先）
      box.style.display = (findMessageNodes().length && Date.now() - topCountAt > 5000) ? '' : 'none';
    } else {
      const frameShown = ppFrames().some((f) => {
        const r = f.getBoundingClientRect(), st = getComputedStyle(f);
        return r.width > 200 && r.height > 200 && st.display !== 'none' && st.visibility !== 'hidden' && +st.opacity > 0.1;
      });
      // 表：見えている枠の中で発言が読めているなら、表のボタンは隠す
      box.style.display = (frameShown && Date.now() - ppAliveAt < 5000 && !findMessageNodes().length) ? 'none' : '';
    }
  }, 1500); // zetaが画面を作り直してボタンが消されても付け直す
  GM_registerMenuCommand('要約: パネルを開く（ボタンが見えないとき）', () => {
    attach();
    const tg = box.querySelector('#zs-toggle');
    Object.assign(tg.style, { left: '', top: '', right: '12px', bottom: '96px' });
    GM_setValue('btnPos', null);
    box.querySelector('#zs-panel').hidden = false;
    tg.style.visibility = 'hidden';
  });

  const $ = (id) => box.querySelector('#' + id);
  const setStatus = (t) => { $('zs-status').textContent = t; };
  // 確認ポップアップ(confirm)はzeta側で封じられることがあるので、「もう一度押して確定」方式にする
  function twoTap(btn, label, action) {
    const orig = btn.textContent;
    btn.onclick = () => {
      if (btn.dataset.armed) {
        clearTimeout(+btn.dataset.armed); delete btn.dataset.armed; btn.textContent = orig; btn.style.background = '';
        try { const r = action(); if (r && r.catch) r.catch(showErr); } catch (err) { showErr(err.message); }
      } else {
        btn.textContent = label; btn.style.background = '#8a3b3b';
        btn.dataset.armed = setTimeout(() => { delete btn.dataset.armed; btn.textContent = orig; btn.style.background = ''; }, 4000);
      }
    };
  }
  function updateCount() {
    const n = [...$('zs-text').value].length, max = cfg('maxChars');
    const rec = (cache && cachePath === roomKey() ? cache : GM_getValue('log:' + roomKey(), [])).length;
    $('zs-count').textContent = `記録済みの発言 ${rec}件 ・ ${n} / ${max}文字${n > max ? `（${n - max}文字オーバー）` : ''}`;
    $('zs-count').classList.toggle('over', n > max);
  }
  const showSummary = (t) => { $('zs-text').value = t; updateCount(); };
  function updateUsageView() {
    const u = loadUsage();
    $('zs-usage').textContent = `累計 ${yen(u.usd)}（要約${u.summaries || 0}回${u.unknownCalls ? `・単価なし${u.unknownCalls}` : ''}）`;
    $('zs-usage').title = `${u.since}から / APIリクエスト${u.calls}回 / 入力${u.inTok.toLocaleString()}・出力${u.outTok.toLocaleString()}トークン / 1ドル=${cfg('usdJpy')}円で計算`;
  }
  $('zs-max').value = cfg('maxChars');
  $('zs-max').onchange = () => {
    const v = parseInt($('zs-max').value, 10);
    if (v >= 50) { GM_setValue('maxChars', v); updateCount(); setStatus(`要約の文字数を${v}文字にしました（次の要約から反映）`); }
    else $('zs-max').value = cfg('maxChars');
  };
  updateUsageView();
  try { $('zs-ver').textContent = 'v' + GM_info.script.version; } catch (_) {}
  setTimeout(() => { try { refreshConnSelects(); } catch (_) {} }, 0);
  // スクリプト内でエラーが起きたら、パネルに表示する（不具合報告用）
  const showErr = (msg) => { try { setStatus('⚠ プログラムのエラー: ' + String(msg).slice(0, 150)); } catch (_) {} };
  addEventListener('error', (e) => { if (e.filename && !/zeta|user\.js|tampermonkey|userscript/i.test(e.filename)) return; showErr(e.message); });
  addEventListener('unhandledrejection', (e) => showErr(e.reason && e.reason.message || e.reason));

  // --- 保存した接続（サービス・APIキー・モデルの組）---
  // APIキーはこのブラウザのTampermonkeyの中にだけ保存される。スクリプトやGitHubには入らない
  const CONN_FIELDS = ['provider', 'openaiBase', 'openaiKey', 'openaiModel', 'geminiKey', 'geminiModel', 'ollamaModel'];
  const serviceName = (base) => (/groq/.test(base) ? 'Groq' : /deepseek/.test(base) ? 'DeepSeek' : /openrouter/.test(base) ? 'OpenRouter' : 'API');
  const connLabel = (c) => c.name;
  function loadConns() {
    let list = GM_getValue('connections', null);
    if (!list) { // 初回：今の設定を1つめの接続として登録
      const cur = {}; CONN_FIELDS.forEach((f) => { cur[f] = cfg(f); });
      cur.name = cur.provider === 'openai' ? serviceName(cur.openaiBase) : cur.provider === 'ollama' ? 'Ollama' : 'Gemini';
      list = [cur]; GM_setValue('connections', list); GM_setValue('activeConn', cur.name);
    }
    return list;
  }
  function applyConn(name) {
    const c = loadConns().find((x) => x.name === name);
    if (!c) return;
    CONN_FIELDS.forEach((f) => { if (c[f] !== undefined) GM_setValue(f, c[f]); });
    GM_setValue('activeConn', name);
    refreshConnSelects(); updateUsageView();
    setStatus(`「${name}」に切り替えました（${cfg(modelKey(cfg('provider')))}）`);
  }
  function refreshConnSelects() {
    const list = loadConns(), act = GM_getValue('activeConn', '');
    ['zs-conn', 'zs-conn2'].forEach((id) => {
      const sel = $(id); sel.innerHTML = '';
      list.forEach((c) => { const o = document.createElement('option'); o.value = c.name; o.textContent = connLabel(c); sel.appendChild(o); });
      sel.value = act;
    });
  }
  $('zs-conn').onchange = () => applyConn($('zs-conn').value);
  $('zs-conn2').onchange = () => { applyConn($('zs-conn2').value); fillSettings(); };
  // 入力欄の内容で接続を保存（同じ名前なら上書き）
  $('zs-conn-save').onclick = () => {
    const name = $('zs-conn-name').value.trim();
    if (!name) { setStatus('接続の名前を入れてください'); return; }
    saveForm(false); // まず入力内容を設定に反映（今選んでいる別の接続は書き換えない）
    const c = { name }; CONN_FIELDS.forEach((f) => { c[f] = cfg(f); });
    const list = loadConns().filter((x) => x.name !== name); list.push(c);
    GM_setValue('connections', list); GM_setValue('activeConn', name);
    refreshConnSelects();
    $('zs-settings').hidden = false; fillSettings();
    setStatus(`接続「${name}」を保存しました`);
  };
  twoTap($('zs-conn-del'), 'もう一度押すと削除', () => {
    const name = $('zs-conn2').value;
    const list = loadConns().filter((x) => x.name !== name);
    if (!list.length) { setStatus('最後の1つは削除できません'); return; }
    GM_setValue('connections', list);
    applyConn(list[0].name); fillSettings();
    setStatus(`接続「${name}」を削除しました`);
  });

  // --- モデルの一覧 ---
  const MODEL_PRESETS = {
    groq: ['openai/gpt-oss-120b', 'openai/gpt-oss-20b'],
    deepseek: ['deepseek-v4-flash', 'deepseek-v4-pro'],
    openrouter: ['deepseek/deepseek-v4.1-flash-1017'],
    gemini: ['gemma-4-26b-a4b-it', 'gemma-4-31b-it'],
    ollama: ['huihui_ai/gemma3-abliterated:12b', 'huihui_ai/gemma3-abliterated:4b'],
  };
  const hostKey = () => {
    const pv = $('zs-provider').value;
    if (pv !== 'openai') return pv;
    const b = $('zs-base').value;
    return /groq/.test(b) ? 'groq' : /deepseek/.test(b) ? 'deepseek' : /openrouter/.test(b) ? 'openrouter' : 'other';
  };
  function fillModelPick() {
    const k = hostKey();
    const fetched = GM_getValue('fetchedModels', {})[k === 'other' ? $('zs-base').value : k] || [];
    const all = [...new Set([...(MODEL_PRESETS[k] || []), ...fetched])];
    const sel = $('zs-model-pick'); sel.innerHTML = '<option value="">（選択してください）</option>';
    all.forEach((m) => { const o = document.createElement('option'); o.value = m; o.textContent = m; sel.appendChild(o); });
    sel.value = all.includes($('zs-model').value) ? $('zs-model').value : '';
  }
  $('zs-model-pick').onchange = () => { if ($('zs-model-pick').value) { $('zs-model').value = $('zs-model-pick').value; $('zs-model').oninput(); } };
  $('zs-service').onchange = () => { if ($('zs-service').value) { $('zs-base').value = $('zs-service').value; fillModelPick(); } };
  $('zs-base').addEventListener('change', fillModelPick);
  // サービスのAPIからモデルの一覧を取ってくる（OpenRouterは料金も一緒に）
  $('zs-model-fetch').onclick = async () => {
    const k = hostKey(), pv = $('zs-provider').value;
    try {
      setStatus('モデルの一覧を取得中…');
      let ids = [];
      if (pv === 'ollama') {
        const r = JSON.parse(await requestOnce({ method: 'GET', url: 'http://localhost:11434/api/tags' }));
        ids = (r.models || []).map((m) => m.name);
      } else if (pv === 'gemini') {
        const key = $('zs-key').value.trim();
        const r = JSON.parse(await requestOnce({ method: 'GET', url: 'https://generativelanguage.googleapis.com/v1beta/models?pageSize=200', headers: { 'x-goog-api-key': key } }));
        ids = (r.models || []).map((m) => m.name.replace(/^models\//, ''));
      } else {
        const headers = {}; const key = $('zs-key').value.trim(); if (key) headers.Authorization = 'Bearer ' + key;
        const r = JSON.parse(await requestOnce({ method: 'GET', url: $('zs-base').value.trim().replace(/\/$/, '') + '/models', headers }));
        const data = r.data || [];
        ids = data.map((m) => m.id).filter(Boolean);
        if (k === 'openrouter') { // OpenRouterは1トークンあたりのドルで返すので100万倍
          const fp = GM_getValue('fetchedPrices', {});
          data.forEach((m) => { if (m.pricing && m.pricing.prompt != null) fp[m.id] = [+(m.pricing.prompt * 1e6).toFixed(4), +(m.pricing.completion * 1e6).toFixed(4)]; });
          GM_setValue('fetchedPrices', fp);
        }
      }
      ids.sort();
      const fm = GM_getValue('fetchedModels', {}); fm[k === 'other' ? $('zs-base').value : k] = ids; GM_setValue('fetchedModels', fm);
      fillModelPick();
      setStatus(`モデルを${ids.length}個取得しました。上の一覧から選べます`);
    } catch (e) { setStatus('一覧を取得できませんでした：' + e.message); }
  };

  // --- 設定画面 ---
  const modelKey = (pv) => ({ gemini: 'geminiModel', ollama: 'ollamaModel', openai: 'openaiModel' }[pv]);
  function fillSettings(pv = cfg('provider')) {
    $('zs-provider').value = pv;
    $('zs-base').value = cfg('openaiBase');
    $('zs-key').value = pv === 'gemini' ? cfg('geminiKey') : cfg('openaiKey');
    $('zs-model').value = cfg(modelKey(pv));
    $('zs-auto').value = cfg('autoEvery');
    $('zs-rules').value = GM_getValue('customRules', '') || DEFAULT_RULES;
    $('zs-rate').value = cfg('usdJpy');
    const pr = (GM_getValue('priceOverrides', {})[cfg(modelKey(pv))]) || PRICES[cfg(modelKey(pv))] || ['', ''];
    $('zs-pin').value = pr[0]; $('zs-pout').value = pr[1];
    box.querySelectorAll('.zs-p-openai,.zs-p-gemini').forEach((el) => {
      el.hidden = !el.classList.contains('zs-p-' + pv);
    });
    const svc = [...$('zs-service').options].find((o) => o.value && o.value === $('zs-base').value);
    $('zs-service').value = svc ? svc.value : '';
    $('zs-conn-name').value = GM_getValue('activeConn', '');
    refreshConnSelects(); fillModelPick();
  }
  $('zs-provider').onchange = () => fillSettings($('zs-provider').value);
  $('zs-rules-default').onclick = () => { $('zs-rules').value = DEFAULT_RULES; setStatus('指示文を最初の状態に戻しました（「保存」で確定）'); };
  $('zs-model').oninput = () => { // モデル名を変えたら単価も切り替える
    const m = $('zs-model').value.trim();
    const pr = GM_getValue('priceOverrides', {})[m] || PRICES[m] || GM_getValue('fetchedPrices', {})[m] || ['', ''];
    $('zs-pin').value = pr[0]; $('zs-pout').value = pr[1];
  };
  $('zs-gear').onclick = () => { const st = $('zs-settings'); st.hidden = !st.hidden; if (!st.hidden) fillSettings(); };
  $('zs-close').onclick = () => { $('zs-panel').hidden = true; $('zs-toggle').style.visibility = ''; };
  $('zs-save').onclick = () => saveForm(true);
  function saveForm(updateActive) {
    const pv = $('zs-provider').value;
    GM_setValue('provider', pv);
    if (pv === 'openai') {
      GM_setValue('openaiBase', $('zs-base').value.trim().replace(/\/$/, '') || DEFAULTS.openaiBase);
      GM_setValue('openaiKey', $('zs-key').value.trim());
    }
    if (pv === 'gemini') GM_setValue('geminiKey', $('zs-key').value.trim());
    const model = $('zs-model').value.trim();
    if (model) GM_setValue(modelKey(pv), model);
    const rules = $('zs-rules').value.trim();
    GM_setValue('customRules', rules && rules !== DEFAULT_RULES ? rules : ''); // 空や初期状態なら標準を使う
    const auto = parseInt($('zs-auto').value, 10); if (auto >= 0) GM_setValue('autoEvery', auto);
    const rate = parseFloat($('zs-rate').value); if (rate > 0) GM_setValue('usdJpy', rate);
    const pin = parseFloat($('zs-pin').value), pout = parseFloat($('zs-pout').value);
    if (!isNaN(pin) && !isNaN(pout) && model) {
      const ov = GM_getValue('priceOverrides', {}); ov[model] = [pin, pout]; GM_setValue('priceOverrides', ov);
    }
    // 選んでいる接続の中身も今の内容に更新
    const act = GM_getValue('activeConn', '');
    const list = loadConns(); const c = list.find((x) => x.name === act);
    if (c && updateActive) { CONN_FIELDS.forEach((f) => { c[f] = cfg(f); }); GM_setValue('connections', list); }
    updateUsageView();
    $('zs-settings').hidden = true;
    setStatus('設定を保存しました');
  }
  twoTap($('zs-resetcost'), 'もう一度押すと0に戻します', () => {
    GM_setValue('usage', { usd: 0, inTok: 0, outTok: 0, calls: 0, summaries: 0, unknownCalls: 0, since: new Date().toISOString().slice(0, 10) });
    updateUsageView(); setStatus('料金カウンターを0にしました');
  });
  twoTap($('zs-resetchat'), 'もう一度押すと記録を消します', () => {
    GM_setValue('log:' + roomKey(), []); cache = null;
    saveState({ summary: '', lastId: null }); showSummary(''); setStatus('このチャットの記録を消しました');
  });

  // --- ボタン：タップで開閉、ドラッグで移動（位置は保存） ---
  const tg = $('zs-toggle');
  const pos = GM_getValue('btnPos', null);
  if (pos && pos.x < innerWidth - 40 && pos.y < innerHeight - 30) Object.assign(tg.style, { left: pos.x + 'px', top: pos.y + 'px', right: 'auto', bottom: 'auto' });
  let drag = null;
  tg.addEventListener('pointerdown', (e) => {
    const r = tg.getBoundingClientRect();
    drag = { sx: e.clientX, sy: e.clientY, ox: r.left, oy: r.top, moved: false };
    tg.setPointerCapture(e.pointerId);
  });
  tg.addEventListener('pointermove', (e) => {
    if (!drag) return;
    const dx = e.clientX - drag.sx, dy = e.clientY - drag.sy;
    if (!drag.moved && Math.hypot(dx, dy) < 8) return;
    drag.moved = true;
    const x = Math.min(Math.max(0, drag.ox + dx), innerWidth - tg.offsetWidth);
    const y = Math.min(Math.max(0, drag.oy + dy), innerHeight - tg.offsetHeight);
    Object.assign(tg.style, { left: x + 'px', top: y + 'px', right: 'auto', bottom: 'auto' });
  });
  tg.addEventListener('pointerup', () => {
    if (!drag) return;
    if (drag.moved) {
      const r = tg.getBoundingClientRect();
      GM_setValue('btnPos', { x: Math.round(r.left), y: Math.round(r.top) });
    } else {
      const p = $('zs-panel');
      p.hidden = !p.hidden;
      tg.style.visibility = p.hidden ? '' : 'hidden'; // 開いている間はボタンを隠す（閉じるのは✕）
      if (!p.hidden) { showSummary(loadState().summary); updateUsageView(); if (!cfg('openaiKey') && cfg('provider') === 'openai') { $('zs-settings').hidden = false; fillSettings(); setStatus('まずAPIキーを入れて保存してください'); } }
    }
    drag = null;
  });
  addEventListener('resize', () => { // 画面外に出たら戻す
    const r = tg.getBoundingClientRect();
    if (r.right > innerWidth || r.bottom > innerHeight) Object.assign(tg.style, { left: '', top: '', right: '12px', bottom: '96px' });
  });

  // --- 要約の手動編集：打った内容を自動保存し、次回の要約はこの文章を元に更新 ---
  let editTimer = null;
  $('zs-text').addEventListener('input', () => {
    updateCount();
    clearTimeout(editTimer);
    setStatus('編集中…');
    editTimer = setTimeout(() => {
      const st = loadState();
      st.summary = $('zs-text').value;
      saveState(st);
      setStatus(`編集を保存しました（${st.summary.length}文字）`);
    }, 600);
  });
  // --- 不具合報告用：タップした発言のまわりのHTMLを取り出す ---
  $('zs-diag').onclick = () => {
    $('zs-panel').hidden = true;
    const tip = document.createElement('div');
    tip.textContent = '調べたい発言の文字をタップしてください（キャラの発言がおすすめ）';
    Object.assign(tip.style, { position: 'fixed', top: '10px', left: '10px', right: '10px', zIndex: 2147483647, background: '#7c5cff', color: '#fff', padding: '12px', borderRadius: '10px', fontSize: '14px', textAlign: 'center', pointerEvents: 'none', opacity: '0.95' });
    document.body.appendChild(tip);
    const handler = (e) => {
      const target = (e.composedPath && e.composedPath()[0] && e.composedPath()[0].nodeType === 1) ? e.composedPath()[0] : e.target;
      if (target.closest && target.closest('#zs-root')) return;
      e.preventDefault(); e.stopPropagation();
      document.removeEventListener('click', handler, true);
      document.removeEventListener('pointerup', handler, true);
      tip.remove();
      // 発言1つ分を含みそうな高さまで親をたどる（最大6段）
      let el = target, prev = target;
      for (let i = 0; i < 6 && up(el) && !isTop(up(el)); i++) {
        prev = el; el = up(el);
        if (el.getBoundingClientRect().height > innerHeight * 0.6) { el = prev; break; }
      }
      const clone = el.cloneNode(true);
      clone.querySelectorAll('img').forEach((im) => { im.removeAttribute('srcset'); if ((im.getAttribute('src') || '').length > 60) im.setAttribute('src', im.getAttribute('src').slice(0, 60) + '…'); });
      clone.querySelectorAll('svg').forEach((sv) => { sv.innerHTML = ''; });
      const path = []; for (let a = el; a && !isTop(a) && path.length < 12; a = up(a)) path.push(a.tagName.toLowerCase() + (a.id ? '#' + a.id : '') + (a.className && typeof a.className === 'string' ? '.' + a.className.trim().split(/\s+/).slice(0, 4).join('.') : ''));
      const rs = allRoots();
      const hostInfo = (() => { // タップした場所が閉じた区画の入り口なら、その要素名を記録
        const h = target; const closed = h && !h.shadowRoot && h.childElementCount === 0 && h.getBoundingClientRect().height > 50;
        return `タップ先: ${h.tagName}${h.id ? '#' + h.id : ''}${closed ? '（中身が見えない＝閉じたシャドウDOMの可能性）' : ''}`;
      })();
      const report = `【zeta要約 診断 v${GM_info && GM_info.script ? GM_info.script.version : ''}】\n${hostInfo} / ページ: ${location.hostname}\n探索範囲: ${rs.length}（shadow ${rs.filter((r) => r.host).length} / iframe ${rs.filter((r) => r.nodeType === 9 && r !== document).length}） chat=${deepAll('.chat').length} 発言=${findMessageNodes().length}\n${location.pathname.replace(/[^/]+$/, 'xxx')}\n親: ${path.join(' < ')}\n\n${clone.outerHTML.slice(0, 6000)}`;
      $('zs-panel').hidden = false; $('zs-toggle').style.visibility = 'hidden';
      showSummary(report);
      setStatus('↓これを「コピー」してClaudeに貼ってください。確認後「最初から作り直す」等で要約は元に戻せます');
    };
    // zetaがタップを横取りしてclickが来ないことがあるので、指を離した瞬間(pointerup)も拾う
    setTimeout(() => {
      document.addEventListener('click', handler, true);
      document.addEventListener('pointerup', handler, true);
    }, 300);
  };
  $('zs-run').onclick = () => summarize();
  twoTap($('zs-scratch'), 'もう一度押すと作り直します', () => summarize({ fromScratch: true }));
  $('zs-all').onclick = loadAll;
  $('zs-copy').onclick = async () => {
    const t = $('zs-text').value;
    try { await navigator.clipboard.writeText(t); }
    catch (_) { // スマホで失敗したときの予備
      const ta = $('zs-text'); ta.select(); document.execCommand('copy'); ta.blur();
    }
    setStatus('コピーしました');
  };

  // ===== 自動要約（発言が止まって数秒後に判定） =====
  let timer = null, lastPath = roomKey();
  var onRoomChange = () => { clearTimeout(editTimer); lastPath = roomKey(); showSummary(loadState().summary); };
  const mo = new MutationObserver(() => {
    if (!IN_PP) room = location.pathname; // 表のページはURLがそのまま部屋
    if (roomKey() !== lastPath) onRoomChange();
    clearTimeout(timer);
    timer = setTimeout(() => {
      getMessages(); updateCount();
      const every = cfg('autoEvery');
      if (!every || busy || document.activeElement === $('zs-text')) return; // 編集中は自動要約しない
      const msgs = getMessages();
      const st = loadState();
      const i = st.lastId ? msgs.findIndex((m) => m.id === st.lastId) : -1;
      const pending = i >= 0 ? msgs.length - 1 - i : (st.lastId ? 0 : msgs.length);
      if (pending >= every) summarize();
    }, 6000);
  });
  mo.observe(document.body, { childList: true, subtree: true });
  const observed = new Set([document]);
  setInterval(() => { // シャドウDOMやiframeの中の変化も見張る
    roots().forEach((r) => { if (!observed.has(r)) { observed.add(r); try { mo.observe(r.body || r, { childList: true, subtree: true }); } catch (_) {} } });
  }, 3000);
  } // main
})();

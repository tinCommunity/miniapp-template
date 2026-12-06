/*!
 * tin.js v1 — мост мини-приложения с tin.bar. https://tin.bar/tin/v1.js
 * Подключение: <script src="https://tin.bar/tin/v1.js"></script> → window.Tin
 * Протокол: @tin/contracts/miniapps (версия 1); типы и пример:
 * https://github.com/tinCommunity/miniapp-template (src/tin/tin.d.ts)
 * Вне tin.bar (сайт открыт сам по себе) методы отвечают ошибкой `not_in_tinbar`.
 */
(function () {
  'use strict';
  if (window.Tin) return;

  var VERSION = 1;
  var TAG = 'tinbar';
  var HELLO_WAIT_MS = 15000;
  var HELLO_EVERY_MS = 500;
  var CALL_TIMEOUT_MS = 30000;
  // ответа на эти методы ждём сколько угодно: пользователь думает в окне tin.bar и кошелька
  var NO_TIMEOUT = { 'wallet.connect': 1, 'wallet.sendTransaction': 1 };

  // Хост — домен, с которого загружен этот файл (tin.bar, стенд); иначе — tin.bar.
  var script = document.currentScript;
  var host = 'https://tin.bar';
  try {
    if (script && script.src) host = new URL(script.src).origin;
  } catch (_e) {
    /* по умолчанию */
  }

  var framed = window.parent !== window;
  var port = null;
  var context = null;
  var nextId = 1;
  var pending = {};
  var listeners = {};
  var settle;
  var connected = new Promise(function (resolve) {
    settle = resolve;
  });

  function TinError(code, message) {
    var e = new Error(message || code);
    e.name = 'TinError';
    e.code = code;
    return e;
  }

  function onPort(e) {
    var m = e.data;
    if (!m || typeof m !== 'object') return;
    if (m.event) {
      if (m.event === 'walletChanged' && context) {
        context.user =
          m.data && m.data.wallet
            ? { wallet: m.data.wallet, maxMessages: m.data.maxMessages || 4 }
            : null;
        context.initData = (m.data && m.data.initData) || null;
      }
      if (m.event === 'themeChanged' && context && m.data)
        context.theme = { scheme: m.data.scheme };
      (listeners[m.event] || []).slice().forEach(function (fn) {
        try {
          fn(m.data);
        } catch (err) {
          setTimeout(function () {
            throw err;
          });
        }
      });
      return;
    }
    var p = pending[m.id];
    if (!p) return;
    delete pending[m.id];
    clearTimeout(p.timer);
    if (m.error) p.reject(TinError(m.error.code, m.error.message));
    else p.resolve(m.result);
  }

  function onWindow(e) {
    if (e.source !== window.parent || e.origin !== host) return;
    var d = e.data;
    if (!d || d[TAG] !== 'init' || !e.ports || !e.ports[0]) return;
    if (port) port.close();
    port = e.ports[0];
    port.onmessage = onPort;
    context = d.context || null;
    settle(true);
  }

  if (framed) {
    window.addEventListener('message', onWindow);
    var started = Date.now();
    var hello = function () {
      if (port) return;
      try {
        window.parent.postMessage({ tinbar: 'hello', v: VERSION }, host);
      } catch (_e) {
        /* родитель — не tin.bar: postMessage с чужим targetOrigin молча не доходит */
      }
      if (Date.now() - started < HELLO_WAIT_MS) setTimeout(hello, HELLO_EVERY_MS);
      else settle(false);
    };
    hello();
  } else {
    settle(false);
  }

  function call(method, params) {
    return connected.then(function (ok) {
      if (!ok) throw TinError('not_in_tinbar', 'Not opened inside tin.bar');
      return new Promise(function (resolve, reject) {
        var id = nextId++;
        var timer = NO_TIMEOUT[method]
          ? null
          : setTimeout(function () {
              delete pending[id];
              reject(TinError('timeout'));
            }, CALL_TIMEOUT_MS);
        pending[id] = { resolve: resolve, reject: reject, timer: timer };
        port.postMessage({ id: id, method: method, params: params });
      });
    });
  }

  // --- данные сети: открытое API tin.bar (/api/v1), прямой fetch — работает и вне tin.bar ---
  var API = host + '/api/v1';
  var HTTP_CODES = {
    400: 'bad_params',
    404: 'not_found',
    429: 'rate_limited',
    503: 'unavailable',
  };

  function api(path, query, method) {
    var q = [];
    Object.keys(query || {}).forEach(function (k) {
      var v = query[k];
      if (v === undefined || v === null || v === '') return;
      (Array.isArray(v) ? v : [v]).forEach(function (x) {
        q.push(encodeURIComponent(k) + '=' + encodeURIComponent(String(x)));
      });
    });
    var url = API + path + (q.length ? '?' + q.join('&') : '');
    // POST без тела — «простой» запрос: без предварительного OPTIONS
    return fetch(url, { method: method || 'GET', credentials: 'omit' }).then(
      function (res) {
        return res
          .json()
          .catch(function () {
            return null;
          })
          .then(function (body) {
            if (res.ok && body) return body;
            var e = (body && body.error) || {};
            throw TinError(HTTP_CODES[res.status] || 'internal', e.message || 'HTTP ' + res.status);
          });
      },
      function () {
        throw TinError('network', 'tin.bar is unreachable');
      },
    );
  }
  var seg = function (a) {
    return '/' + encodeURIComponent(String(a));
  };
  var page = function (o) {
    o = o || {};
    return { limit: o.limit, cursor: o.cursor };
  };
  function walletNfts(address, o) {
    var q = page(o);
    q.collection = o && o.collection;
    return api('/wallets' + seg(address) + '/nfts', q);
  }

  // --- TON: счёт и get-методы — склад tin.bar (/api/v1/ton: свои состояния и свой TVM, общий кэш).
  // tin.bar перегружен (429, 503) или недоступен — пауза 1, 2, 4, 8 с и снова, всего до 30 с.
  // Одинаковые запросы в полёте склеиваются, ответ живёт 3 с. Пришло событие `tonAccount` (счёт
  // изменился) — всё запомненное и запросы в полёте забываются: следующий вызов (например,
  // get-метод сразу после события) идёт за новым состоянием, а не берёт ответ старой версии.
  var TON_DEADLINE_MS = 30000;
  var TON_CACHE_MS = 3000;
  var RETRY = { rate_limited: 1, network: 1, unavailable: 1, internal: 1 };
  var tonInflight = {};
  var tonCache = {};
  var tonEpoch = 0;

  function forgetTon() {
    tonEpoch++;
    tonCache = {};
    tonInflight = {};
  }

  function delay(ms) {
    return new Promise(function (r) {
      setTimeout(r, ms);
    });
  }

  function tonCall(key, load) {
    var hit = tonCache[key];
    if (hit && Date.now() - hit.at < TON_CACHE_MS) return Promise.resolve(hit.v);
    if (tonInflight[key]) return tonInflight[key];
    var started = Date.now();
    var epoch = tonEpoch;
    function attempt(wait) {
      return load().catch(function (e) {
        if (!e || !RETRY[e.code] || Date.now() - started + wait > TON_DEADLINE_MS) throw e;
        return delay(wait).then(function () {
          return attempt(Math.min(wait * 2, 8000));
        });
      });
    }
    var p = attempt(1000).then(
      function (v) {
        // запрошено до события «счёт изменился» — ответ отдаём, но не запоминаем (он мог быть старым)
        if (epoch === tonEpoch) {
          delete tonInflight[key];
          tonCache[key] = { at: Date.now(), v: v };
        }
        return v;
      },
      function (e) {
        if (epoch === tonEpoch) delete tonInflight[key];
        throw e;
      },
    );
    tonInflight[key] = p;
    return p;
  }

  /** Аргумент get-метода: `{ type: 'num', value: 31 | '31' | '0x1f' | 31n }`, `cell`, `slice`. */
  function stackArg(a) {
    if (!a || (a.type !== 'num' && a.type !== 'cell' && a.type !== 'slice')) {
      throw TinError('bad_params', 'args: { type: num | cell | slice, value }');
    }
    var v = String(a.value);
    if (a.type === 'num' && !/^-?0x/i.test(v)) {
      var n = BigInt(v);
      v = (n < 0 ? '-0x' : '0x') + (n < 0 ? -n : n).toString(16);
    }
    return { type: a.type, value: v };
  }

  function account(address) {
    var a = String(address);
    return tonCall('a|' + a, function () {
      return api('/ton/accounts' + seg(a)).then(function (r) {
        return r.account;
      });
    });
  }

  function runGetMethod(address, method, args) {
    var a = String(address);
    var m = String(method);
    var stack;
    try {
      stack = (args || []).map(stackArg);
    } catch (e) {
      return Promise.reject(e);
    }
    var q = stack.map(function (x) {
      return x.type + ':' + x.value;
    });
    return tonCall('g|' + a + '|' + m + '|' + q.join(','), function () {
      return api('/ton/accounts' + seg(a) + '/methods' + seg(m), { arg: q });
    });
  }

  // --- слежение за счётом: tin.bar шлёт событие `tonAccount`, когда счёт изменился (новая
  // транзакция или счёта больше нет — например, NFT сожжён). Без опросов из приложения.
  var watchers = {};

  function onTonAccount(d) {
    forgetTon();
    var list = d && watchers[d.address];
    if (!list) return;
    list.slice().forEach(function (fn) {
      try {
        fn(d.account);
      } catch (err) {
        setTimeout(function () {
          throw err;
        });
      }
    });
  }

  /** Ответ — функция «перестать следить»; `fn` сразу получает состояние сейчас, дальше — изменения. */
  function watch(address, fn) {
    var a = String(address);
    if (typeof fn !== 'function') return Promise.reject(TinError('bad_params', 'fn expected'));
    return call('ton.watch', { address: a }).then(function (r) {
      var list = watchers[a] || (watchers[a] = []);
      list.push(fn);
      if (r && r.account) fn(r.account);
      var stopped = false;
      return function () {
        if (stopped) return;
        stopped = true;
        var l = watchers[a] || [];
        var i = l.indexOf(fn);
        if (i >= 0) l.splice(i, 1);
        if (!l.length) {
          delete watchers[a];
          call('ton.unwatch', { address: a }).catch(function () {});
        }
      };
    });
  }

  window.Tin = {
    version: VERSION,
    /** Открыт ли сайт во фрейме (возможно, tin.bar; точно — после `ready()`). */
    inTinBar: framed,
    /** Контекст из рукопожатия (кошелёк, язык, тема); null — до соединения или вне tin.bar. */
    get context() {
      return context;
    },
    /** Убрать заставку tin.bar. Ответ: true — внутри tin.bar, false — сам по себе. */
    ready: function () {
      return connected.then(function (ok) {
        if (!ok) return false;
        return call('ready').then(function () {
          return true;
        });
      });
    },
    getContext: function () {
      return call('getContext').then(function (c) {
        context = c;
        return c;
      });
    },
    close: function () {
      return call('close');
    },
    openLink: function (url) {
      return call('openLink', { url: String(url) });
    },
    wallet: {
      /** Вход кошельком на tin.bar (если не вошёл); ответ — { wallet: 'UQ…' }. */
      connect: function () {
        return call('wallet.connect');
      },
      /**
       * Перевод: { validUntil?, messages: [{ address, amount, payload?, stateInit? }] } (как у
       * TON Connect). Пользователь подтверждает в окне tin.bar и в кошельке. Ответ — { boc }.
       * Сообщений — не больше `context.user.maxMessages` (сколько подписывает кошелёк: v4 — 4,
       * W5 — до 32); больше — ошибка `unsupported`.
       */
      sendTransaction: function (tx) {
        return call('wallet.sendTransaction', tx);
      },
    },
    /**
     * Данные NFT (открытое API tin.bar, только чтение; без входа и вне tin.bar тоже). Списки —
     * `{ items, cursor }`: следующая страница — `{ cursor }`; `cursor: null` — последняя.
     */
    nft: {
      /** Перечитать NFT из сети сейчас (после своего перевода): `{ queued }`. */
      refresh: function (address) {
        return api('/nfts' + seg(address) + '/refresh', null, 'POST');
      },
      /** NFT по адресу (404 → `not_found`). */
      item: function (address) {
        return api('/nfts' + seg(address)).then(function (r) {
          return r.nft;
        });
      },
      /** Переводы NFT, новые сверху: `{ limit?, cursor? }` → `{ transfers, cursor }`. */
      history: function (address, o) {
        return api('/nfts' + seg(address) + '/history', page(o));
      },
      /** NFT кошелька: `{ collection?: адрес | адреса, limit?, cursor? }`. */
      ofWallet: walletNfts,
      /** NFT вошедшего на tin.bar (гость — `not_signed_in`, вне tin.bar — `not_in_tinbar`). */
      mine: function (o) {
        return connected.then(function (ok) {
          if (!ok) throw TinError('not_in_tinbar', 'Not opened inside tin.bar');
          var w = context && context.user && context.user.wallet;
          if (!w) throw TinError('not_signed_in', 'User is not signed in');
          return walletNfts(w, o);
        });
      },
      /** Коллекция и её рынок на tin.bar. */
      collection: function (address) {
        return api('/collections' + seg(address)).then(function (r) {
          return r.collection;
        });
      },
      /** NFT коллекции: `{ traits?: ['Тип:Значение'], limit?, cursor? }`. */
      items: function (collection, o) {
        var q = page(o);
        q.trait = o && o.traits;
        return api('/collections' + seg(collection) + '/nfts', q);
      },
    },
    /**
     * Сеть TON: счёт и get-методы со склада tin.bar (свои состояния и TVM); при перегрузке сам
     * повторяет — приложению не нужны ключи и свои повторы.
     */
    ton: {
      /** `{ raw, balance, status: active | uninit | frozen | nonexist, lastTxLt, lastTxHash, codeHash }`. */
      account: account,
      /** `{ exitCode, gasUsed, stack }` — стек как у toncenter v3 (`{ type: 'num', value: '0x…' }`). */
      runGetMethod: runGetMethod,
      /**
       * Следить за счётом (только внутри tin.bar): `fn(account)` — сразу и при каждом изменении.
       * Ответ — Promise функции «перестать следить». Не больше 10 счетов сразу.
       */
      watch: watch,
      /**
       * Жетоны кошелька: `{ items: [{ master, wallet, balance, symbol, name, decimals, image, scam,
       * nsfw }] }`. `{ master }` — только этот жетон; `{ scam: true }` — показать и помеченные скамом.
       */
      jettons: function (address, o) {
        o = o || {};
        return api('/wallets' + seg(address) + '/jettons', {
          master: o.master,
          scam: o.scam ? '1' : undefined,
        });
      },
    },
    /** Событие tin.bar: walletChanged, themeChanged, visibilityChanged. Ответ — отписка. */
    on: function (event, fn) {
      (listeners[event] = listeners[event] || []).push(fn);
      return function () {
        listeners[event] = (listeners[event] || []).filter(function (f) {
          return f !== fn;
        });
      };
    },
  };
  window.Tin.on('tonAccount', onTonAccount);
})();

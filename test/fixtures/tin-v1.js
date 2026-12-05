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
        context.user = m.data && m.data.wallet ? { wallet: m.data.wallet } : null;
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
       */
      sendTransaction: function (tx) {
        return call('wallet.sendTransaction', tx);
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
})();

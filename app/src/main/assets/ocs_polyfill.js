(function () {
  'use strict';
  var LS_PREFIX = '__ocs_lsp_';
  var mem = {};
  var listeners = new Map();
  var nextListenerId = 1;
  var pendingXhr = new Map();
  var nextXhrId = 1;

  function readLS(key) {
    try { return window.localStorage.getItem(key); } catch (e) { return mem[key]; }
  }
  function writeLS(key, val) {
    mem[key] = val;
    try { window.localStorage.setItem(key, val); } catch (e) {}
  }
  function removeLS(key) {
    delete mem[key];
    try { window.localStorage.removeItem(key); } catch (e) {}
  }

  function serialize(v) {
    try { return JSON.stringify(v); } catch (e) { return undefined; }
  }
  function deserialize(s, fallback) {
    if (s === null || s === undefined) return fallback;
    try { return JSON.parse(s); } catch (e) { return fallback; }
  }

  function getValue(key, def) {
    var s = readLS(LS_PREFIX + key);
    if (s === undefined || s === null) return def;
    return deserialize(s, def);
  }
  function setValue(key, value) {
    var prev = getValue(key, undefined);
    writeLS(LS_PREFIX + key, serialize(value));
    var curr = getValue(key, undefined);
    listeners.forEach(function (entry) {
      if (entry.key === key) {
        try { entry.cb(key, prev, curr, false); } catch (e) {}
      }
    });
  }
  function deleteValue(key) {
    var prev = getValue(key, undefined);
    removeLS(LS_PREFIX + key);
    listeners.forEach(function (entry) {
      if (entry.key === key) {
        try { entry.cb(key, prev, undefined, false); } catch (e) {}
      }
    });
  }
  function listValues() {
    var keys = [];
    var prefix = LS_PREFIX;
    try {
      for (var i = 0; i < window.localStorage.length; i++) {
        var k = window.localStorage.key(i);
        if (k && k.indexOf(prefix) === 0) keys.push(k.slice(prefix.length));
      }
    } catch (e) {
      Object.keys(mem).forEach(function (k) {
        if (k.indexOf(prefix) === 0) keys.push(k.slice(prefix.length));
      });
    }
    return keys;
  }
  function addValueChangeListener(key, cb) {
    var id = nextListenerId++;
    listeners.set(id, { key: key, cb: cb });
    return id;
  }
  function removeValueChangeListener(id) {
    listeners.delete(id);
  }

  function readTab() {
    var s = readLS(LS_PREFIX + 'tab');
    var t = deserialize(s, null);
    return t && typeof t === 'object' ? t : {};
  }
  function saveTab(tab) {
    writeLS(LS_PREFIX + 'tab', serialize(tab && typeof tab === 'object' ? tab : {}));
  }
  function getTab(cb) {
    var t = readTab();
    if (typeof cb === 'function') cb(t);
    return t;
  }

  function notification(details) {
    try {
      var title = details && details.title ? String(details.title) : 'OCS';
      var text = details && details.text ? String(details.text) : '';
      if (window.OCSNative && window.OCSNative.notifyUser) {
        window.OCSNative.notifyUser(title, text);
      }
    } catch (e) {}
    try {
      if (details && typeof details.ondone === 'function') details.ondone();
    } catch (e) {}
  }

  function xmlhttpRequest(details) {
    var id = String(nextXhrId++);
    pendingXhr.set(id, details || {});
    try {
      var method = ((details && details.method) || 'GET').toUpperCase();
      var headers = (details && details.headers) || {};
      var data = details && details.data !== undefined && details.data !== null ? String(details.data) : '';
      var timeout = details && details.timeout ? String(details.timeout) : '';
      if (!window.OCSNative || typeof window.OCSNative.request !== 'function') {
        pendingXhr.delete(id);
        if (details && typeof details.onerror === 'function') {
          details.onerror({ error: 'OCSNative bridge unavailable', status: 0, responseText: '' });
        }
        return { abort: function () {} };
      }
      window.OCSNative.request(id, method, String(details.url), JSON.stringify(headers), data, timeout);
    } catch (err) {
      pendingXhr.delete(id);
      try { if (details && typeof details.onerror === 'function') details.onerror({ error: String(err), status: 0, responseText: '' }); } catch (e) {}
    }
    return {
      abort: function () {
        var d = pendingXhr.get(id);
        pendingXhr.delete(id);
        try { if (d && typeof d.onabort === 'function') d.onabort(); } catch (e) {}
      }
    };
  }

  window.__OCS_LSP_GM_CB = function (id, payload) {
    var details = pendingXhr.get(id);
    pendingXhr.delete(id);
    if (!details) return;
    var p = payload || {};
    var resp = {
      status: p.status || 0,
      statusText: p.statusText || '',
      responseText: p.responseText || '',
      responseHeaders: p.responseHeaders || '',
      finalUrl: p.finalUrl || ''
    };
    if (p.error) {
      try { if (typeof details.onerror === 'function') details.onerror({ error: p.error, status: resp.status, responseText: resp.responseText }); } catch (e) {}
      return;
    }
    try {
      if (typeof details.onload === 'function') details.onload(resp);
    } catch (e) {}
  };

  var metaStr = '';
  try {
    if (window.OCSNative && typeof window.OCSNative.getMeta === 'function') {
      metaStr = window.OCSNative.getMeta() || '';
    }
  } catch (e) {}

  window.unsafeWindow = window;
  window.GM_info = {
    scriptHandler: 'LSPosed-OCS',
    version: '5.10.5',
    scriptMetaStr: metaStr,
    script: {
      name: 'OCS 网课助手',
      version: '5.10.5',
      author: 'enncy',
      license: 'MIT',
      namespace: 'https://enncy.cn'
    }
  };
  window.GM_getValue = getValue;
  window.GM_setValue = setValue;
  window.GM_deleteValue = deleteValue;
  window.GM_listValues = listValues;
  window.GM_addValueChangeListener = addValueChangeListener;
  window.GM_removeValueChangeListener = removeValueChangeListener;
  window.GM_getTab = getTab;
  window.GM_saveTab = saveTab;
  window.GM_notification = notification;
  window.GM_xmlhttpRequest = xmlhttpRequest;
  window.GM_getResourceText = function () { return ''; };
})();

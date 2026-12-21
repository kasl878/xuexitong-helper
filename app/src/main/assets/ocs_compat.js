/*
 * OCS LSPosed compatibility shim.
 *
 * Some 2026 Chaoxing self-test / preview pages render their questions inside a
 * same-origin iframe and use a DOM that OCS and CXpowerX do not recognise:
 *   .singleQuesId
 *     .stem_answer
 *       .answerBg > .num_option + .answer_p
 *     (optional fill controls: .InpDIV / textarea / editor)
 *
 * CXpowerX already knows how to extract and answer .singleoption structures.
 * This shim mirrors the page's real options into hidden .singleoption nodes
 * (with .No and .answerInfo) plus a hidden .timuStyle stem and, when available,
 * a hidden .quesType label. It also mirrors clicks and selection state between
 * the synthetic nodes and the real page.
 *
 * It intentionally does nothing on pages that already expose natively
 * supported structures. It never presses the page's submit control; answers
 * are only written into the page's own question fields.
 *
 * The phone UI starts paused: the user presses the bottom-left start button,
 * can pause/resume at any time, and every answer is written into the real
 * radio/checkbox/textarea control and verified before it is counted.
 */
(function () {
  "use strict";
  try {
    var TOP = window;
    var docs = [];
    var seen = {};

    function addDoc(doc, depth) {
      if (!doc || !doc.body || docs.length >= 6) return;
      var key = "d" + depth;
      try { key = String(doc.location.href || key); } catch (e) {}
      if (seen[key]) return;
      seen[key] = 1;
      docs.push({ doc: doc, href: key, depth: depth });
      if (depth >= 3) return;
      var frames = [];
      try { frames = doc.querySelectorAll("iframe"); } catch (e) { return; }
      for (var i = 0; i < frames.length; i++) {
        try {
          var cd = frames[i].contentDocument;
          if (cd && cd.body) addDoc(cd, depth + 1);
        } catch (e) {}
      }
    }
    addDoc(document, 0);

    function clean(s) {
      return String(s == null ? "" : s).replace(/\s+/g, " ").trim();
    }
    function textOf(el) {
      if (!el) return "";
      try { return clean(el.innerText || el.textContent || ""); } catch (e) { return ""; }
    }
    function styleHide(el) {
      el.setAttribute("aria-hidden", "true");
      el.setAttribute("data-ocs-compat", "1");
      el.style.cssText = "position:absolute!important;left:-9999px!important;top:0!important;"
        + "width:1px!important;height:1px!important;overflow:hidden!important;"
        + "opacity:0!important;pointer-events:none!important;";
    }
    function isOurs(el) {
      try {
        if (el.hasAttribute && el.hasAttribute("data-ocs-compat")) return true;
        return !!(el.closest && el.closest("[data-ocs-compat]"));
      } catch (e) { return false; }
    }
    function classSummary(el, max) {
      var s = "";
      try { s = String(el.className || "").replace(/\s+/g, " ").trim(); } catch (e) {}
      if (s.length > (max || 80)) s = s.slice(0, max || 80) + "...";
      return s;
    }
    function nodeSummary(el) {
      if (!el) return "";
      var s = String(el.tagName || "").toLowerCase();
      if (el.id) s += "#" + el.id;
      var c = classSummary(el, 60);
      if (c) s += "." + c.split(" ").join(".");
      return s;
    }

    // ---- Find the question id -------------------------------------------------
    function findQid(box) {
      try {
        var d = box.getAttribute("data");
        if (d && clean(d)) return clean(d);
      } catch (e) {}
      var inputs = [];
      try {
        inputs = box.querySelectorAll('input[name],input[id]');
      } catch (e) {}
      for (var i = 0; i < inputs.length; i++) {
        var inp = inputs[i];
        if (isOurs(inp)) continue;
        var name = String(inp.getAttribute("name") || "");
        var id = String(inp.id || "");
        var m = name.match(/^(?:typeName|answers?|type)(\d+)$/) || id.match(/^(?:typeName|answers?|answer|type)(\d+)$/);
        if (m) return m[1];
      }
      try {
        var own = String(box.id || "") + " " + String(box.getAttribute("data-id") || "");
        var mm = own.match(/(\d{2,})/);
        if (mm) return mm[1];
      } catch (e) {}
      return "";
    }

    // ---- Type label -----------------------------------------------------------
    var TYPE_RE = /(单选题|多选题|判断题|填空题|简答题|名词解释|论述题|计算题|分析题|翻译题|写作题|连线题)/;
    function typeFromCode(v) {
      var n = parseInt(v, 10);
      if (n === 0) return "单选题";
      if (n === 1) return "多选题";
      if (n === 2) return "填空题";
      if (n === 3) return "判断题";
      if (n === 4) return "简答题";
      if (n === 5) return "论述题";
      if (n === 6) return "名词解释";
      if (n === 7) return "计算题";
      if (n === 8) return "分析题";
      if (n === 9) return "分录题";
      if (n === 10) return "资料题";
      if (n === 11) return "连线题";
      return "";
    }
    function findTypeInfo(box) {
      var native = box.querySelector(".titType, .quesType");
      if (native && !isOurs(native)) return { label: textOf(native), native: true };
      var inputs = [];
      try { inputs = box.querySelectorAll('input[name^="type"],input[id^="answertype"],input[id^="type"]'); } catch (e) {}
      for (var i = 0; i < inputs.length; i++) {
        var inp = inputs[i];
        if (isOurs(inp)) continue;
        var nm = String(inp.getAttribute("name") || "");
        var id = String(inp.id || "");
        if (!/^type/i.test(nm) && !/^(answertype|type)/i.test(id)) continue;
        var label = typeFromCode(inp.value);
        if (label) return { label: label, input: nodeSummary(inp) + "=" + inp.value, native: false };
      }
      try {
        var root = (box.closest && box.closest(".questionLi")) || box.parentElement || box;
        var head = clean(String(root.textContent || "")).slice(0, 240);
        var m = head.match(TYPE_RE);
        if (m) return { label: m[1], native: false, from: "text" };
      } catch (e) {}
      return { label: "", native: false };
    }

    // ---- Native detection -----------------------------------------------------
    // A native .singleoption block is the one structure we must not mirror with
    // another .singleoption (CXpowerX would see two copies). Everything else can
    // still be mirrored and auto-solved without breaking native parsing.
    function findNativeReason(box) {
      var els = [];
      try { els = box.querySelectorAll(".singleoption"); } catch (e) {}
      for (var i = 0; i < els.length; i++) {
        var el = els[i];
        if (isOurs(el)) continue;
        if (el.querySelector(".No") || el.getAttribute("name")) return "native_singleoption";
      }
      return "";
    }

    // ---- Real option rows -----------------------------------------------------
    function labelForInput(inp) {
      if (!inp) return null;
      try {
        var id = String(inp.id || "");
        if (id) {
          var lab = inp.ownerDocument.querySelector('label[for="' + id.replace(/"/g, '\\"') + '"]');
          if (lab) return lab;
        }
      } catch (e) {}
      try {
        var p = inp.parentElement;
        if (p && String(p.tagName || "").toLowerCase() === "label") return p;
      } catch (e) {}
      return null;
    }
    function optionLetterFromInput(inp, row, idx) {
      if (inp) {
        var v = String(inp.value || "").trim().toUpperCase();
        if (/^[A-H]$/.test(v)) return v;
        var d = String(inp.getAttribute("data") || "").trim().toUpperCase();
        if (/^[A-H]$/.test(d)) return d;
      }
      var letterNodes = row.querySelectorAll(
        ".num_option,.num_option_dx,.No,.choose,.choose-opt,.option-letter"
      );
      for (var i = 0; i < letterNodes.length; i++) {
        if (isOurs(letterNodes[i])) continue;
        var t = textOf(letterNodes[i]).toUpperCase();
        var m = t.match(/[A-H]/);
        if (m) return m[0];
      }
      var rt = textOf(row).toUpperCase();
      var mm = rt.match(/^([A-H])(?:[.、．:：)）]|\s|$)/);
      if (mm) return mm[1];
      return idx < 26 ? String.fromCharCode(65 + idx) : "";
    }
    function optionBody(row) {
      var preferred = null;
      try {
        preferred = row.querySelector(
          ".answer_p,.centerSpan,.choose-desc,.option-text,.answerInfo,.answerText"
        );
      } catch (e) {}
      if (preferred && !isOurs(preferred)) {
        return { text: clean(textOf(preferred)), html: preferred.innerHTML };
      }
      var body = { text: "", html: "" };
      try {
        var clone = row.cloneNode(true);
        var junk = clone.querySelectorAll(
          ".num_option,.num_option_dx,.No,.choose,.choose-opt,input,textarea,svg,path,button,[data-ocs-compat]"
        );
        for (var i = 0; i < junk.length; i++) {
          try { junk[i].parentNode.removeChild(junk[i]); } catch (e) {}
        }
        body.text = clean(String(clone.textContent || ""));
        body.html = clean(String(clone.innerHTML || ""));
      } catch (e) {}
      return body;
    }
    function annotateOptionRow(row, idx, input) {
      if (!row || isOurs(row)) return null;
      var inp = input || null;
      if (!inp) {
        try { inp = row.querySelector("input[type=radio],input[type=checkbox]"); } catch (e) {}
      }
      var letter = optionLetterFromInput(inp, row, idx);
      if (!letter) return null;
      var body = optionBody(row);
      row.__ocsLetter = letter;
      row.__ocsText = body.text;
      row.__ocsHtml = body.html;
      row.__ocsInput = inp || null;
      var textEl = null;
      try { textEl = row.querySelector(".answer_p,.centerSpan,.answerInfo"); } catch (e) {}
      var clickEl = null;
      if (row.querySelector) {
        try { clickEl = row.querySelector(".answer_p"); } catch (e) {}
      }
      if (!clickEl && inp) clickEl = labelForInput(inp);
      if (!clickEl && inp) clickEl = inp;
      if (!clickEl) {
        try { clickEl = row.querySelector(".No,.choose,.num_option,.num_option_dx"); } catch (e) {}
      }
      row.__ocsTextEl = textEl;
      row.__ocsClickEl = clickEl || row;
      return row;
    }
    function getOptionRows(box) {
      var i;
      // 1. .answerBg rows (the newer preview/self-test layout).
      var rows = [];
      var bg = [];
      try { bg = box.querySelectorAll(".answerBg"); } catch (e) {}
      for (i = 0; i < bg.length; i++) {
        var row = bg[i];
        if (isOurs(row)) continue;
        // A fill blank can also use .answerBg; it has an editable control.
        if (row.querySelector(".InpDIV,textarea,input.editorBlank,[contenteditable=true]")) continue;
        var hasIndicator = row.querySelector(
          ".answer_p,.num_option,.num_option_dx,input[type=radio],input[type=checkbox]"
        );
        if (!hasIndicator && !/^[A-H][.、．:：)）\s]/.test(textOf(row))) continue;
        if (annotateOptionRow(row, rows.length, null)) rows.push(row);
      }
      if (rows.length >= 2) return rows;

      // 2. Old mobile exam/preview answers: .Answer > spans/labels.
      rows = [];
      var ans = [];
      try { ans = box.querySelectorAll(".Answer"); } catch (e) {}
      for (i = 0; i < ans.length; i++) {
        var a = ans[i];
        if (isOurs(a)) continue;
        if (!textOf(a)) continue;
        if (annotateOptionRow(a, rows.length, null)) rows.push(a);
      }
      if (rows.length >= 2) return rows;

      // 3. .answerList list items.
      rows = [];
      var lis = [];
      try { lis = box.querySelectorAll(".answerList li"); } catch (e) {}
      for (i = 0; i < lis.length; i++) {
        var li = lis[i];
        if (isOurs(li)) continue;
        if (!textOf(li)) continue;
        if (annotateOptionRow(li, rows.length, null)) rows.push(li);
      }
      if (rows.length >= 2) return rows;

      // 4. Mobile exam style: radio / checkbox inputs inside labels.
      var radios = [];
      try { radios = box.querySelectorAll('input[type=radio],input[type=checkbox]'); } catch (e) {}
      if (radios.length >= 2) {
        var groups = {};
        var order = [];
        for (i = 0; i < radios.length; i++) {
          var inp = radios[i];
          if (isOurs(inp)) continue;
          var nm = String(inp.getAttribute("name") || ("g" + i));
          if (!groups[nm]) {
            groups[nm] = [];
            order.push(nm);
          }
          groups[nm].push(inp);
        }
        var best = null;
        for (i = 0; i < order.length; i++) {
          if (!best || groups[order[i]].length > best.length) best = groups[order[i]];
        }
        if (best && best.length >= 2) {
          rows = [];
          for (i = 0; i < best.length; i++) {
            var ri = best[i];
            var rrow = labelForInput(ri) || ri.parentElement;
            if (!rrow) continue;
            if (rows.indexOf(rrow) >= 0) continue;
            if (annotateOptionRow(rrow, rows.length, ri)) rows.push(rrow);
          }
          if (rows.length >= 2) return rows;
        }
      }

      // 5. Structures CXpowerX expects on native pages.
      rows = [];
      var natives = [];
      try {
        natives = box.querySelectorAll(
          ".singleoption,.mulChoice,.judgeoption,.trueOrFalse.judgeoption,.singleChoice,.trueOrFalse"
        );
      } catch (e) {}
      for (i = 0; i < natives.length; i++) {
        var el = natives[i];
        if (isOurs(el)) continue;
        var elInput = null;
        try { elInput = el.querySelector("input[type=radio],input[type=checkbox]"); } catch (e) {}
        if (annotateOptionRow(el, rows.length, elInput)) rows.push(el);
      }
      if (rows.length >= 2) return rows;
      return [];
    }
    function letterFor(row, idx) {
      if (row && row.__ocsLetter) return row.__ocsLetter;
      var el = row.querySelector(".num_option,.num_option_dx");
      var t = "";
      if (el) t = textOf(el).toUpperCase();
      var m = t.match(/[A-Z]/);
      if (m) return m[0];
      // 判断题 / 是-否题可能只显示“对/错”或“正确/错误”，按出现顺序归一成 A/B。
      return idx < 26 ? String.fromCharCode(65 + idx) : "";
    }
    function parseColor (raw) {
      var n = String(raw || "").match(/[0-9.]+/g) || [];
      if (n.length < 3) return null;
      return {
        r: Number(n[0]) || 0,
        g: Number(n[1]) || 0,
        b: Number(n[2]) || 0,
        a: n.length > 3 ? Number(n[3]) : 1
      };
    }
    function isLitBackground (el) {
      try {
        if (!el || !el.ownerDocument) return false;
        var win = el.ownerDocument.defaultView || window;
        var c = parseColor(win.getComputedStyle(el).backgroundColor);
        // Ignore transparent and almost-white surfaces. A selected option in
        // these pages is normally a light blue card, while unselected rows are
        // white or transparent.
        return !!(c && c.a > 0.5 && !(c.r > 240 && c.g > 240 && c.b > 240));
      } catch (e) { return false; }
    }
    function rowHasLitBackground (row) {
      try {
        if (!row) return false;
        if (isLitBackground(row)) return true;
        var els = row.querySelectorAll(
          ".answer_p,.answerInfo,.centerSpan,.choose-desc,.answerText,"
          + ".num_option,.num_option_dx,.No,.choose,.choose-opt,.option-letter"
        );
        for (var i = 0; i < els.length && i < 12; i++) {
          if (isLitBackground(els[i])) return true;
        }
      } catch (e) {}
      return false;
    }
    function isVisuallySelected (row, rows) {
      try {
        if (!row || !rows || rows.length < 2 || rows.length > 8) return false;
        var flags = [];
        var lit = 0;
        for (var i = 0; i < rows.length; i++) {
          var on = rowHasLitBackground(rows[i]);
          flags.push(on);
          if (on) lit++;
        }
        // If every card is tinted it is the page theme, not a selection.
        if (lit === 0 || lit === rows.length) return false;
        for (var j = 0; j < rows.length; j++) {
          if (rows[j] === row) return flags[j];
        }
      } catch (e) {}
      return false;
    }
    function isSelected(row, rows) {
      try {
        if (!row) return false;
        var input = row.__ocsInput;
        if (!input) input = row.querySelector("input[type=radio],input[type=checkbox]");
        if (input && input.checked) return true;
        if (isVisuallySelected(row, rows)) return true;
        var rc = String(row.className || "");
        if (/(^|\s)(check_answer|dxchecked|checked|selected|active|on|chosen)(\s|$)/.test(rc)) return true;
        if (row.querySelector('[class*="check_answer"],[class*="dxchecked"],[aria-checked="true"],[aria-selected="true"],[data-selected="true"],input:checked')) return true;
        var marked = row.querySelectorAll("[class]");
        for (var mi = 0; mi < marked.length && mi < 30; mi++) {
          var mc = String(marked[mi].className || "");
          if (/(^|\s)(check_answer|dxchecked|checked|selected|active|on|chosen)(\s|$)/.test(mc)) return true;
        }
        var el = row.querySelector(".num_option,.num_option_dx");
        if (el) {
          var ec = String(el.className || "");
          if (/(^|\s)(check_answer|dxchecked|checked|selected|active|on|chosen)(\s|$)/.test(ec)) return true;
        }
      } catch (e) {}
      return false;
    }

    // ---- Stem -----------------------------------------------------------------
    function ensureStem(box, doc) {
      var existing = null;
      try {
        existing = box.querySelector(".Py-m1-title .workTextWrap,.Py-m1-title,.timuStyle,.ans-cc,.stem,.tit p,.tit");
      } catch (e) {}
      if (existing && !isOurs(existing)) return false;
      if (existing && isOurs(existing)) return false;
      var src = null;
      var cands = [];
      try { cands = box.querySelectorAll("h3.mark_name,.mark_name,h3,.workTextWrap,.question-title,.tm-title"); } catch (e) {}
      for (var i = 0; i < cands.length; i++) {
        var cand = cands[i];
        if (isOurs(cand)) continue;
        if (textOf(cand).length > 4) { src = cand; break; }
      }
      var stem = doc.createElement("div");
      stem.className = "timuStyle";
      styleHide(stem);
      stem.setAttribute("data-ocs-compat-stem", "1");
      if (src) {
        stem.innerHTML = src.innerHTML;
      } else {
        var clone = null;
        try { clone = box.cloneNode(true); } catch (e) {}
        if (clone) {
          var junk = clone.querySelectorAll(
            ".answerBg,.stem_answer,.mark_answer,.singleoption,.timuStyle,.quesType,.InpDIV,"
            + ".jdt.editorItem,.Answer,.answerList,textarea,input,script,style,button,[data-ocs-compat]"
          );
          for (var j = 0; j < junk.length; j++) {
            try { junk[j].parentNode.removeChild(junk[j]); } catch (e) {}
          }
          stem.textContent = textOf(clone);
        }
      }
      if (!textOf(stem)) return false;
      box.appendChild(stem);
      return true;
    }
    function ensureType(box, doc, typeInfo) {
      if (!typeInfo || !typeInfo.label) return false;
      try {
        if (box.querySelector(".titType,.quesType")) return false;
      } catch (e) {}
      var el = doc.createElement("span");
      el.className = "quesType";
      styleHide(el);
      el.textContent = typeInfo.label;
      box.appendChild(el);
      return true;
    }

    // ---- Synthetic options / click mirroring ---------------------------------
    function fireReal(el) {
      if (!el) return;
      // Dispatch exactly one click path. The old implementation sent touch,
      // mouse and .click() together, which could toggle a checkbox three times
      // and leave the option visually unselected even though it reported success.
      try { el.click(); } catch (e) {}
    }

    function createSynthetic(box, doc, row, idx, letter) {
      var txtEl = row.__ocsTextEl || row.querySelector(".answer_p");
      var clickEl = row.__ocsClickEl || txtEl || row;
      var letterEl = row.querySelector(".num_option,.num_option_dx") || row.__ocsInput || null;
      var syn = doc.createElement("div");
      syn.className = "singleoption";
      styleHide(syn);
      syn.setAttribute("name", letter);
      var no = doc.createElement("span");
      no.className = "No";
      no.textContent = letter;
      var info = doc.createElement("div");
      info.className = "answerInfo";
      if (row.__ocsHtml) info.innerHTML = row.__ocsHtml;
      else if (txtEl) info.innerHTML = txtEl.innerHTML;
      else info.textContent = optionText(row);
      syn.appendChild(no);
      syn.appendChild(info);
      box.appendChild(syn);

      var map = {
        syn: syn, row: row, textEl: clickEl, letterEl: letterEl,
        letter: letter, busy: false, want: false, mutated: false, observer: null
      };
      syn.__ocsCompatMap = map;

      syn.addEventListener("click", function (ev) {
        try {
          if (ev) {
            ev.preventDefault();
            ev.stopPropagation();
          }
        } catch (e) {}
        if (map.busy) return;
        var target = !syn.classList.contains("on");
        map.want = target;
        map.mutated = false;
        if (target) syn.classList.add("on"); else syn.classList.remove("on");
        map.busy = true;

        var firstClick = map.textEl || row;
        try { firstClick.click(); } catch (e) {}

        var attempts = 0;
        function finish() {
          if (!map.busy) return;
          map.busy = false;
          var out = [];
          try {
            if (target && !isSelected(row)) out.push("select failed");
            if (!target && isSelected(row)) out.push("deselect failed");
          } catch (e) {}
          // Let the page finish any asynchronous state update before mirroring it back.
          setTimeout(function () {
            try { if (box.contains(row)) syncBox(box); } catch (e) {}
          }, 900);
        }
        function step() {
          if (!map.busy) return;
          var now = false;
          try { now = isSelected(row); } catch (e) {}
          if (now === target) { finish(); return; }
          // A class/DOM reaction already happened: trust it rather than clicking twice.
          if (map.mutated) { finish(); return; }
          if (attempts >= 3) { finish(); return; }
          attempts++;
          try {
            if (attempts === 1) {
              // The first click on .answer_p may be ignored by pages wired to the row/letter.
              var target2 = map.letterEl || row;
              try { target2.click(); } catch (e) {}
            } else if (attempts === 2) {
              fireReal(row);
            } else {
              fireReal(map.letterEl || map.textEl || row);
            }
          } catch (e) {}
          setTimeout(step, 700);
        }
        setTimeout(step, 850);
      }, false);
      return map;
    }

    function observeRow(box, map) {
      try {
        var input = map.row.__ocsInput
          || map.row.querySelector('input[type=radio],input[type=checkbox]');
        if (input && input.addEventListener) {
          input.addEventListener("change", function () {
            map.mutated = true;
            try { syncBox(box); } catch (e) {}
          }, false);
        }
      } catch (e) {}
      try {
        var win = (box.ownerDocument && box.ownerDocument.defaultView) || window;
        var MO = win.MutationObserver || win.WebKitMutationObserver;
        if (!MO) return;
        var mo = new MO(function () {
          map.mutated = true;
          try {
            if (box.__ocsCompatSyncTimer) return;
            box.__ocsCompatSyncTimer = setTimeout(function () {
              box.__ocsCompatSyncTimer = null;
              try { syncBox(box); } catch (e) {}
            }, 60);
          } catch (e) {}
        });
        mo.observe(map.row, { attributes: true, subtree: true, attributeFilter: ["class", "aria-checked", "checked"] });
        map.observer = mo;
      } catch (e) {}
    }

    function syncBox(box) {
      var mapping = box.__ocsCompatMap;
      if (!mapping) return;
      for (var i = 0; i < mapping.items.length; i++) {
        var it = mapping.items[i];
        try {
          if (isSelected(it.row)) it.syn.classList.add("on");
          else it.syn.classList.remove("on");
        } catch (e) {}
      }
    }

    function disposeMapping(box) {
      var mapping = box.__ocsCompatMap;
      if (!mapping) return;
      for (var i = 0; i < mapping.items.length; i++) {
        var it = mapping.items[i];
        try { if (it.observer) it.observer.disconnect(); } catch (e) {}
        try { if (it.syn.parentNode) it.syn.parentNode.removeChild(it.syn); } catch (e) {}
      }
      try { box.__ocsCompatMap = null; } catch (e) {}
    }

    function ensureOptions(box, doc) {
      var rows = getOptionRows(box);
      var mapping = box.__ocsCompatMap;
      if (mapping) {
        var OK = true;
        if (!rows.length || rows.length !== mapping.items.length) OK = false;
        for (var m = 0; OK && m < rows.length; m++) {
          if (mapping.items[m].row !== rows[m]) OK = false;
        }
        if (OK) {
          // Refresh answer text in case a reading sub-question changed.
          for (var n = 0; n < rows.length; n++) {
            var txt = rows[n].querySelector(".answer_p");
            var info = mapping.items[n].syn.querySelector(".answerInfo");
            if (info && rows[n].__ocsHtml) info.innerHTML = rows[n].__ocsHtml;
            else if (txt && info) info.innerHTML = txt.innerHTML;
          }
          syncBox(box);
          return { count: rows.length, mapping: mapping };
        }
        disposeMapping(box);
      }
      if (!rows.length) return { count: 0, mapping: null };
      var items = [];
      for (var i = 0; i < rows.length; i++) {
        var letter = letterFor(rows[i], i);
        if (!letter) continue;
        var item = createSynthetic(box, doc, rows[i], i, letter);
        items.push(item);
      }
      mapping = { items: items };
      box.__ocsCompatMap = mapping;
      for (var j = 0; j < items.length; j++) observeRow(box, items[j]);
      syncBox(box);
      return { count: rows.length, mapping: mapping };
    }

    // ---- Diagnostics ----------------------------------------------------------
    function describesControls(box) {
      var out = [];
      var els = [];
      try {
        els = box.querySelectorAll("textarea,input,iframe,select,[contenteditable=true],.InpDIV,.textDIV,.eidtDiv,.jdt.editorItem,.Briefanswer,.ans-editor-body,.edui-editor");
      } catch (e) {}
      for (var i = 0; i < els.length && out.length < 12; i++) {
        var el = els[i];
        if (isOurs(el)) continue;
        var ty0 = "";
        try { ty0 = String(el.getAttribute("type") || "").toLowerCase(); } catch (e) {}
        if (ty0 === "hidden") continue;
        var s = nodeSummary(el);
        if (el.getAttribute) {
          var nm = el.getAttribute("name");
          if (nm) s += ' name="' + String(nm).slice(0, 40) + '"';
          var ty = el.getAttribute("type");
          if (ty) s += " type=" + String(ty);
          if (el.getAttribute("contenteditable")) s += " ce=" + el.getAttribute("contenteditable");
          if (el.getAttribute("checked")) s += " checkedAttr=1";
        }
        try { if (el.checked) s += " checked=1"; } catch (e) {}
        if (el.value) s += " v=" + String(el.value).slice(0, 30);
        if (ty0 === "radio" || ty0 === "checkbox") {
          var lab = labelForInput(el);
          if (lab) s += " label=" + textOf(lab).slice(0, 30);
        }
        out.push(s);
      }
      return out;
    }
    function hiddenAnswerInfo(box) {
      var out = [];
      var els = [];
      try { els = box.querySelectorAll('input[type=hidden]'); } catch (e) {}
      for (var i = 0; i < els.length && out.length < 6; i++) {
        var el = els[i];
        if (isOurs(el)) continue;
        var nm = String(el.getAttribute("name") || el.id || "");
        if (!/answer|typeName|questionId/i.test(nm)) continue;
        out.push(nm + "=" + String(el.value || "").slice(0, 80));
      }
      return out;
    }
    function boxClasses(box) {
      var out = [];
      var els = [];
      try { els = box.querySelectorAll("[class]"); } catch (e) {}
      for (var i = 0; i < els.length && out.length < 35; i++) {
        var c = classSummary(els[i], 50);
        if (!c) continue;
        var first = c.split(/\s+/)[0];
        if (out.indexOf(first) < 0) out.push(first);
      }
      return out;
    }
    function boxStructure(box) {
      var out = [];
      try {
        var kids = box.children;
        for (var i = 0; i < kids.length && out.length < 10; i++) {
          var k = kids[i];
          if (isOurs(k)) continue;
          out.push(nodeSummary(k));
        }
      } catch (e) {}
      return out;
    }
    function htmlSnippet(box) {
      try {
        var clone = box.cloneNode(true);
        var junk = clone.querySelectorAll(
          "script,style,svg,path,input[type=hidden],[data-ocs-compat]"
        );
        for (var i = 0; i < junk.length; i++) {
          try { junk[i].parentNode.removeChild(junk[i]); } catch (e) {}
        }
        var s = clean(clone.innerHTML);
        return s.length > 1500 ? s.slice(0, 1500) + "..." : s;
      } catch (e) { return ""; }
    }

    // ---- Auto solving through the module's localhost answer bridge -------------
    // The host module already exposes OCSNative.request and the local
    // /answer service (bank + LLM). We use it directly for the self-test page
    // so that questions are answered without requiring a volume-key press.
    var BRIDGE_URL = "http://127.0.0.1:18765/answer";
    var DEBUG_URL = "http://127.0.0.1:18765/debug";
    // Use your own local answer service token. Keep this value out of git.
    var BRIDGE_TOKEN = "REPLACE_WITH_YOUR_LOCAL_BRIDGE_TOKEN";
    // The preview page saves every click with its own AJAX request. Sending
    // writes too close together makes those requests collide and the page then
    // looks selected locally while the server still has it unanswered. Keep at
    // least this much space between page modifications and wait for the save
    // request to finish before moving to the next question.
    var WRITE_GAP_MS = 1800;
    var SAVE_ACK_WAIT_MS = 12000;
    var SAVE_QUIET_MS = 5000;
    var POS_KEY = "__ocs_lsp_compat_ui_v2";
    var SOLVER = TOP.__ocsCompatSolver;
    if (!SOLVER) {
      SOLVER = TOP.__ocsCompatSolver = {
        queue: [], active: 0, max: 4, seq: 0,
        pending: {}, dispatch: null, prevCb: null,
        started: false, paused: false,
        stats: { total: 0, solved: 0, low: 0, failed: 0, manual: 0, unverified: 0 },
        debugDomSent: false, debugFails: 0,
        writeChain: null, lastWriteAt: 0, lastWriteActionAt: 0,
        netEvents: [], suppressClickUntil: 0, uiCollapsed: true
      };
    }
    if (!SOLVER.pending) SOLVER.pending = {};
    if (!SOLVER.stats) SOLVER.stats = { total: 0, solved: 0, low: 0, failed: 0, manual: 0, unverified: 0 };
    if (!SOLVER.debugFails) SOLVER.debugFails = 0;
    if (!SOLVER.netEvents) SOLVER.netEvents = [];
    if (!SOLVER.writeChain) SOLVER.writeChain = Promise.resolve();

    function netNote(ev) {
      try {
        SOLVER.netEvents.push(ev);
        if (SOLVER.netEvents.length > 160) SOLVER.netEvents.splice(0, SOLVER.netEvents.length - 160);
      } catch (e) {}
    }
    // Observe (never block) the page's own AJAX calls. The preview page uses
    // this channel to persist an answer; knowing when it finishes lets us pace
    // the next write instead of clicking another option while the previous save
    // is still in flight.
    function installNetWatch(win) {
      if (!win || win.__ocsCompatNetWatch) return;
      try { win.__ocsCompatNetWatch = true; } catch (e) { return; }
      try {
        var X = win.XMLHttpRequest;
        var proto = X && X.prototype;
        if (proto && !proto.__ocsCompatNetWrapped) {
          var origOpen = proto.open;
          var origSetHeader = proto.setRequestHeader;
          var origSend = proto.send;
          proto.open = function (method, url) {
            try {
              this.__ocsCompatMethod = String(method || "GET").toUpperCase();
              this.__ocsCompatURL = String(url || "");
              this.__ocsCompatReqHeaders = [];
              this.__ocsCompatBody = null;
            } catch (e) {}
            return origOpen.apply(this, arguments);
          };
          if (origSetHeader) {
            proto.setRequestHeader = function (name, value) {
              try {
                if (!this.__ocsCompatReqHeaders) this.__ocsCompatReqHeaders = [];
                this.__ocsCompatReqHeaders.push([String(name), String(value)]);
              } catch (e) {}
              return origSetHeader.apply(this, arguments);
            };
          }
          proto.send = function () {
            var self = this;
            try { self.__ocsCompatBody = arguments.length ? arguments[0] : null; } catch (e) {}
            if (self && !self.__ocsCompatNetTracked) {
              self.__ocsCompatNetTracked = true;
              var rec = {
                at: Date.now(), method: self.__ocsCompatMethod || "GET",
                url: self.__ocsCompatURL || "", done: false, status: 0
              };
              netNote(rec);
              try {
                self.addEventListener("loadend", function () {
                  rec.done = true;
                  rec.status = Number(self.status) || 0;
                  rec.finishedAt = Date.now();
                  var bad = rec.status === 0 || rec.status === 408
                    || rec.status === 429 || rec.status >= 500;
                  if (bad && isRetryableSaveUrl(rec.url)
                      && String(rec.method || "").toUpperCase() !== "GET") {
                    var attempt = Number(self.__ocsCompatSaveAttempt) || 0;
                    if (attempt < 3) retrySaveRequest(win, self, rec, attempt + 1);
                  }
                }, false);
              } catch (e) {}
            }
            return origSend.apply(this, arguments);
          };
          proto.__ocsCompatNetWrapped = true;
        }
      } catch (e) {}
      try {
        if (win.fetch && !win.fetch.__ocsCompatNetWrapped) {
          var origFetch = win.fetch;
          var wrappedFetch = function (input, init) {
            var url = typeof input === "string" ? input : (input && input.url) || "";
            var method = (init && init.method) || (input && input.method) || "GET";
            var rec = {
              at: Date.now(), method: String(method || "GET").toUpperCase(),
              url: String(url || ""), done: false, status: 0
            };
            netNote(rec);
            var p = origFetch.apply(win, arguments);
            try {
              if (p && p.then) {
                p.then(function (resp) {
                  rec.done = true;
                  rec.status = Number(resp && resp.status) || 0;
                  rec.finishedAt = Date.now();
                }, function () {
                  rec.done = true;
                  rec.status = -1;
                  rec.finishedAt = Date.now();
                });
              }
            } catch (e) {}
            return p;
          };
          wrappedFetch.__ocsCompatNetWrapped = true;
          win.fetch = wrappedFetch;
        }
      } catch (e) {}
    }
    function looksLikeSaveEvent(ev) {
      if (!ev || ev.method === "GET") return false;
      var url = String(ev.url || "");
      return /(?:exam-ans|\/exam\/|save|answer|submit|reVersion)/i.test(url);
    }
    function isRetryableSaveUrl(url) {
      return /(?:preview-save|saveSingleSelect|saveQuestion|saveAnswer|tempSave)/i.test(String(url || ""));
    }
    // Some preview pages occasionally lose their own answer-save XHR (status 0)
    // even though they show the answer as selected. Replay the exact same
    // request (same signed URL, body and headers) so the answer still reaches
    // the server. This is a save request, not the page's submit-paper action.
    function retrySaveRequest(win, xhr, rec, attempt) {
      if (!xhr || !win || attempt > 3 || !isRetryableSaveUrl(rec && rec.url)) return;
      var method = xhr.__ocsCompatMethod || "POST";
      var url = xhr.__ocsCompatURL || (rec && rec.url) || "";
      if (!url || method === "GET") return;
      try { SOLVER.lastWriteAt = Date.now(); } catch (e) {}
      try {
        if (Number(SOLVER.debugRetryLogs || 0) < 60) {
          SOLVER.debugRetryLogs = Number(SOLVER.debugRetryLogs || 0) + 1;
          debugPost("save_retry", {
            attempt: attempt, status: rec ? rec.status : -99,
            url: String(url).slice(0, 220)
          });
        }
      } catch (e) {}
      setTimeout(function () {
        try {
          var r = new win.XMLHttpRequest();
          r.__ocsCompatSaveAttempt = attempt;
          r.open(method, url, true);
          try { r.withCredentials = !!xhr.withCredentials; } catch (e) {}
          var headers = xhr.__ocsCompatReqHeaders || [];
          for (var i = 0; i < headers.length; i++) {
            try { r.setRequestHeader(headers[i][0], headers[i][1]); } catch (e) {}
          }
          try {
            r.addEventListener("loadend", function () {
              try {
                if (Number(SOLVER.debugRetryLogs || 0) < 60) {
                  SOLVER.debugRetryLogs = Number(SOLVER.debugRetryLogs || 0) + 1;
                  debugPost("save_retry_done", {
                    attempt: attempt, status: Number(r.status) || 0,
                    url: String(url).slice(0, 180)
                  });
                }
              } catch (e) {}
            }, false);
          } catch (e) {}
          r.send(xhr.__ocsCompatBody == null ? null : xhr.__ocsCompatBody);
        } catch (e) {
          try { debugPost("save_retry_error", { attempt: attempt, error: String(e) }); } catch (e2) {}
        }
      }, 600 * attempt);
    }
    function saveAckSince(since) {
      var events = SOLVER.netEvents || [];
      for (var i = 0; i < events.length; i++) {
        var ev = events[i];
        if (!ev || !ev.done) continue;
        if (Number(ev.at) < Number(since || 0)) continue;
        if (!looksLikeSaveEvent(ev)) continue;
        if (Number(ev.status) >= 200 && Number(ev.status) < 400) return ev;
      }
      return null;
    }
    function saveActivitySince(since) {
      var events = SOLVER.netEvents || [];
      for (var i = 0; i < events.length; i++) {
        var ev = events[i];
        if (ev && Number(ev.at) >= Number(since || 0) && looksLikeSaveEvent(ev)) return true;
      }
      return false;
    }
    async function waitForSaveAck(since, timeoutMs) {
      var until = Date.now() + (timeoutMs || SAVE_ACK_WAIT_MS);
      var noActivityUntil = Date.now() + 1200;
      while (Date.now() < until) {
        await wait(140);
        var ack = saveAckSince(since);
        if (ack) return ack;
        // If the page made no save-like request after the action, it either has
        // no network save on this layout or uses a channel we cannot observe.
        // Don't make every question wait the full timeout in that case.
        if (!saveActivitySince(since) && Date.now() >= noActivityUntil) return null;
      }
      return null;
    }
    function queueWrite(fn) {
      if (!SOLVER.writeChain) SOLVER.writeChain = Promise.resolve();
      var run = SOLVER.writeChain.then(fn, fn);
      SOLVER.writeChain = run.catch(function () {});
      return run;
    }
    function nextWriteGap() {
      var last = Number(SOLVER.lastWriteAt) || 0;
      var waitMs = last + WRITE_GAP_MS - Date.now();
      return waitMs > 0 ? waitMs : 0;
    }

    function solverActive() {
      return !!(SOLVER.started && !SOLVER.paused);
    }
    function retryFailedBoxes() {
      var boxes = SOLVER.boxes || [];
      for (var i = 0; i < boxes.length; i++) {
        var box = boxes[i];
        if (!box) continue;
        if (box.__ocsCompatSolveFinal) {
          box.__ocsCompatSolveFinal = false;
          box.__ocsCompatSolveFails = 0;
          box.__ocsCompatNextTry = 0;
        }
      }
    }

    // ---- Manual start / pause control ----------------------------------------
    // The page may already have a timer or a pending request when the user taps
    // pause. Everything that writes to the page checks solverActive() first, so
    // a pause is immediate even if a model request finishes later.
    function readControlPosition() {
      try {
        var raw = TOP.localStorage && TOP.localStorage.getItem(POS_KEY);
        if (!raw) return null;
        var pos = JSON.parse(raw);
        if (!pos || typeof pos !== "object") return null;
        if (typeof pos.collapsed === "boolean") SOLVER.uiCollapsed = pos.collapsed;
        if (isFinite(pos.left) && isFinite(pos.top)) {
          return { left: Number(pos.left), top: Number(pos.top) };
        }
      } catch (e) {}
      return null;
    }
    function storeControlPosition(bar) {
      try {
        if (!TOP.localStorage) return;
        var left = parseFloat(bar.style.left);
        var top = parseFloat(bar.style.top);
        TOP.localStorage.setItem(POS_KEY, JSON.stringify({
          left: isFinite(left) ? Math.round(left) : 8,
          top: isFinite(top) ? Math.round(top) : 8,
          collapsed: !!SOLVER.uiCollapsed
        }));
      } catch (e) {}
    }
    function clampControlBar(bar) {
      try {
        var vw = Number(TOP.innerWidth) || 360;
        var vh = Number(TOP.innerHeight) || 640;
        var rect = bar.getBoundingClientRect();
        var left = parseFloat(bar.style.left);
        var top = parseFloat(bar.style.top);
        if (!isFinite(left)) left = rect.left;
        if (!isFinite(top)) top = rect.top;
        var maxLeft = Math.max(4, vw - rect.width - 4);
        var maxTop = Math.max(4, vh - rect.height - 4);
        left = Math.max(4, Math.min(maxLeft, left));
        top = Math.max(4, Math.min(maxTop, top));
        bar.style.left = Math.round(left) + "px";
        bar.style.top = Math.round(top) + "px";
        bar.style.right = "auto";
        bar.style.bottom = "auto";
      } catch (e) {}
    }
    function positionControlBar(bar, saved) {
      var left = saved && isFinite(saved.left) ? Number(saved.left) : 8;
      var top = saved && isFinite(saved.top)
        ? Number(saved.top)
        : Math.round((Number(TOP.innerHeight) || 700) * 0.32);
      bar.style.left = Math.round(left) + "px";
      bar.style.top = Math.round(top) + "px";
      bar.style.right = "auto";
      bar.style.bottom = "auto";
      clampControlBar(bar);
    }
    function attachControlDrag(bar) {
      if (bar.__ocsCompatDragBound) return;
      bar.__ocsCompatDragBound = true;
      var drag = null;
      function getPoint(ev) {
        var list = ev.touches || ev.changedTouches;
        if (list && list.length) return list[0];
        return ev;
      }
      function start(ev) {
        if (ev.type === "mousedown" && ev.button !== 0) return;
        var p = getPoint(ev);
        if (!p || p.clientX == null) return;
        var rect = bar.getBoundingClientRect();
        drag = {
          x: p.clientX, y: p.clientY, left: rect.left, top: rect.top,
          moved: false, id: ev.pointerId == null ? null : ev.pointerId
        };
        bar.classList.add("ocs-c-dragging");
      }
      function move(ev) {
        if (!drag) return;
        if (drag.id != null && ev.pointerId != null && drag.id !== ev.pointerId) return;
        var p = getPoint(ev);
        if (!p || p.clientX == null) return;
        var dx = p.clientX - drag.x;
        var dy = p.clientY - drag.y;
        if (!drag.moved && Math.abs(dx) + Math.abs(dy) < 8) return;
        drag.moved = true;
        var vw = Number(TOP.innerWidth) || 360;
        var vh = Number(TOP.innerHeight) || 640;
        var rect = bar.getBoundingClientRect();
        var left = Math.max(4, Math.min(Math.max(4, vw - rect.width - 4), drag.left + dx));
        var top = Math.max(4, Math.min(Math.max(4, vh - rect.height - 4), drag.top + dy));
        bar.style.left = Math.round(left) + "px";
        bar.style.top = Math.round(top) + "px";
        bar.style.right = "auto";
        bar.style.bottom = "auto";
        if (ev.cancelable) {
          try { ev.preventDefault(); } catch (e) {}
        }
      }
      function end() {
        if (!drag) return;
        var moved = drag.moved;
        drag = null;
        bar.classList.remove("ocs-c-dragging");
        if (moved) {
          clampControlBar(bar);
          storeControlPosition(bar);
          SOLVER.suppressClickUntil = Date.now() + 400;
        }
      }
      if (TOP.PointerEvent) {
        bar.addEventListener("pointerdown", start, false);
        TOP.addEventListener("pointermove", move, { passive: false });
        TOP.addEventListener("pointerup", end, true);
        TOP.addEventListener("pointercancel", end, true);
      } else {
        bar.addEventListener("touchstart", start, { passive: true });
        TOP.addEventListener("touchmove", move, { passive: false });
        TOP.addEventListener("touchend", end, true);
        TOP.addEventListener("touchcancel", end, true);
        bar.addEventListener("mousedown", start, false);
        TOP.addEventListener("mousemove", move, false);
        TOP.addEventListener("mouseup", end, true);
      }
      if (!TOP.__ocsCompatResizeWatch) {
        TOP.__ocsCompatResizeWatch = true;
        TOP.addEventListener("resize", function () {
          try {
            var current = TOP.document && TOP.document.getElementById("__ocs_lsp_compat_bar__");
            if (current) clampControlBar(current);
          } catch (e) {}
        }, false);
      }
    }
    function ensureControlBar() {
      var doc = TOP.document;
      if (!doc || !doc.body) return;
      var bar = doc.getElementById("__ocs_lsp_compat_bar__");
      if (bar) {
        paintControl();
        return;
      }
      var style = doc.createElement("style");
      style.textContent =
        "#__ocs_lsp_compat_bar__{position:fixed;left:8px;top:32vh;"
        + "z-index:2147483646;display:flex;align-items:center;gap:8px;padding:7px 8px;"
        + "background:#fff;color:#0f172a;border:1px solid #d7e0e7;border-radius:16px;"
        + "box-shadow:0 6px 20px rgba(15,23,42,.18);font-family:system-ui,-apple-system,sans-serif;"
        + "max-width:calc(100vw - 24px);box-sizing:border-box;user-select:none;"
        + "-webkit-user-select:none;touch-action:none;}"
        + "#__ocs_lsp_compat_bar__ .ocs-c-grip{flex:none;width:16px;height:40px;display:flex;"
        + "align-items:center;justify-content:center;color:#94a3b8;font-size:15px;line-height:1;"
        + "cursor:grab;}"
        + "#__ocs_lsp_compat_bar__ .ocs-c-text{min-width:0;line-height:1.25;flex:1 1 auto;}"
        + "#__ocs_lsp_compat_bar__ .ocs-c-state{font-size:13px;font-weight:700;white-space:nowrap;}"
        + "#__ocs_lsp_compat_bar__ .ocs-c-progress{font-size:11px;color:#64748b;white-space:nowrap;"
        + "overflow:hidden;text-overflow:ellipsis;}"
        + "#__ocs_lsp_compat_bar__ .ocs-c-toggle{flex:none;border:0;border-radius:11px;"
        + "background:#0f766e;color:#fff;font-size:13px;font-weight:700;min-width:68px;"
        + "min-height:40px;padding:0 10px;touch-action:manipulation;}"
        + "#__ocs_lsp_compat_bar__ .ocs-c-toggle.ocs-c-paused{background:#b45309;}"
        + "#__ocs_lsp_compat_bar__ .ocs-c-toggle:active{opacity:.86;}"
        + "#__ocs_lsp_compat_bar__ .ocs-c-collapse{flex:none;border:0;border-radius:10px;"
        + "background:#eef2f4;color:#475569;font-size:16px;font-weight:700;line-height:1;"
        + "min-width:30px;min-height:40px;padding:0;touch-action:manipulation;}"
        + "#__ocs_lsp_compat_bar__ .ocs-c-collapse:active{opacity:.8;}"
        + "#__ocs_lsp_compat_bar__ .ocs-c-bubble{display:none;flex:none;width:100%;height:100%;"
        + "border:0;background:transparent;color:#0f766e;font:inherit;font-size:11px;"
        + "font-weight:700;line-height:1.1;flex-direction:column;align-items:center;"
        + "justify-content:center;gap:2px;padding:0;border-radius:50%;touch-action:manipulation;}"
        + "#__ocs_lsp_compat_bar__ .ocs-c-dragging{cursor:grabbing;opacity:.94;}"
        + "#__ocs_lsp_compat_bar__.ocs-c-collapsed{width:54px;height:54px;padding:0;gap:0;"
        + "border-radius:50%;justify-content:center;overflow:hidden;}"
        + "#__ocs_lsp_compat_bar__.ocs-c-collapsed .ocs-c-grip,"
        + "#__ocs_lsp_compat_bar__.ocs-c-collapsed .ocs-c-text,"
        + "#__ocs_lsp_compat_bar__.ocs-c-collapsed .ocs-c-toggle,"
        + "#__ocs_lsp_compat_bar__.ocs-c-collapsed .ocs-c-collapse{display:none;}"
        + "#__ocs_lsp_compat_bar__.ocs-c-collapsed .ocs-c-bubble{display:flex;}";
      doc.head.appendChild(style);

      bar = doc.createElement("div");
      bar.id = "__ocs_lsp_compat_bar__";
      bar.setAttribute("role", "group");
      bar.setAttribute("aria-label", "自动答题控制");
      var grip = doc.createElement("span");
      grip.className = "ocs-c-grip";
      grip.textContent = "⋮";
      grip.title = "按住拖动";
      grip.setAttribute("aria-hidden", "true");
      var text = doc.createElement("div");
      text.className = "ocs-c-text";
      var state = doc.createElement("div");
      state.className = "ocs-c-state";
      var progress = doc.createElement("div");
      progress.className = "ocs-c-progress";
      text.appendChild(state);
      text.appendChild(progress);
      var btn = doc.createElement("button");
      btn.className = "ocs-c-toggle";
      btn.id = "__ocs_lsp_compat_toggle__";
      btn.type = "button";
      btn.addEventListener("click", function (ev) {
        try { if (ev) { ev.preventDefault(); ev.stopPropagation(); } } catch (e) {}
        if (Date.now() < (Number(SOLVER.suppressClickUntil) || 0)) return;
        if (!SOLVER.started) {
          SOLVER.started = true;
          SOLVER.paused = false;
          retryFailedBoxes();
        } else if (SOLVER.paused) {
          SOLVER.paused = false;
          retryFailedBoxes();
        } else {
          SOLVER.paused = true;
        }
        bridgeLog("control " + (SOLVER.paused ? "paused" : (SOLVER.started ? "running" : "idle")));
        paintControl();
        if (!SOLVER.paused) {
          if (typeof SOLVER.rescan === "function") {
            try { SOLVER.rescan(); } catch (e) {}
          }
          try { setTimeout(drainSolver, 0); } catch (e) {}
        }
      }, false);
      var collapse = doc.createElement("button");
      collapse.className = "ocs-c-collapse";
      collapse.type = "button";
      collapse.setAttribute("aria-label", "收起控制条");
      collapse.textContent = "−";
      collapse.addEventListener("click", function (ev) {
        try { if (ev) { ev.preventDefault(); ev.stopPropagation(); } } catch (e) {}
        if (Date.now() < (Number(SOLVER.suppressClickUntil) || 0)) return;
        SOLVER.uiCollapsed = true;
        bar.classList.add("ocs-c-collapsed");
        paintControl();
        try {
          setTimeout(function () {
            clampControlBar(bar);
            storeControlPosition(bar);
          }, 0);
        } catch (e) {}
      }, false);
      var bubble = doc.createElement("button");
      bubble.className = "ocs-c-bubble";
      bubble.type = "button";
      bubble.setAttribute("aria-label", "展开自动答题控制");
      bubble.innerHTML = '<span class="ocs-c-bicon">开</span><span class="ocs-c-bcount">答题</span>';
      bubble.addEventListener("click", function (ev) {
        try { if (ev) { ev.preventDefault(); ev.stopPropagation(); } } catch (e) {}
        if (Date.now() < (Number(SOLVER.suppressClickUntil) || 0)) return;
        SOLVER.uiCollapsed = false;
        bar.classList.remove("ocs-c-collapsed");
        paintControl();
        try {
          setTimeout(function () {
            clampControlBar(bar);
            storeControlPosition(bar);
          }, 0);
        } catch (e) {}
      }, false);
      bar.appendChild(grip);
      bar.appendChild(text);
      bar.appendChild(btn);
      bar.appendChild(collapse);
      bar.appendChild(bubble);
      doc.body.appendChild(bar);
      var saved = readControlPosition();
      if (SOLVER.uiCollapsed) bar.classList.add("ocs-c-collapsed");
      positionControlBar(bar, saved);
      attachControlDrag(bar);
      paintControl();
    }

    function paintControl() {
      var doc = TOP.document;
      if (!doc) return;
      var bar = doc.getElementById("__ocs_lsp_compat_bar__");
      if (!bar) return;
      var state = bar.querySelector(".ocs-c-state");
      var progress = bar.querySelector(".ocs-c-progress");
      var btn = bar.querySelector(".ocs-c-toggle");
      if (!state || !progress || !btn) return;
      var p = SOLVER.stats || {};
      var total = Number(p.total) || 0;
      var solved = Number(p.solved) || 0;
      var syncing = Date.now() - (Number(SOLVER.lastWriteAt) || 0) < SAVE_QUIET_MS;
      var extras = [];
      if (Number(p.low) > 0) extras.push("低置信 " + Number(p.low));
      if (Number(p.unverified) > 0) extras.push("待核 " + Number(p.unverified));
      if (Number(p.failed) > 0) extras.push("失败 " + Number(p.failed));
      if (Number(p.manual) > 0) extras.push("需手动 " + Number(p.manual));
      if (Number(p.saveUnconfirmed) > 0) extras.unshift("保存待确认 " + Number(p.saveUnconfirmed));
      var allAnswered = total > 0
        && solved + (Number(p.failed) || 0) + (Number(p.manual) || 0) >= total;
      if (!SOLVER.started) {
        state.textContent = "未开始";
        progress.textContent = "点开始后自动填答案";
        btn.textContent = "开始答题";
      } else if (SOLVER.paused) {
        state.textContent = "已暂停";
        progress.textContent = total
          ? "已填 " + solved + "/" + total + (extras.length ? " · " + extras.join(" · ") : "")
            + (syncing ? " · 保存中" : "")
          : "暂停中";
        btn.textContent = Number(p.failed) > 0 ? "重试失败" : "继续答题";
      } else {
        state.textContent = syncing && allAnswered ? "保存中…" : "答题中";
        progress.textContent = total
          ? "已填 " + solved + "/" + total + (extras.length ? " · " + extras.join(" · ") : "")
            + (syncing ? " · 保存中" : "")
          : "等待题目";
        btn.textContent = "暂停";
      }
      btn.classList.toggle("ocs-c-paused", !!(SOLVER.started && SOLVER.paused));
      var bubble = bar.querySelector(".ocs-c-bubble");
      if (bubble) {
        var bicon = bubble.querySelector(".ocs-c-bicon");
        var bcount = bubble.querySelector(".ocs-c-bcount");
        if (bicon && bcount) {
          if (!SOLVER.started) {
            bicon.textContent = "开始";
            bcount.textContent = total ? "0/" + total : "答题";
          } else if (SOLVER.paused) {
            bicon.textContent = "停";
            bcount.textContent = total ? solved + "/" + total : "暂停";
          } else {
            bicon.textContent = "答";
            bcount.textContent = total ? solved + "/" + total : "进行中";
          }
        }
      }
    }

    function removeControlBar() {
      try {
        var bar = TOP.document && TOP.document.getElementById("__ocs_lsp_compat_bar__");
        if (bar) bar.remove();
      } catch (e) {}
    }

    function bridgeLog(msg) {
      var m = "compat " + String(msg);
      try {
        if (window.OCSNative && typeof window.OCSNative.logFromJs === "function") {
          window.OCSNative.logFromJs(m);
        }
      } catch (e) {}
      try { if (window.console && console.log) console.log("[OCSCOMPAT] " + m); } catch (e) {}
    }
    function bridgeAvailable() {
      return !!(window.OCSNative && typeof window.OCSNative.request === "function");
    }
    function installBridgeCallback() {
      if (SOLVER.dispatch) {
        try {
          if (window.__OCS_LSP_GM_CB !== SOLVER.dispatch) {
            SOLVER.prevCb = window.__OCS_LSP_GM_CB;
            window.__OCS_LSP_GM_CB = SOLVER.dispatch;
          }
        } catch (e) {}
        return;
      }
      try { SOLVER.prevCb = window.__OCS_LSP_GM_CB; } catch (e) {}
      SOLVER.dispatch = function (id, payload) {
        try {
          if (id && SOLVER.pending && SOLVER.pending[id]) {
            var fn = SOLVER.pending[id];
            delete SOLVER.pending[id];
            fn(payload);
            return;
          }
        } catch (e) {}
        try {
          if (typeof SOLVER.prevCb === "function" && SOLVER.prevCb !== SOLVER.dispatch) {
            SOLVER.prevCb(id, payload);
          }
        } catch (e) {}
      };
      try { window.__OCS_LSP_GM_CB = SOLVER.dispatch; } catch (e) {}
    }
    function bridgePost(body, cb) {
      installBridgeCallback();
      var id = "ocsc" + (++SOLVER.seq);
      SOLVER.pending[id] = cb;
      try {
        window.OCSNative.request(id, "POST", BRIDGE_URL,
          JSON.stringify({
            "Content-Type": "application/json",
            "X-OCS-Bridge-Token": BRIDGE_TOKEN
          }),
          JSON.stringify(body), "60000");
      } catch (e) {
        try { delete SOLVER.pending[id]; } catch (e2) {}
        cb({ status: 0, error: String(e), responseText: "" });
      }
    }
    // Local-only diagnostics for the self-test page. The debug entry is
    // written by the private 127.0.0.1 bridge and never leaves the phone.
    function debugPost(label, data) {
      try {
        if (!bridgeAvailable()) return;
        installBridgeCallback();
        var id = "dbg" + (++SOLVER.seq);
        SOLVER.pending[id] = function () {};
        window.OCSNative.request(id, "POST", DEBUG_URL,
          JSON.stringify({
            "Content-Type": "application/json",
            "X-OCS-Bridge-Token": BRIDGE_TOKEN
          }),
          JSON.stringify({
            label: String(label || "debug"),
            page: String(location.href || ""),
            at: Date.now(),
            data: data
          }), "8000");
      } catch (e) {}
    }
    function drainSolver() {
      if (!bridgeAvailable() || !solverActive()) return;
      while (SOLVER.active < SOLVER.max && SOLVER.queue.length) {
        var job = SOLVER.queue.shift();
        SOLVER.active++;
        (function (job2) {
          bridgePost(job2.body, function (payload) {
            SOLVER.active--;
            try { setTimeout(drainSolver, 40); } catch (e) {}
            if (!solverActive()) {
              // Pause happened while the model was thinking. Do not write,
              // and let a later scan re-queue this question after resume.
              try { job2.box.__ocsCompatSolveQueued = false; } catch (e2) {}
              return;
            }
            queueWrite(async function () {
              try {
                var gap = nextWriteGap();
                if (gap > 0) await wait(gap);
                if (!solverActive()) {
                  job2.box.__ocsCompatSolveQueued = false;
                  return;
                }
                await handleJobResult(job2, payload);
              } catch (e) {
                bridgeLog("apply error " + e);
                try { job2.box.__ocsCompatSolveQueued = false; } catch (e2) {}
              }
            });
          });
        })(job);
      }
    }

    function isVisible(el) {
      try {
        var r = el.getBoundingClientRect();
        return r.width > 0 && r.height > 0;
      } catch (e) { return false; }
    }
    function escHtml(s) {
      return String(s == null ? "" : s)
        .replace(/&/g, "&amp;")
        .replace(/</g, "&lt;")
        .replace(/>/g, "&gt;");
    }
    function paraHtml(text) {
      var lines = String(text == null ? "" : text).replace(/\r\n?/g, "\n").split("\n");
      var out = "";
      for (var i = 0; i < lines.length; i++) {
        out += "<p>" + (lines[i] ? escHtml(lines[i]) : "<br>") + "</p>";
      }
      return out;
    }
    function setEditorValue(container, text) {
      var win = (container.ownerDocument && container.ownerDocument.defaultView) || window;
      // 1. UEditor instance, when the page exposes it.
      try {
        var UE = win.UE;
        var insts = UE && (UE.instants || UE.instances);
        if (insts) {
          for (var k in insts) {
            var ed = insts[k];
            var c = ed && ed.container;
            if (!c || !ed.setContent) continue;
            if (!container.contains(c) && !c.contains(container) && c !== container) continue;
            try {
              ed.setContent(paraHtml(text));
              if (ed.sync) ed.sync();
              if (ed.fireEvent) ed.fireEvent("contentchange");
              if (ed.body) {
                try {
                  if (ed.body.classList) ed.body.classList.remove("empty");
                  ed.body.setAttribute("placeholder-attr", "");
                  dispatchFieldEvents(ed.body, ed.body.ownerDocument.defaultView || win, text);
                } catch (e) {}
              }
              return true;
            } catch (e) {}
          }
        }
      } catch (e) {}
      // 2. A UEditor-like iframe body.
      try {
        var frames = container.querySelectorAll("iframe");
        for (var i = 0; i < frames.length; i++) {
          var fr = frames[i];
          if (!isVisible(fr)) continue;
          var d = fr.contentDocument;
          if (!d || !d.body) continue;
          d.body.innerHTML = paraHtml(text);
          dispatchFieldEvents(d.body, d.defaultView || win, text);
          var hta = container.querySelector(
            "#ueditor_textarea_editorValue,textarea[name=editorValue],textarea[id^=answer]"
          );
          if (hta) {
            try { hta.value = text; } catch (e) {}
            dispatchFieldEvents(hta, win, text);
          }
          return true;
        }
      } catch (e) {}
      // 3. contenteditable inside the editor container.
      var ce = null;
      try {
        ce = container.querySelector(
          "[contenteditable]:not([contenteditable=false]),.InpDIV,.ans-cc"
        );
      } catch (e) {}
      if (ce) {
        setFieldValue(ce, text);
        return true;
      }
      // 4. textarea / input inside the container.
      var fld = null;
      try { fld = container.querySelector("textarea,input:not([type=hidden])"); } catch (e) {}
      if (fld) {
        setFieldValue(fld, text);
        return true;
      }
      return false;
    }
    function editorContainers(box) {
      function collect(selector) {
        var els = [];
        try { els = box.querySelectorAll(selector); } catch (e) {}
        var got = [];
        for (var i = 0; i < els.length && got.length < 8; i++) {
          var el = els[i];
          if (isOurs(el)) continue;
          var inner = null;
          try {
            inner = el.querySelector(
              "iframe,textarea,[contenteditable]:not([contenteditable=false]),.InpDIV,input:not([type=hidden])"
            );
          } catch (e) {}
          if (!inner || !(isVisible(el) || isVisible(inner))) continue;
          got.push(el);
        }
        // Keep the outermost match when two candidates are nested.
        var out = [];
        for (var j = 0; j < got.length; j++) {
          var nested = false;
          for (var k = 0; k < got.length; k++) {
            if (j !== k && got[k].contains(got[j])) { nested = true; break; }
          }
          if (!nested) out.push(got[j]);
        }
        return out;
      }
      var primary = collect(".jdt.editorItem,.Briefanswer.editorBlank,.ans-editor-body,.eidtDiv");
      if (primary.length) return primary;
      var brief = collect(".Briefanswer");
      if (brief.length) return brief;
      return collect(".edui-editor");
    }
    function editableControls(box) {
      var out = [];
      var seen = [];
      var els = [];
      try {
        els = box.querySelectorAll(
          "textarea,"
          + "input:not([type]),input[type=text],input[type=search],input[type=email],input[type=number],input[type=tel],input[type=url],"
          + "[contenteditable]:not([contenteditable='false'])"
        );
      } catch (e) {}
      for (var i = 0; i < els.length && out.length < 8; i++) {
        var el = els[i];
        if (isOurs(el)) continue;
        if (el.disabled || el.readOnly) continue;
        if (!isVisible(el)) continue;
        if (seen.indexOf(el) >= 0) continue;
        seen.push(el);
        out.push(el);
      }
      if (!out.length) {
        var divs = [];
        try { divs = box.querySelectorAll(".InpDIV"); } catch (e2) {}
        for (var j = 0; j < divs.length && out.length < 8; j++) {
          var d = divs[j];
          if (isOurs(d) || !isVisible(d)) continue;
          if (seen.indexOf(d) >= 0) continue;
          seen.push(d);
          out.push(d);
        }
      }
      if (!out.length) {
        var editors = editorContainers(box);
        for (var k = 0; k < editors.length; k++) out.push(editors[k]);
      }
      return out;
    }
    function optionText(row) {
      if (row && row.__ocsText != null) return row.__ocsText;
      var el = row.querySelector(".answer_p");
      if (el) return textOf(el);
      return optionBody(row).text;
    }
    function normAnswerText(s) {
      return clean(s)
        .replace(/^[A-Ha-h]\s*[.．、,，;；:：)）]\s*/, "")
        .replace(/\s+/g, "")
        .toLowerCase();
    }
    function looksTrueFalse(rows) {
      if (!rows || rows.length !== 2) return false;
      var re = /^(?:对|错|正确|错误|是|否|√|×|✔|✘|true|false|t|f)$/i;
      var a = clean(optionText(rows[0]));
      var b = clean(optionText(rows[1]));
      return re.test(a) && re.test(b);
    }
    function cleanStemNoise(t) {
      return clean(t)
        .replace(/^\s*标记\s*/, "")
        .replace(/^\s*(单选题|多选题|判断题|填空题|简答题)\s*/, "");
    }
    function getStemText(box) {
      var el = box.querySelector(
        ".Py-m1-title .workTextWrap,.Py-m1-title,.timuStyle,.ans-cc,.stem,.tit p,.tit"
      );
      if (el) {
        var t = cleanStemNoise(textOf(el));
        if (t) return t;
      }
      var cand = box.querySelector("h3.mark_name,.mark_name,h3,.workTextWrap,.question-title");
      if (cand) return cleanStemNoise(textOf(cand));
      return cleanStemNoise(clean(String(box.textContent || ""))).slice(0, 1000);
    }
    function manualReasonFor(box, typeInfo) {
      try {
        if (box.querySelector('input[type=file]')) return "需要上传文件";
        var all = textOf(box);
        if (/(?:拍照|上传|提交).{0,10}(?:照片|图片|笔记|截图|附件|文件)|(?:照片|图片|截图).{0,6}(?:回答|上传|提交)/.test(all)) {
          return "需要拍照或上传";
        }
        var label = typeInfo && typeInfo.label ? typeInfo.label : "";
        if (label && /连线|排序|资料分析|听力|口语|视频题/.test(label)) return "题型暂不支持";
      } catch (e) {}
      return "";
    }
    function makeJob(box) {
      try {
        if (box.__ocsCompatSolved || box.__ocsCompatSolveQueued) return null;
        if (box.__ocsCompatSolveFinal) return null;
        if (box.__ocsCompatNextTry && Date.now() < box.__ocsCompatNextTry) return null;
        var typeInfo = findTypeInfo(box);
        var manual = manualReasonFor(box, typeInfo);
        if (manual) {
          box.__ocsCompatManual = manual;
          bridgeLog("manual " + (box.getAttribute("data") || "") + " " + manual);
          return null;
        }
        var label = typeInfo.label || "";
        var rows = getOptionRows(box);
        var kind = "";
        if (rows.length >= 1) {
          if (/多选/.test(label)) kind = "multiple";
          else if (/判断/.test(label)) kind = "judgement";
          else if (/单选/.test(label)) kind = "single";
          else if (looksTrueFalse(rows)) kind = "judgement";
          else kind = "single";
        } else {
          var controls = editableControls(box);
          if (!controls.length) return null;
          if (label && !/填空|简答|名词|论述|计算|分析|翻译|写作|其他/.test(label)) return null;
          kind = "completion";
        }
        var stem = getStemText(box);
        if (!stem) return null;
        var qid = String(box.getAttribute("data") || findQid(box) || "").trim();
        var body = { title: stem, options: "", type: kind };
        if (rows.length) {
          var opts = [];
          for (var i = 0; i < rows.length; i++) {
            opts.push(letterFor(rows[i], i) + ". " + optionText(rows[i]));
          }
          body.options = opts.join("\n");
        }
        return { qid: qid, kind: kind, body: body, box: box };
      } catch (e) {
        bridgeLog("make job error " + e);
        return null;
      }
    }
    function queueSolve(box) {
      if (!bridgeAvailable()) return;
      if (box.__ocsCompatSolved || box.__ocsCompatSolveQueued || box.__ocsCompatSolveFinal) return;
      if (box.__ocsCompatManual) return;
      var job = makeJob(box);
      if (!job) return;
      if (!solverActive()) return;
      box.__ocsCompatSolveQueued = true;
      SOLVER.queue.push(job);
      bridgeLog("queued " + job.qid + " " + job.kind);
      drainSolver();
    }
    function parseBridgeResult(payload) {
      if (!payload) return { ok: false, error: "no_payload" };
      if (payload.error) return { ok: false, error: "bridge_error " + payload.error };
      var status = Number(payload.status || 0);
      if (status < 200 || status >= 300) return { ok: false, error: "http_" + status };
      var data = null;
      try { data = JSON.parse(String(payload.responseText || "")); } catch (e) {}
      if (!data) return { ok: false, error: "bad_json" };
      if (!data.ok) return { ok: false, error: String(data.reason || data.error || "not_ok") };
      return { ok: true, data: data };
    }
    function failJob(job, reason) {
      var box = job.box;
      box.__ocsCompatSolveQueued = false;
      bridgeLog("failed " + job.qid + " " + job.kind + " " + reason);
      // A stopped answer service (or a transient HTTP/model error) must not
      // permanently lock the question. Only an answer that was returned and
      // could not be written into the page counts as a final failure.
      if (/^(?:bridge_error|http_|no_payload|bad_json|model_failed|model_unavailable|search_failed)/.test(String(reason || ""))) {
        box.__ocsCompatNextTry = Date.now() + 5000;
        return;
      }
      box.__ocsCompatSolveFails = (box.__ocsCompatSolveFails || 0) + 1;
      if (box.__ocsCompatSolveFails >= 2) {
        box.__ocsCompatSolveFinal = true;
      } else {
        box.__ocsCompatNextTry = Date.now() + 12000;
      }
    }
    function dismissKeyboard() {
      try {
        var ae = document.activeElement;
        if (ae && (ae.tagName === "INPUT" || ae.tagName === "TEXTAREA" || ae.isContentEditable)) {
          if (typeof ae.blur === "function") ae.blur();
        }
      } catch (e) {}
    }
    function dispatchFieldEvents(el, win, text) {
      try {
        var ev = null;
        try {
          ev = new win.InputEvent("input", { bubbles: true, cancelable: false, inputType: "insertText", data: text });
        } catch (e) {}
        if (!ev) ev = new win.Event("input", { bubbles: true, cancelable: false });
        el.dispatchEvent(ev);
      } catch (e) {}
      try { el.dispatchEvent(new win.Event("change", { bubbles: true })); } catch (e) {}
      try { el.dispatchEvent(new win.KeyboardEvent("keyup", { bubbles: true, key: "Unidentified" })); } catch (e) {}
    }
    function setFieldValue(el, value) {
      if (!el) return false;
      var text = String(value == null ? "" : value);
      var tag = String(el.tagName || "").toLowerCase();
      var win = (el.ownerDocument && el.ownerDocument.defaultView) || window;
      if (tag === "input" || tag === "textarea") {
        var proto = tag === "input" ? win.HTMLInputElement.prototype : win.HTMLTextAreaElement.prototype;
        var desc = null;
        try { desc = Object.getOwnPropertyDescriptor(proto, "value"); } catch (e) {}
        try {
          if (desc && desc.set) desc.set.call(el, text);
          else el.value = text;
        } catch (e2) {
          try { el.value = text; } catch (e3) {}
        }
        dispatchFieldEvents(el, win, text);
        return true;
      }
      // Editor containers (UEditor / .jdt / .Briefanswer / contenteditable hosts).
      var ceAttr = null;
      try { ceAttr = el.getAttribute("contenteditable"); } catch (e) {}
      var cls = String(el.className || "");
      var isEditorHost = /(^|\s)(jdt|Briefanswer|answer-editor|ans-editor-body|eidtDiv|edui-editor)(\s|$)/.test(cls)
        || /jdt|Briefanswer|ans-editor-body|eidtDiv|edui-editor/i.test(cls);
      if (isEditorHost && !(ceAttr && ceAttr !== "false")) {
        try {
          if (setEditorValue(el, text)) return true;
        } catch (e6) {}
      }
      try {
        el.textContent = text;
      } catch (e4) {
        try { el.innerHTML = text; } catch (e5) {}
      }
      dispatchFieldEvents(el, win, text);
      return true;
    }
    function completionParts(data) {
      var raw = data ? data.answer : "";
      if (raw == null) return [];
      if (Array.isArray(raw)) {
        return raw.map(function (x) { return String(x == null ? "" : x).trim(); });
      }
      var s = String(raw).trim();
      if (!s) return [];
      try {
        var arr = JSON.parse(s);
        if (Array.isArray(arr)) {
          return arr.map(function (x) { return String(x == null ? "" : x).trim(); });
        }
      } catch (e) {}
      return s.split(/\r?\n/).map(function (x) { return String(x).trim(); }).filter(Boolean);
    }
    function wait(ms) {
      return new Promise(function (resolve) { setTimeout(resolve, ms); });
    }
    function optionClickTargets(row) {
      var out = [];
      function add(el) {
        if (!el || out.indexOf(el) >= 0) return;
        out.push(el);
      }
      var input = row.__ocsInput || null;
      if (!input) {
        try { input = row.querySelector("input[type=radio],input[type=checkbox]"); } catch (e) {}
      }
      if (input) {
        add(input);
        var label = null;
        try { label = labelForInput(input); } catch (e) {}
        add(label);
        try {
          var wrap = input.closest ? input.closest("label") : null;
          add(wrap);
        } catch (e) {}
      }
      try { add(row.querySelector(".answer_p,.answerInfo,.centerSpan,.choose-desc,.answerText")); } catch (e) {}
      try { add(row.querySelector(".num_option,.num_option_dx,.No,.choose,.choose-opt,.option-letter")); } catch (e) {}
      add(row.__ocsClickEl || null);
      try {
        for (var ci = 0; ci < row.children.length && ci < 5; ci++) add(row.children[ci]);
      } catch (e) {}
      add(row);
      return out;
    }
    function optionRowSignature(row) {
      try {
        var out = [];
        var parent = row.parentElement;
        if (parent) out.push(String(parent.className || ""));
        var els = [row];
        var nodes = row.querySelectorAll("*");
        for (var i = 0; i < nodes.length && i < 12; i++) els.push(nodes[i]);
        for (var j = 0; j < els.length; j++) {
          var el = els[j];
          var checked = "";
          try { if (el.checked === true) checked = "1"; } catch (e) {}
          out.push(String(el.className || "") + "|"
            + String(el.getAttribute ? (el.getAttribute("aria-checked") || el.getAttribute("aria-selected") || "") : "") + "|"
            + String(el.getAttribute ? (el.getAttribute("data-selected") || "") : "") + "|" + checked
            + "|" + (function () {
              try {
                var win = (el.ownerDocument && el.ownerDocument.defaultView) || window;
                return String(win.getComputedStyle(el).backgroundColor || "");
              } catch (e) { return ""; }
            })());
        }
        return out.join(";");
      } catch (e) { return ""; }
    }
    function clickOptionTarget(el) {
      if (!el) return false;
      try { el.click(); return true; } catch (e) {}
      try {
        var win = (el.ownerDocument && el.ownerDocument.defaultView) || window;
        el.dispatchEvent(new MouseEvent("click", { bubbles: true, cancelable: true, view: win }));
        return true;
      } catch (e) {}
      return false;
    }
    function viewOf(el) {
      return (el && el.ownerDocument && el.ownerDocument.defaultView) || window;
    }
    function makeMouseLike(el, type) {
      var win = viewOf(el);
      var down = type === "pointerdown" || type === "mousedown";
      var opts = {
        bubbles: true,
        cancelable: true,
        view: win,
        button: 0,
        buttons: down ? 1 : 0
      };
      try {
        if (/^pointer/.test(type) && typeof win.PointerEvent === "function") {
          return new win.PointerEvent(type, Object.assign({
            pointerId: 1,
            pointerType: "touch",
            isPrimary: true
          }, opts));
        }
      } catch (e) {}
      try { return new win.MouseEvent(type, opts); } catch (e) {}
      try { return new win.Event(type, { bubbles: true, cancelable: true }); } catch (e) {}
      return null;
    }
    function dispatchMouseLike(el, types) {
      for (var i = 0; i < types.length; i++) {
        try {
          var ev = makeMouseLike(el, types[i]);
          if (ev) el.dispatchEvent(ev);
        } catch (e) {}
      }
    }
    function dispatchTouchLike(el) {
      var win = viewOf(el);
      try {
        var r = el.getBoundingClientRect ? el.getBoundingClientRect() : { left: 0, top: 0, width: 0, height: 0 };
        var x = r.left + r.width / 2;
        var y = r.top + r.height / 2;
        if (typeof win.Touch === "function" && typeof win.TouchEvent === "function") {
          var t = new win.Touch({
            identifier: Date.now(),
            target: el,
            clientX: x,
            clientY: y,
            pageX: x + (win.pageXOffset || 0),
            pageY: y + (win.pageYOffset || 0)
          });
          el.dispatchEvent(new win.TouchEvent("touchstart", {
            bubbles: true, cancelable: true,
            touches: [t], targetTouches: [t], changedTouches: [t]
          }));
          el.dispatchEvent(new win.TouchEvent("touchend", {
            bubbles: true, cancelable: true,
            touches: [], targetTouches: [], changedTouches: [t]
          }));
          return;
        }
      } catch (e) {}
      // Some old WebViews expose touch handlers but not the Touch constructor.
      dispatchMouseLike(el, ["touchstart", "touchend"]);
    }
    async function waitOutcome(row, rows, want, baseline, timeoutMs) {
      var deadline = Date.now() + timeoutMs;
      while (Date.now() < deadline) {
        await wait(50);
        if (!solverActive()) return { paused: true };
        if (isSelected(row, rows) === want) return { selected: true };
        if (optionRowSignature(row) !== baseline) return { mutated: true };
      }
      if (!solverActive()) return { paused: true };
      if (isSelected(row, rows) === want) return { selected: true };
      if (optionRowSignature(row) !== baseline) return { mutated: true };
      return {};
    }
    async function settleMutation(row, rows, want) {
      await wait(220);
      if (!solverActive()) return { ok: false, error: "paused" };
      if (isSelected(row, rows) === want) return { ok: true, changed: 1, verified: true };
      return { ok: true, changed: 1, verified: false };
    }
    async function settleRowSelected(actionAt, verified) {
      if (actionAt) {
        SOLVER.lastWriteActionAt = actionAt;
        SOLVER.lastWriteAt = actionAt;
        // Keep a gap between two page modifications so the page's own answer
        // AJAX calls do not overwrite or drop each other.
        var left = actionAt + WRITE_GAP_MS - Date.now();
        if (left > 0) await wait(left);
      }
      return { ok: true, changed: actionAt ? 1 : 0, verified: verified !== false };
    }
    async function selectRowState(row, want, rows) {
      if (!row) return { ok: false, error: "no_row" };
      if (isSelected(row, rows) === want) return { ok: true, changed: 0, verified: true };
      var targets = optionClickTargets(row);
      for (var i = 0; i < targets.length; i++) {
        if (!solverActive()) return { ok: false, error: "paused" };
        var target = targets[i];
        var before = optionRowSignature(row);
        var actionAt = Date.now();
        clickOptionTarget(target);
        var out = await waitOutcome(row, rows, want, before, 500);
        if (out.paused) return { ok: false, error: "paused" };
        if (out.selected) return await settleRowSelected(actionAt, true);
        if (out.mutated) {
          var mut1 = await settleMutation(row, rows, want);
          if (!mut1.ok) return mut1;
          return await settleRowSelected(actionAt, mut1.verified);
        }
        await wait(300);

        // Mobile pages sometimes wire the option to touchstart/touchend only.
        // A normal .click() is ignored there, so try one synthetic touch tap.
        actionAt = Date.now();
        dispatchTouchLike(target);
        out = await waitOutcome(row, rows, want, before, 380);
        if (out.paused) return { ok: false, error: "paused" };
        if (out.selected) return await settleRowSelected(actionAt, true);
        if (out.mutated) {
          var mut2 = await settleMutation(row, rows, want);
          if (!mut2.ok) return mut2;
          return await settleRowSelected(actionAt, mut2.verified);
        }
        await wait(300);

        // Some tap libraries need the pointer/mouse down+up pair before the
        // final click. Do not send a click if the pair already selected it.
        actionAt = Date.now();
        dispatchMouseLike(target, ["pointerdown", "mousedown", "pointerup", "mouseup"]);
        await wait(120);
        if (!solverActive()) return { ok: false, error: "paused" };
        if (isSelected(row, rows) === want) return await settleRowSelected(actionAt, true);
        await wait(300);
        actionAt = Date.now();
        clickOptionTarget(target);
        out = await waitOutcome(row, rows, want, before, 480);
        if (out.paused) return { ok: false, error: "paused" };
        if (out.selected) return await settleRowSelected(actionAt, true);
        if (out.mutated) {
          var mut3 = await settleMutation(row, rows, want);
          if (!mut3.ok) return mut3;
          return await settleRowSelected(actionAt, mut3.verified);
        }
      }
      return { ok: false, error: "option_not_selected" };
    }
    function rowForLetter(box, letter) {
      return rowForLetterInRows(getOptionRows(box), letter);
    }
    function rowForLetterInRows(rows, letter) {
      for (var i = 0; i < rows.length; i++) {
        if (letterFor(rows[i], i) === letter) return rows[i];
      }
      return null;
    }
    async function applyChoice(box, data, kind) {
      var rows = getOptionRows(box);
      if (!rows.length) return { ok: false, error: "no_options" };
      var answer = String(data && data.answer != null ? data.answer : "").trim();
      if (!answer) return { ok: false, error: "empty_answer" };
      var letters = "";
      var compact = answer.toUpperCase().replace(/[^A-H]/g, "");
      if (/^[A-H]+$/.test(answer.toUpperCase())) {
        letters = compact;
      } else {
        var target = normAnswerText(answer);
        for (var i = 0; i < rows.length; i++) {
          var ot = normAnswerText(optionText(rows[i]));
          if (ot && target && (ot === target || ot.indexOf(target) >= 0 || target.indexOf(ot) >= 0)) {
            letters = letterFor(rows[i], i);
            break;
          }
        }
        if (!letters) {
          var first = answer.toUpperCase().match(/[A-H]/);
          if (first && kind !== "multiple") letters = first[0];
        }
      }
      if (!letters) return { ok: false, error: "unmatched_answer" };
      var uniq = {};
      var want = "";
      for (var l = 0; l < letters.length; l++) {
        var ch = letters.charAt(l);
        if (!uniq[ch]) {
          uniq[ch] = true;
          want += ch;
        }
      }
      if (kind !== "multiple" && want.length > 1) {
        // The bridge should return a single letter for single/judgement.
        return { ok: false, error: "multiple_letters_for_single" };
      }
      var changed = 0;
      var verified = true;
      var wanted = want.split("");
      for (var w = 0; w < wanted.length; w++) {
        var stepRows = getOptionRows(box);
        var row = rowForLetterInRows(stepRows, wanted[w]);
        if (!row) return { ok: false, error: "unmatched_answer" };
        var res = await selectRowState(row, true, stepRows);
        if (res.error === "paused") return res;
        if (!res.ok) return res;
        changed += res.changed || 0;
        if (res.verified === false) verified = false;
      }
      // Remove stale selections as well (multi-select pages can keep them;
      // single-choice radios normally clear automatically).
      var allRows = getOptionRows(box);
      for (var k = 0; k < allRows.length; k++) {
        var letter = letterFor(allRows[k], k);
        if (!letter || want.indexOf(letter) >= 0) continue;
        if (!isSelected(allRows[k], allRows)) continue;
        var off = await selectRowState(allRows[k], false, allRows);
        if (off.error === "paused") return off;
        changed += off.changed || 0;
        if (off.verified === false) verified = false;
      }
      await wait(140);
      if (!solverActive()) return { ok: false, error: "paused" };
      var got = [];
      var currentRows = getOptionRows(box);
      for (var z = 0; z < currentRows.length; z++) {
        if (isSelected(currentRows[z], currentRows)) got.push(letterFor(currentRows[z], z));
      }
      var gotKey = got.join("").split("").sort().join("");
      var wantKey = want.split("").sort().join("");
      if (gotKey !== wantKey) {
        if (verified) return { ok: false, error: "verify_mismatch", got: gotKey };
        verified = false;
      }
      try { syncBox(box); } catch (e) {}
      bridgeLog("verify " + String(box.getAttribute("data") || "")
        + " want=" + want + " got=" + got.join("") + (verified ? "" : " unverified"));
      return { ok: true, changed: changed, letters: want, verified: verified };
    }
    function triggerCompletionSave(box) {
      var btn = null;
      try {
        btn = box.querySelector(".forceSaveBtn,[onclick*='saveQuestion']");
      } catch (e) {}
      if (!btn || isOurs(btn)) return "";
      try {
        if (!isVisible(btn)) return "";
      } catch (e) {}
      try {
        btn.click();
        SOLVER.lastWriteActionAt = Date.now();
        SOLVER.lastWriteAt = SOLVER.lastWriteActionAt;
        return "save-button";
      } catch (e) {}
      return "";
    }
    async function applyCompletion(box, data) {
      var controls = editableControls(box);
      if (!controls.length) return { ok: false, error: "no_controls" };
      var parts = completionParts(data);
      if (!parts.length) return { ok: false, error: "empty_parts" };
      var count = 0;
      for (var i = 0; i < controls.length && i < parts.length; i++) {
        setFieldValue(controls[i], parts[i]);
        count++;
      }
      try { dismissKeyboard(); } catch (e) {}
      // Let the editor (UEditor) synchronize its hidden textarea before the
      // page's per-question save button reads it.
      if (count > 0) {
        await wait(300);
        if (!solverActive()) return { ok: false, error: "paused" };
      }
      var saveTarget = triggerCompletionSave(box);
      return {
        ok: count > 0, filled: count, need: parts.length, fields: controls.length,
        verified: count > 0, saveTarget: saveTarget
      };
    }
    function debugHtml(el, limit) {
      try {
        if (!el) return "";
        var clone = el.cloneNode(true);
        var junk = clone.querySelectorAll("[data-ocs-compat],script,style,svg,path");
        for (var i = 0; i < junk.length; i++) {
          try { junk[i].parentNode.removeChild(junk[i]); } catch (e) {}
        }
        var imgs = clone.querySelectorAll("img,image");
        for (var j = 0; j < imgs.length; j++) {
          try { imgs[j].setAttribute("src", "[img]"); imgs[j].removeAttribute("srcset"); } catch (e) {}
        }
        var html = clone.outerHTML || "";
        var max = limit || 45000;
        return html.length > max ? html.slice(0, max) + "...(truncated)" : html;
      } catch (e) { return ""; }
    }
    function maybeSendDomDebug(entries) {
      if (SOLVER.debugDomSent) return;
      SOLVER.debugDomSent = true;
      try {
        var samples = [];
        var seen = {};
        for (var i = 0; i < entries.length && samples.length < 6; i++) {
          var box = entries[i].box;
          var ti = findTypeInfo(box);
          var label = (ti && ti.label) || "";
          var key = /多选/.test(label) ? "multiple"
            : /判断/.test(label) ? "judgement"
              : /填空|简答|名词|论述|计算|分析|翻译|写作/.test(label) ? "text"
                : /单选/.test(label) ? "single" : (label || "unknown");
          if (seen[key] && samples.length > 0) continue;
          seen[key] = true;
          samples.push({
            qid: String(box.getAttribute("data") || findQid(box) || ""),
            type: label,
            native: !!findNativeReason(box),
            rows: getOptionRows(box).length,
            html: debugHtml(box, 30000)
          });
        }
        debugPost("dom", {
          href: String(location.href || ""),
          width: window.innerWidth,
          height: window.innerHeight,
          count: entries.length,
          samples: samples
        });
      } catch (e) {}
    }
    function maybeDebugFailure(box, data, res) {
      if (SOLVER.debugFails >= 5) return;
      SOLVER.debugFails++;
      try {
        var rows = getOptionRows(box);
        var items = [];
        for (var i = 0; i < rows.length && i < 8; i++) {
          var row = rows[i];
          var input = row.__ocsInput || null;
          items.push({
            letter: letterFor(row, i),
            cls: String(row.className || ""),
            selected: isSelected(row, rows),
            bg: (function () {
              try {
                var win = (row.ownerDocument && row.ownerDocument.defaultView) || window;
                return String(win.getComputedStyle(row).backgroundColor || "");
              } catch (e) { return ""; }
            })(),
            input: input ? (String(input.tagName || "") + " checked=" + !!input.checked) : "",
            targets: optionClickTargets(row).map(function (el) {
              try {
                return String(el.tagName || "").toLowerCase()
                  + (el.id ? "#" + el.id : "")
                  + (el.className ? "." + String(el.className).replace(/\s+/g, ".") : "");
              } catch (e) { return "?"; }
            }),
            html: debugHtml(row, 2500)
          });
        }
        debugPost("apply_fail", {
          qid: String(box.getAttribute("data") || ""),
          answer: data ? String(data.answer == null ? "" : data.answer).slice(0, 80) : "",
          confidence: data ? String(data.confidence || "") : "",
          kind: res && res.kind ? res.kind : "",
          error: res && res.error ? String(res.error) : "",
          box: debugHtml(box, 30000),
          rows: items
        });
      } catch (e) {}
    }
    async function handleJobResult(job, payload) {
      var box = job.box;
      if (!box) return;
      if (!solverActive()) {
        box.__ocsCompatSolveQueued = false;
        return;
      }
      var parsed = parseBridgeResult(payload);
      if (!parsed.ok) {
        failJob(job, parsed.error);
        return;
      }
      var data = parsed.data;
      if (String(data.confidence || "").toLowerCase() === "low") box.__ocsCompatLow = true;
      var beforeApply = Date.now();
      var res;
      if (job.kind === "completion") res = await applyCompletion(box, data);
      else res = await applyChoice(box, data, job.kind);
      if (res && typeof res === "object") res.kind = job.kind;
      if (!solverActive() || (res && res.error === "paused")) {
        box.__ocsCompatSolveQueued = false;
        return;
      }
      if (!res || !res.ok) {
        maybeDebugFailure(box, data, res);
        failJob(job, (res && res.error) || "apply_failed");
        return;
      }
      var actionAt = Number(SOLVER.lastWriteActionAt) || 0;
      var saveAck = null;
      if (actionAt >= beforeApply) {
        saveAck = await waitForSaveAck(actionAt, SAVE_ACK_WAIT_MS);
        // This also covers text answers, whose per-question save button may
        // have been clicked just before this function resumed.
        var gapLeft = actionAt + WRITE_GAP_MS - Date.now();
        if (gapLeft > 0) await wait(gapLeft);
        if (!saveAck) box.__ocsCompatSaveUnverified = true;
        try {
          if (!saveAck) {
            SOLVER.debugSaveMissing = (Number(SOLVER.debugSaveMissing) || 0) + 1;
          } else {
            SOLVER.debugSaveAckSent = (Number(SOLVER.debugSaveAckSent) || 0) + 1;
          }
          if ((!saveAck && SOLVER.debugSaveMissing <= 12)
              || (saveAck && SOLVER.debugSaveAckSent <= 3)) {
            var recent = [];
            var events = SOLVER.netEvents || [];
            for (var ei = 0; ei < events.length; ei++) {
              var ev = events[ei];
              if (Number(ev.at) < actionAt - 250) continue;
              if (ev.method === "GET") continue;
              recent.push({
                at: ev.at, method: ev.method, url: String(ev.url || "").slice(0, 220),
                status: ev.status, done: ev.done
              });
              if (recent.length >= 8) break;
            }
            debugPost("save", {
              qid: job.qid, kind: job.kind, actionAt: actionAt,
              hidden: hiddenAnswerInfo(box),
              saveTarget: res.saveTarget || "",
              ack: saveAck ? {
                url: String(saveAck.url || "").slice(0, 220),
                status: saveAck.status, done: !!saveAck.done
              } : null,
              events: recent
            });
          }
        } catch (e) {}
      }
      box.__ocsCompatSolved = true;
      box.__ocsCompatSolveQueued = false;
      if (res.verified === false) box.__ocsCompatUnverified = true;
      bridgeLog("answered " + job.qid + " " + job.kind + " src=" + String(data.source || "?")
        + (res.letters ? " letters=" + res.letters : "")
        + (res.filled ? " filled=" + res.filled + "/" + res.fields : "")
        + (actionAt >= beforeApply ? (saveAck ? " save=ack" : " save=unconfirmed") : ""));
    }

    function shouldSkipCompatPage() {
      var href = "";
      try { href = String(TOP.location.href || ""); } catch (e) {}
      // The "查看详情" result page also uses .singleQuesId, but it is read-only
      // and has its own navigation buttons. Never put the answer control strip
      // on top of it.
      return /(?:look-detail|isDetail=true|exam-analysis|exam-result|answer-detail)/i.test(href);
    }
    function cleanupCompatBoxes() {
      for (var d = 0; d < docs.length; d++) {
        var boxes = [];
        try { boxes = docs[d].doc.querySelectorAll(".singleQuesId"); } catch (e) {}
        for (var i = 0; i < boxes.length; i++) {
          try { disposeMapping(boxes[i]); } catch (e) {}
        }
      }
    }
    function scanPage() {
    if (shouldSkipCompatPage()) {
      removeControlBar();
      cleanupCompatBoxes();
      return "status skip-result-page";
    }
    var entries = [];
    for (var d = 0; d < docs.length; d++) {
      var doc = docs[d].doc;
      try { installNetWatch(doc.defaultView); } catch (e) {}
      var boxes = [];
      try { boxes = doc.querySelectorAll(".singleQuesId"); } catch (e) {}
      for (var b = 0; b < boxes.length; b++) {
        entries.push({ box: boxes[b], doc: doc, frame: docs[d] });
      }
    }
    if (!entries.length) {
      removeControlBar();
      var emptyStatus = "status boxes=0 docs=" + docs.length
        + " bridge=" + (bridgeAvailable() ? 1 : 0);
      if (TOP.__ocsLspCompatStatus !== emptyStatus) {
        try { TOP.__ocsLspCompatStatus = emptyStatus; } catch (e) {}
        return emptyStatus;
      }
      return "";
    }

    SOLVER.boxes = [];
    for (var bxi = 0; bxi < entries.length; bxi++) SOLVER.boxes.push(entries[bxi].box);
    maybeSendDomDebug(entries);
    ensureControlBar();
    var info = {
      top: "",
      frames: [],
      boxes: []
    };
    try { info.top = String(TOP.location.href || ""); } catch (e) {}
    for (var f = 0; f < docs.length; f++) info.frames.push(String(docs[f].href || "").slice(0, 160));

    var applied = 0;
    var addedAny = false;
    var fillHtmlUsed = 0;
    var nativeCount = 0;

    for (var e = 0; e < entries.length; e++) {
      var box = entries[e].box;
      var doc2 = entries[e].doc;
      var idx = e;
      var qid = findQid(box);
      var hadData = false;
      try { hadData = !!String(box.getAttribute("data") || "").trim(); } catch (err) {}
      if (!qid) qid = "ocs" + idx;
      var nativeReason = findNativeReason(box);
      var native = !!nativeReason;
      if (native) nativeCount++;
      var typeInfo = findTypeInfo(box);
      var rows = getOptionRows(box);
      var boxInfo = {
        qid: qid,
        hadData: hadData,
        native: native,
        nativeReason: nativeReason,
        boxClass: classSummary(box, 120),
        classes: boxClasses(box),
        type: typeInfo.label || "",
        typeInput: typeInfo.input || "",
        rows: rows.length,
        rowsHtml: [],
        children: boxStructure(box),
        controls: describesControls(box),
        hidden: hiddenAnswerInfo(box)
      };
      if (native) {
        info.boxes.push(boxInfo);
        queueSolve(box);
        continue;
      }

      if (!hadData) {
        try { box.setAttribute("data", qid); addedAny = true; } catch (err) {}
      }
      if (ensureStem(box, doc2)) addedAny = true;
      if (ensureType(box, doc2, typeInfo)) addedAny = true;

      var optRes = ensureOptions(box, doc2);
      if (optRes && optRes.count) applied++;
      for (var r = 0; r < rows.length && r < 8; r++) {
        var t = rows[r].querySelector(".answer_p");
        var lt = letterFor(rows[r], r);
        boxInfo.rowsHtml.push(lt + (isSelected(rows[r], rows) ? "*" : "") + ":" + optionText(rows[r]).slice(0, 40));
      }
      if (!rows.length && fillHtmlUsed < 6) {
        boxInfo.html = htmlSnippet(box);
        fillHtmlUsed++;
      }
      info.boxes.push(boxInfo);
      queueSolve(box);
    }

    var stats = {
      total: entries.length, solved: 0, low: 0, failed: 0, manual: 0,
      unverified: 0, saveUnconfirmed: 0
    };
    for (var st = 0; st < entries.length; st++) {
      var sb = entries[st].box;
      if (sb.__ocsCompatSolved) stats.solved++;
      if (sb.__ocsCompatLow) stats.low++;
      if (sb.__ocsCompatSolveFinal) stats.failed++;
      if (sb.__ocsCompatManual) stats.manual++;
      if (sb.__ocsCompatUnverified) stats.unverified++;
      if (sb.__ocsCompatSaveUnverified) stats.saveUnconfirmed++;
    }
    SOLVER.stats = stats;
    paintControl();

    // A stable structural signature lets us log once per page/question set instead
    // of on every 2.5s poll.
    var sigParts = [];
    for (var s = 0; s < info.boxes.length; s++) {
      var bi = info.boxes[s];
      sigParts.push(bi.qid + ":" + (bi.native ? 1 : 0) + ":" + bi.nativeReason + ":" + bi.rows
        + ":" + (bi.rowsHtml ? bi.rowsHtml.join("|") : "") + ":" + bi.html);
      if (s >= 11) break;
    }
    var sig = info.top + "|" + info.frames.length + "|" + sigParts.join("|");
    var lastSig = "";
    try { lastSig = String(TOP.__ocsLspCompatSig || ""); } catch (e) {}
    if (lastSig !== sig) {
      try { TOP.__ocsLspCompatSig = sig; } catch (e) {}
      var diagOut = "diag " + JSON.stringify(info);
      if (diagOut.length > 18000) diagOut = diagOut.slice(0, 18000) + "...(truncated)";
      return diagOut;
    }
    var status = "status boxes=" + info.boxes.length + " native=" + nativeCount
      + " applied=" + applied + " queue=" + SOLVER.queue.length + " active=" + SOLVER.active
      + " bridge=" + (bridgeAvailable() ? 1 : 0);
    if (TOP.__ocsLspCompatStatus !== status) {
      try { TOP.__ocsLspCompatStatus = status; } catch (e) {}
      return status;
    }
    return "ok";
    }
    SOLVER.rescan = scanPage;
    return scanPage();
  } catch (e) {
    return "error " + String(e);
  }
})();

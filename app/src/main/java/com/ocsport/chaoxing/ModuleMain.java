package com.ocsport.chaoxing;

import android.os.SystemClock;
import android.util.Log;
import android.webkit.WebView;
import android.webkit.WebViewClient;

import java.lang.reflect.Constructor;
import java.lang.reflect.Method;
import java.util.Collections;
import java.util.Map;
import java.util.WeakHashMap;

import org.json.JSONArray;

import io.github.libxposed.api.XposedModule;
import io.github.libxposed.api.XposedModuleInterface.PackageReadyParam;

/**
 * LSPosed module entry. Scope is pinned to com.chaoxing.mobile via META-INF/xposed/scope.list.
 * Injects the OCS userscript (MIT) into chaoxing WebViews. The userscript is injected with
 * WebView.evaluateJavascript rather than eval/new Function so it is not blocked by page CSP.
 */
public class ModuleMain extends XposedModule {
    private static final String TAG = "OcsLsposed";
    private static final String TARGET_PACKAGE = "com.chaoxing.mobile";
    private static final String BRIDGE_NAME = "OCSNative";
    private static final long INJECT_DELAY_MS = 2200L;
    private static final long INJECT_RETRY_MS = 6000L;
    private static final long QUIZ_WATCH_POLL_MS = 2500L;
    private static final long QUIZ_WATCH_MAX_MS = 15L * 60L * 1000L;
    private static final long DISCOVERY_POLL_MS = 1500L;
    private static final long DISCOVERY_MAX_MS = 2L * 60L * 1000L;

    private final Map<WebView, OcsBridge> bridges = Collections.synchronizedMap(new WeakHashMap<>());
    private final Map<WebView, Boolean> quizWatchers = Collections.synchronizedMap(new WeakHashMap<>());
    private final Map<WebView, Boolean> discoveries = Collections.synchronizedMap(new WeakHashMap<>());
    private final Map<WebView, String> discoveredUrls = Collections.synchronizedMap(new WeakHashMap<>());
    private final Map<WebView, String> lastCheckResults = Collections.synchronizedMap(new WeakHashMap<>());

    /** Runs inside the page. Returns 'go' only once, when this is a chaoxing page with a ready DOM. */
    private static final String CHECK_JS = "(function(){try{"
            + "var h=String(location.hostname||'');"
            + "if(h.indexOf('chaoxing.com')<0)return 'host';"
            // 同一个 WebView 里如果页面内容被前端换掉、OCS 面板消失，允许重新注入一次。
            + "if(window.__OCS_LSP_INJECTED__){"
            + "try{if(document.getElementById('__ocs_lsp_panel__'))return 'done';}catch(e){}"
            + "if(String(window.__OCS_LSP_URL__||'')===String(location.href||''))return 'done';"
            + "window.__OCS_LSP_INJECTED__=false;}"
            + "var u=String(location.href||'').toLowerCase();"
            + "var q=u.indexOf('/mooc2/work/dowork')>=0||u.indexOf('/mooc2/exam/preview')>=0||"
            + "u.indexOf('/work/dohomeworknew')>=0||u.indexOf('/exam/test/reversionteststartnew')>=0||"
            + "u.indexOf('/exam/test?')>=0||u.indexOf('/page/quiz/stu/answerquestion')>=0;"
            // 考试页可能由安全验证/前端跳转后才出现，URL 不认识时按题面 DOM 再判断一次。
            + "if(!q){try{q=!!document.querySelector('.questionLi,.question-item,.examPaper_subject,.left-question-list');}catch(e){}}"
            + "if(!q){"
            + "var diag='';"
            + "try{var ds=String(location.origin||'')+String(location.pathname||'');"
            + "if(window.__OCS_LSP_DIAG__!==ds){window.__OCS_LSP_DIAG__=ds;"
            + "var cls=[];var els=document.querySelectorAll('[class]');"
            + "for(var i=0;i<els.length&&cls.length<12;i++){var c=String(els[i].className||'').trim();"
            + "if(c){var one=c.split(/\\s+/)[0];if(cls.indexOf(one)<0)cls.push(one);}}"
            + "var ifs=[];var fs=document.querySelectorAll('iframe');"
            + "for(var j=0;j<fs.length&&ifs.length<3;j++){ifs.push(String(fs[j].getAttribute('src')||'').slice(0,180));}"
            + "diag=' notquizurl='+String(location.href||'')+' | class='+cls.join(',')+' | iframe='+ifs.join(' ; ');}"
            + "}catch(e){diag=' notquizdiagerr';}"
            + "return 'notquiz'+diag;}"
            + "if(!window.OCSNative)return 'bridge';"
            + "if(document.readyState!=='interactive'&&document.readyState!=='complete')return 'loading';"
            + "window.__OCS_LSP_INJECTED__=true;"
            + "window.__OCS_LSP_URL__=String(location.href||'');"
            + "return 'go';"
            + "}catch(e){return 'err';}})()";

    private static final String DEFAULTS_JS = "(function(){try{"
            // 手机端默认手动开始，进入作业/考试不再自动作答。
            + "window.__OCS_LSP_MANUAL_START__=true;"
            + "var d={'cx.new.study.enableMedia':false,'cx.new.study.enablePPT':false,"
            + "'cx.new.study.enableChapterTest':false,'cx.new.study.enableHyperlink':false,"
            + "'cx.new.study.autoJumpToUnFinishJob':false,"
            + "'common.settings.upload':'nomove'};"
            + "for(var k in d){try{if(window.GM_getValue(k,undefined)===undefined){window.GM_setValue(k,d[k]);}}catch(e){}}"
            // 只保留刷题面板：如果 OCS 以前记住的是使用教程/课程学习/阅读/积分课面板，改回全局设置。
            + "try{var rn={'common.guide':1,'cx.guide':1,'cx.new.study':1,'cx.new.auto-read':1,'cx.jfk.study':1};"
            + "window.GM_getTab(function(t){try{var n=String((t&&t['_current_panel_name_'])||'');"
            + "if(rn[n]||/使用教程|使用提示|课程学习|自动阅读|积分课/.test(n)){t['_current_panel_name_']='common.settings';window.GM_saveTab(t);}}catch(e){}});"
            + "}catch(e){}"
            // 本机答题服务（默认 http://127.0.0.1:18765）的 OCS 题库配置。
            // 把下面的占位符替换成你自己的本机令牌，并让答题服务校验同一个值。
            // 不要把真实令牌提交到仓库。
            // 只在 OCS 未配置或配置为空时写入，用户自己配置的题库不会被覆盖。
            + "var ocsw=[{\"name\":\"本地题库+大模型\","
            + "\"homepage\":\"http://127.0.0.1:18765/\","
            + "\"url\":\"http://127.0.0.1:18765/answer\","
            + "\"method\":\"post\",\"type\":\"GM_xmlhttpRequest\","
            + "\"contentType\":\"json\",\"responseType\":\"json\","
            + "\"headers\":{\"Content-Type\":\"application/json\","
            + "\"X-OCS-Bridge-Token\":\"REPLACE_WITH_YOUR_LOCAL_BRIDGE_TOKEN\"},"
            + "\"data\":{\"title\":\"${title}\",\"options\":\"${options}\",\"type\":\"${type}\"},"
            + "\"handler\":\"return (res) => res && res.answer ? [res.question || '', res.answer] : undefined\"}];"
            + "var ak='common.settings.answererWrappers';"
            + "var old=window.GM_getValue(ak,undefined);"
            + "if(old===undefined||old===null||(Array.isArray(old)&&old.length===0)){window.GM_setValue(ak,ocsw);}"
            // 手机端首次升级：改用底部手机面板，并默认收成右下角小胶囊。
            // 只迁移一次，之后用户自己展开/收起的状态会被保留。
            + "if(window.innerWidth<=760){"
            + "try{if(window.GM_getValue('common.mobileUiV2',false)!==true){"
            + "window.GM_setValue('render.panel.desktopLayout',false);"
            + "window.GM_setValue('render.panel.visual','minimize');"
            + "window.GM_setValue('render.panel.edgeMinimize',false);"
            + "window.GM_setValue('render.panel.fontsize',13);"
            + "window.GM_setValue('common.mobileUiV2',true);"
            + "}}catch(e){}"
            + "}"
            + "}catch(e){}})()";

    private static final String TRACE_JS = "(function(){try{"
            + "if(window.OCSNative&&window.OCSNative.logFromJs){"
            + "window.OCSNative.logFromJs('ocs sequence executed: '+String(location.hostname||''));"
            + "}}catch(e){}})()";

    @Override
    public void onPackageReady(PackageReadyParam param) {
        try {
            String pkg = param.getPackageName();
            if (!TARGET_PACKAGE.equals(pkg)) {
                log(Log.INFO, TAG, "skip package: " + pkg);
                return;
            }
            log(Log.INFO, TAG, "onPackageReady: " + pkg);
            ClassLoader loader = param.getClassLoader();
            if (loader == null) loader = getClass().getClassLoader();
            try {
                hookLoadUrl(loader, false);
                hookLoadUrl(loader, true);
            } catch (Throwable t) {
                log(Log.ERROR, TAG, "hookLoadUrl failed", t);
            }
            hookPageFinished(loader);
            hookWebViewConstructors(loader);
            log(Log.INFO, TAG, "hook installation attempted");
        } catch (Throwable t) {
            log(Log.ERROR, TAG, "onPackageReady failed", t);
        }
    }

    /**
     * Hooks WebView.loadUrl(String) and, when withHeaders is true, loadUrl(String, Map).
     * The bridge is attached before the navigation starts; injection is also retried after
     * navigation because many WebViewClients override onPageFinished without calling super.
     */
    private void hookLoadUrl(ClassLoader loader, boolean withHeaders) {
        try {
            Class<?> webViewClass = Class.forName("android.webkit.WebView", true, loader);
            Method loadUrl = withHeaders
                    ? webViewClass.getDeclaredMethod("loadUrl", String.class, Map.class)
                    : webViewClass.getDeclaredMethod("loadUrl", String.class);
            hook(loadUrl)
                    .setPriority(PRIORITY_DEFAULT)
                    .intercept(chain -> {
                        WebView view = null;
                        String url = null;
                        try {
                            Object self = chain.getThisObject();
                            if (self instanceof WebView) {
                                view = (WebView) self;
                                url = (String) chain.getArg(0);
                                Log.i(TAG, "loadUrl view=" + view.hashCode()
                                        + " url=" + abbreviate(url, 220));
                                if (isChaoxingUrl(url)) ensureBridge(view, loader);
                            }
                        } catch (Throwable t) {
                            log(Log.ERROR, TAG, "loadUrl pre-hook failed", t);
                        }
                        Object result = chain.proceed();
                        try {
                            if (view != null && isChaoxingUrl(url)) scheduleInject(view);
                        } catch (Throwable t) {
                            log(Log.ERROR, TAG, "loadUrl post-hook failed", t);
                        }
                        return result;
                    });
            log(Log.INFO, TAG, "hooked WebView.loadUrl" + (withHeaders ? "(headers)" : ""));
        } catch (Throwable t) {
            log(Log.ERROR, TAG, "hookLoadUrl(" + withHeaders + ") failed", t);
        }
    }

    private void hookPageFinished(ClassLoader loader) {
        try {
            Class<?> clientClass = Class.forName("android.webkit.WebViewClient", true, loader);
            Method onPageFinished = clientClass.getDeclaredMethod("onPageFinished", WebView.class, String.class);
            hook(onPageFinished)
                    .setPriority(PRIORITY_DEFAULT)
                    .intercept(chain -> {
                        Object result = chain.proceed();
                        try {
                            Object self = chain.getThisObject();
                            if (self instanceof WebViewClient) {
                                WebView view = (WebView) chain.getArg(0);
                                String url = (String) chain.getArg(1);
                                if (view != null && isChaoxingUrl(url)) {
                                    ensureBridge(view, loader);
                                    scheduleInject(view);
                                }
                            }
                        } catch (Throwable t) {
                            log(Log.ERROR, TAG, "onPageFinished hook failed", t);
                        }
                        return result;
                    });
            log(Log.INFO, TAG, "hooked WebViewClient.onPageFinished");
        } catch (Throwable t) {
            log(Log.ERROR, TAG, "hookPageFinished failed", t);
        }
    }

    private boolean isChaoxingUrl(String url) {
        if (url == null) return false;
        String u = url.toLowerCase();
        return (u.startsWith("http://") || u.startsWith("https://")) && u.contains("chaoxing.com");
    }

    /**
     * 有些考试项目（例如整卷预览）会新建 WebView，内部加载不一定经过 Java 的 loadUrl。
     * 监听 WebView 构造并在短时间内检查 URL，发现 chaoxing 页面后补挂桥并启动持续检测。
     */
    private void hookWebViewConstructors(ClassLoader loader) {
        try {
            Class<?> webViewClass = Class.forName("android.webkit.WebView", true, loader);
            int hooked = 0;
            for (Constructor<?> ctor : webViewClass.getDeclaredConstructors()) {
                try {
                    hook(ctor).setPriority(PRIORITY_DEFAULT).intercept(chain -> {
                        Object result = chain.proceed();
                        try {
                            Object self = chain.getThisObject();
                            if (self instanceof WebView) {
                                discoverChaoxing((WebView) self, loader,
                                        SystemClock.uptimeMillis() + DISCOVERY_MAX_MS);
                            }
                        } catch (Throwable t) {
                            log(Log.ERROR, TAG, "webview constructor discovery failed", t);
                        }
                        return result;
                    });
                    hooked++;
                } catch (Throwable t) {
                    log(Log.ERROR, TAG, "hook WebView constructor failed", t);
                }
            }
            log(Log.INFO, TAG, "hooked WebView constructors: " + hooked);
        } catch (Throwable t) {
            log(Log.ERROR, TAG, "hookWebViewConstructors failed", t);
        }
    }

    private void discoverChaoxing(final WebView view, final ClassLoader loader, final long deadline) {
        synchronized (discoveries) {
            if (discoveries.containsKey(view)) return;
            discoveries.put(view, Boolean.TRUE);
        }
        pollDiscovery(view, loader, deadline);
    }

    private void pollDiscovery(final WebView view, final ClassLoader loader, final long deadline) {
        try {
            if (SystemClock.uptimeMillis() >= deadline) {
                discoveries.remove(view);
                return;
            }
            view.postDelayed(() -> {
                try {
                    String url = view.getUrl();
                    if (url != null) {
                        String previous;
                        synchronized (discoveredUrls) {
                            previous = discoveredUrls.put(view, url);
                        }
                        if (!url.equals(previous)) {
                            Log.i(TAG, "discovery view=" + view.hashCode()
                                    + " url=" + abbreviate(url, 220));
                        }
                    }
                    if (url != null && isChaoxingUrl(url)) {
                        discoveries.remove(view);
                        ensureBridge(view, loader);
                        scheduleInject(view);
                        return;
                    }
                } catch (Throwable t) {
                    log(Log.ERROR, TAG, "discovery getUrl failed", t);
                }
                pollDiscovery(view, loader, deadline);
            }, DISCOVERY_POLL_MS);
        } catch (Throwable t) {
            discoveries.remove(view);
            log(Log.ERROR, TAG, "pollDiscovery failed", t);
        }
    }

    private OcsBridge ensureBridge(WebView view, ClassLoader loader) {
        try {
            synchronized (bridges) {
                OcsBridge existing = bridges.get(view);
                if (existing != null) return existing;
                String apkPath = null;
                try {
                    apkPath = getModuleApplicationInfo().sourceDir;
                } catch (Throwable ignored) {
                }
                if (apkPath == null) apkPath = view.getContext().getPackageCodePath();
                OcsBridge bridge = new OcsBridge(view, apkPath);
                view.addJavascriptInterface(bridge, BRIDGE_NAME);
                bridges.put(view, bridge);
                log(Log.INFO, TAG, "bridge attached");
                return bridge;
            }
        } catch (Throwable t) {
            log(Log.ERROR, TAG, "attachBridge failed", t);
            return null;
        }
    }

    private void scheduleInject(final WebView view) {
        try {
            synchronized (quizWatchers) {
                if (quizWatchers.containsKey(view)) return;
                quizWatchers.put(view, Boolean.TRUE);
            }
            Log.i(TAG, "quiz watch start view=" + view.hashCode());
            view.postDelayed(() -> inject(view), INJECT_DELAY_MS);
            view.postDelayed(() -> inject(view), INJECT_RETRY_MS);
            watchQuizPage(view, SystemClock.uptimeMillis() + QUIZ_WATCH_MAX_MS);
        } catch (Throwable t) {
            log(Log.ERROR, TAG, "scheduleInject failed", t);
        }
    }

    /**
     * 同一个 WebView 里，考试页可能在完成安全验证或前端跳转后才出现，不会再次触发 loadUrl。
     * 这里持续做轻量检测；只有页面 URL 或题面 DOM 确认是刷题页时，CHECK_JS 才允许注入 OCS。
     */
    private void watchQuizPage(final WebView view, final long deadline) {
        try {
            if (SystemClock.uptimeMillis() >= deadline) {
                quizWatchers.remove(view);
                return;
            }
            view.postDelayed(() -> {
                try {
                    inject(view);
                } catch (Throwable t) {
                    log(Log.ERROR, TAG, "quiz watch inject failed", t);
                }
                watchQuizPage(view, deadline);
            }, QUIZ_WATCH_POLL_MS);
        } catch (Throwable t) {
            quizWatchers.remove(view);
            log(Log.ERROR, TAG, "watchQuizPage failed", t);
        }
    }

    private void inject(final WebView view) {
        try {
            view.post(() -> {
                try {
                    view.evaluateJavascript(CHECK_JS, value -> {
                        try {
                            String result = decodeJsString(value);
                            boolean changed;
                            synchronized (lastCheckResults) {
                                String previous = lastCheckResults.put(view, result);
                                changed = !result.equals(previous);
                            }
                            if (changed) {
                                Log.i(TAG, "check view=" + view.hashCode()
                                        + " url=" + abbreviate(safeGetUrl(view), 220)
                                        + " -> " + abbreviate(result, 420));
                            }
                            if (result.startsWith("notquiz")) {
                                injectCompat(view);
                                return;
                            }
                            if (!"go".equals(result)) {
                                log(Log.INFO, TAG, "inject skipped: " + result + " view=" + view.hashCode());
                                return;
                            }
                            OcsBridge bridge = bridges.get(view);
                            if (bridge == null) {
                                log(Log.WARN, TAG, "inject skipped: bridge missing");
                                return;
                            }
                            final String polyfill = bridge.getPolyfill();
                            final String script = bridge.getOcsScript();
                            if (polyfill == null || polyfill.isEmpty() || script == null || script.isEmpty()) {
                                log(Log.ERROR, TAG, "inject skipped: asset empty");
                                return;
                            }
                            // The userscript has top-level `return;` statements. It must run inside
                            // a function body; evaluateJavascript executes a classic script, so wrap it.
                            final String wrappedScript = "(function(){\n" + script + "\n})();";
                            view.evaluateJavascript(polyfill, ignored -> {
                                try {
                                    view.evaluateJavascript(DEFAULTS_JS, ignored2 -> {
                                        try {
                                            view.evaluateJavascript(wrappedScript, ignored3 -> {
                                                try {
                                                    view.evaluateJavascript(TRACE_JS, null);
                                                    Log.i(TAG, "OCS injected view=" + view.hashCode());
                                                } catch (Throwable t) {
                                                    log(Log.ERROR, TAG, "trace failed", t);
                                                }
                                            });
                                        } catch (Throwable t) {
                                            log(Log.ERROR, TAG, "ocs script evaluate failed", t);
                                        }
                                    });
                                } catch (Throwable t) {
                                    log(Log.ERROR, TAG, "defaults evaluate failed", t);
                                }
                            });
                        } catch (Throwable t) {
                            log(Log.ERROR, TAG, "inject callback failed", t);
                        }
                    });
                } catch (Throwable t) {
                    log(Log.ERROR, TAG, "evaluateJavascript failed", t);
                }
            });
        } catch (Throwable t) {
            log(Log.ERROR, TAG, "inject failed", t);
        }
    }

    /**
     * The self-test / preview pages we have seen put the real question DOM inside a
     * same-origin iframe that CHECK_JS (top frame only) does not recognise, while the
     * top URL is not one of the known quiz routes. Inject a small compatibility shim
     * there. It converts the real options to the structure understood by the module's
     * answer flow, and can also answer fill/short-answer fields through the existing
     * localhost answer bridge.
     */
    private void injectCompat(final WebView view) {
        try {
            OcsBridge bridge = bridges.get(view);
            if (bridge == null) bridge = ensureBridge(view, null);
            if (bridge == null) {
                Log.i(TAG, "compat skipped: bridge missing view=" + view.hashCode());
                return;
            }
            final String compat = bridge.getCompatScript();
            if (compat == null || compat.isEmpty()) {
                Log.e(TAG, "compat skipped: asset empty");
                return;
            }
            view.evaluateJavascript(compat, value -> {
                try {
                    String result = decodeJsString(value);
                    if (result.startsWith("diag ") || result.startsWith("status ")
                            || result.startsWith("applied ") || result.startsWith("error ")) {
                        String label = "compat[" + view.hashCode() + "]";
                        Log.i(TAG, label + " url=" + abbreviate(safeGetUrl(view), 180));
                        logLong(label, result);
                    }
                } catch (Throwable t) {
                    Log.e(TAG, "compat callback failed", t);
                }
            });
        } catch (Throwable t) {
            Log.e(TAG, "injectCompat failed", t);
        }
    }

    /** evaluateJavascript delivers a JSON-encoded string; decode it for readable logs. */
    private static String decodeJsString(String value) {
        if (value == null) return "";
        try {
            return new JSONArray("[" + value + "]").getString(0);
        } catch (Throwable ignored) {
            return value;
        }
    }

    private static String abbreviate(String value, int max) {
        if (value == null) return "";
        if (value.length() <= max) return value;
        return value.substring(0, max) + "...";
    }

    private static String safeGetUrl(WebView view) {
        try {
            return view.getUrl();
        } catch (Throwable t) {
            return "";
        }
    }

    private static void logLong(String tag, String value) {
        if (value == null) return;
        int chunk = 2800;
        for (int i = 0; i < value.length(); i += chunk) {
            int end = Math.min(value.length(), i + chunk);
            Log.i(TAG, tag + ": " + value.substring(i, end));
        }
    }
}

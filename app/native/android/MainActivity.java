package com.kaisflow.garden;

import android.content.Intent;
import android.content.res.Configuration;
import android.graphics.Color;
import android.net.Uri;
import android.os.Build;
import android.os.Bundle;
import android.os.PowerManager;
import android.provider.Settings;
import android.util.Log;
import android.view.Window;
import android.webkit.JavascriptInterface;
import android.view.inputmethod.InputMethodManager;
import android.webkit.WebView;
import androidx.core.view.WindowCompat;
import androidx.core.view.WindowInsetsControllerCompat;
import com.getcapacitor.BridgeActivity;
import com.getcapacitor.Plugin;
import com.getcapacitor.annotation.CapacitorPlugin;
import com.kaisflow.garden.widgets.LockScreen;
import com.kaisflow.garden.widgets.WidgetActions;
import com.kaisflow.garden.widgets.WidgetBridge;
import org.json.JSONObject;

/**
 * Kai's Flow shell activity (M1b). CI copies this over Capacitor's generated MainActivity
 * (.github/workflows/android.yml). Capacitor's SystemBars keeps the page clear of the status bar,
 * the navigation bar and the keyboard by padding the window; the strips that padding leaves show
 * the window background. This paints them in the page's own colour, which the web app reports
 * through `KaisFlowShell.setChrome` (lib/platform.ts: on load and on every Day/Night change), so
 * they read as part of the page. @capacitor/status-bar can't: its background colour is a no-op
 * from Android 15, where edge-to-edge is enforced.
 */
public class MainActivity extends BridgeActivity {

    private int pageColor;
    private boolean lightPage;

    @Override
    protected void onCreate(Bundle savedInstanceState) {
        registerPlugin(Shell.class);
        registerPlugin(WidgetBridge.class); // window.KaisFlowWidgets: the home-screen widgets' snapshot and ticks
        registerPlugin(LockScreen.LockBridge.class); // window.KaisFlowLock: the Now Bar, the Day strip, the Top 3 lock widget
        // A restored activity, or a launch from Recents after the process died, replays the intent
        // that first opened it: drop a share's text so it isn't captured a second time.
        Intent launch = getIntent();
        if (launch != null && (savedInstanceState != null || (launch.getFlags() & Intent.FLAG_ACTIVITY_LAUNCHED_FROM_HISTORY) != 0)) {
            launch.removeExtra(Intent.EXTRA_TEXT);
            launch.removeExtra(Intent.EXTRA_SUBJECT);
            if (SharingLink.route(launch.getDataString()) != null) launch.setData(null);
            launch.removeExtra(WidgetActions.EXTRA_PATH); // nor a widget's tap run twice
        }
        super.onCreate(savedInstanceState); // BridgeActivity hands the launch intent to onNewIntent below
        // Until the page reports its own colour: paper, or night paper when the phone is dark
        // (res/values*/kf_colors.xml, also the theme's window background).
        pageColor = getColor(R.color.kf_page);
        lightPage = (getResources().getConfiguration().uiMode & Configuration.UI_MODE_NIGHT_MASK) != Configuration.UI_MODE_NIGHT_YES;
        if (bridge != null) bridge.getWebView().setBackgroundColor(pageColor); // no white flash before the first paint
    }

    /**
     * The share sheet (the SEND intent filter CI adds to the manifest, .github/workflows/android.yml).
     * Shared text goes to the page's own share route, `/share?text&title` — the one the installed
     * web app's share_target uses (features/capture/SharePage), which files it to the Inbox. An open
     * page navigates in place (`window.kaisFlowOpen`, App.tsx) and keeps its state; a page that isn't
     * up yet (a cold start: BridgeActivity calls this from onCreate) loads the route instead.
     */
    @Override
    protected void onNewIntent(Intent intent) {
        super.onNewIntent(intent);
        if (bridge != null && intent != null && Intent.ACTION_VIEW.equals(intent.getAction())) {
            String route = SharingLink.route(intent.getDataString());
            if (route != null) {
                openFromWidget(route);
                intent.setData(null);
                return;
            }
        }
        if (bridge != null && intent != null && intent.hasExtra(WidgetActions.EXTRA_PATH)) {
            openFromWidget(intent.getStringExtra(WidgetActions.EXTRA_PATH));
            intent.removeExtra(WidgetActions.EXTRA_PATH); // a restore from Recents doesn't replay it
            return;
        }
        if (bridge == null || intent == null || !Intent.ACTION_SEND.equals(intent.getAction())) return;
        CharSequence text = intent.getCharSequenceExtra(Intent.EXTRA_TEXT);
        CharSequence title = intent.getCharSequenceExtra(Intent.EXTRA_SUBJECT);
        if (text == null && title == null) return; // e.g. a file shared as a stream: just open the app
        Uri.Builder share = Uri.parse(bridge.getLocalUrl()).buildUpon().path("/share");
        if (text != null) share.appendQueryParameter("text", text.toString());
        if (title != null) share.appendQueryParameter("title", title.toString());
        Uri url = share.build();
        String path = url.getEncodedPath() + "?" + url.getEncodedQuery();
        WebView webView = bridge.getWebView();
        webView.evaluateJavascript(
            "typeof kaisFlowOpen === 'function' && kaisFlowOpen(" + JSONObject.quote(path) + ")",
            (handled) -> {
                boolean inPage = "true".equals(handled);
                Log.i("KaisFlowShare", (inPage ? "page " : "load ") + path);
                if (!inPage) webView.loadUrl(url.toString());
            }
        );
    }

    /**
     * A tap on a home-screen widget (widgets/KfWidget.open): a route, maybe with `?kfAction=` (Capture,
     * talk, Paper, Ask, Start focus, Plan, Shut down…). An open page runs it in place
     * (`window.__kfWidgetOpen`, features/widgets/bridge.ts); a page not up yet loads the route, where
     * the notification actions' `kfAction` reader runs it. Capture wants the keyboard up: a focus()
     * from script doesn't raise it in a WebView, so the shell asks for it.
     */
    private void openFromWidget(String path) {
        if (path == null || !path.startsWith("/")) return;
        WebView webView = bridge.getWebView();
        webView.evaluateJavascript(
            "(typeof __kfWidgetOpen === 'function' && __kfWidgetOpen(" + JSONObject.quote(path) + ")) || " +
            "(typeof kaisFlowOpen === 'function' && kaisFlowOpen(" + JSONObject.quote(path) + "))",
            (handled) -> {
                boolean inPage = "true".equals(handled);
                Log.i("KfWidget", (inPage ? "page " : "load ") + path);
                if (!inPage) webView.loadUrl(Uri.parse(bridge.getLocalUrl()).buildUpon().encodedPath("").build() + path);
                if (path.contains("kfAction=capture")) {
                    webView.postDelayed(() -> {
                        webView.requestFocus();
                        InputMethodManager imm = getSystemService(InputMethodManager.class);
                        if (imm != null) imm.showSoftInput(webView, InputMethodManager.SHOW_IMPLICIT);
                    }, inPage ? 250 : 1500);
                }
            }
        );
    }

    @Override
    public void onConfigurationChanged(Configuration newConfig) {
        super.onConfigurationChanged(newConfig); // SystemBars puts the bars back to the phone's theme here
        applyChrome();
    }

    void setChrome(int color, boolean light) {
        pageColor = color;
        lightPage = light;
        applyChrome();
    }

    @SuppressWarnings("deprecation")
    private void applyChrome() {
        Window window = getWindow();
        window.getDecorView().setBackgroundColor(pageColor);
        if (Build.VERSION.SDK_INT < Build.VERSION_CODES.VANILLA_ICE_CREAM) {
            // Before Android 15 the bars may still draw a background of their own.
            window.setStatusBarColor(pageColor);
            window.setNavigationBarColor(pageColor);
        }
        WindowInsetsControllerCompat bars = WindowCompat.getInsetsController(window, window.getDecorView());
        bars.setAppearanceLightStatusBars(lightPage); // a light page gets dark icons
        bars.setAppearanceLightNavigationBars(lightPage);
    }

    /** `window.KaisFlowShell` for the page. A plugin, because plugins load before the first page does. */
    @CapacitorPlugin(name = "KaisFlowShell")
    public static class Shell extends Plugin {

        @Override
        public void load() {
            getBridge().getWebView().addJavascriptInterface(this, "KaisFlowShell");
        }

        /** `color` is `#RRGGBB`; `light` = a light page (Day). Called from the page on a binder thread. */
        @JavascriptInterface
        public void setChrome(String color, boolean light) {
            final int parsed;
            try {
                parsed = Color.parseColor(color);
            } catch (IllegalArgumentException e) {
                return;
            }
            getActivity().runOnUiThread(() -> ((MainActivity) getActivity()).setChrome(parsed, light));
        }

        /**
         * Battery optimisation is off for the app (notif 2026-10-26). Stock Android fires an exact alarm
         * in Doze regardless; Samsung's sleeping apps and other makers' battery savers hold or drop a
         * closed app's reminders unless this is off. Settings → Notifications → This phone.
         */
        @JavascriptInterface
        public boolean backgroundAllowed() {
            PowerManager power = getContext().getSystemService(PowerManager.class);
            return power == null || power.isIgnoringBatteryOptimizations(getContext().getPackageName());
        }

        /** Android's own "Allow to run in the background?" (REQUEST_IGNORE_BATTERY_OPTIMIZATIONS, android-native.sh), else its list. */
        @JavascriptInterface
        public void openBackgroundSettings() {
            getActivity().runOnUiThread(() -> {
                try {
                    getActivity().startActivity(new Intent(Settings.ACTION_REQUEST_IGNORE_BATTERY_OPTIMIZATIONS, Uri.parse("package:" + getContext().getPackageName())));
                } catch (RuntimeException e) {
                    try {
                        getActivity().startActivity(new Intent(Settings.ACTION_IGNORE_BATTERY_OPTIMIZATION_SETTINGS));
                    } catch (RuntimeException ignored) {
                        // no such screen on this phone
                    }
                }
            });
        }
    }
}

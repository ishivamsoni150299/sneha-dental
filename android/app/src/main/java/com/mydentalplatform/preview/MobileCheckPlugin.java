package com.mydentalplatform.preview;

import android.app.AlertDialog;
import android.webkit.*;
import com.getcapacitor.*;
import com.getcapacitor.annotation.CapacitorPlugin;
import java.util.concurrent.atomic.AtomicBoolean;

/** A separate challenge surface without Capacitor, app data or a JavaScript interface. */
@CapacitorPlugin(name="MobileCheck")
public final class MobileCheckPlugin extends Plugin {
    private AlertDialog dialog;

    @PluginMethod public void verify(PluginCall call) {
        String site=call.getString("site","");
        if (!site.matches("[a-zA-Z0-9_-]{10,100}")) { call.reject("Unavailable"); return; }
        getActivity().runOnUiThread(() -> {
            if (dialog!=null || getActivity().isFinishing()) { call.reject("Unavailable"); return; }
            WebView web=new WebView(getActivity());
            WebSettings settings=web.getSettings();
            settings.setAllowFileAccess(false);
            settings.setAllowContentAccess(false);
            settings.setMixedContentMode(WebSettings.MIXED_CONTENT_NEVER_ALLOW);
            settings.setJavaScriptCanOpenWindowsAutomatically(false);
            settings.setGeolocationEnabled(false);
            settings.setJavaScriptEnabled(true);
            settings.setDomStorageEnabled(true);
            CookieManager.getInstance().setAcceptThirdPartyCookies(web,false);
            web.setWebViewClient(new WebViewClient(){
                @Override public boolean shouldOverrideUrlLoading(WebView view, WebResourceRequest request) {
                    return request.isForMainFrame() || !"https".equals(request.getUrl().getScheme())
                        || !"challenges.cloudflare.com".equals(request.getUrl().getEncodedAuthority());
                }
            });
            var done=new AtomicBoolean();
            var modal=new AlertDialog.Builder(getActivity()).setTitle("Security check")
                .setView(web).setNegativeButton("Cancel",null).create();
            dialog=modal;
            modal.setOnDismissListener(event -> {
                dialog=null;
                if (done.compareAndSet(false,true)) call.reject("Check cancelled");
                web.stopLoading();
                web.destroy();
            });
            modal.show();
            web.loadDataWithBaseURL("https://mobile-check.mydentalplatform.com/",
                "<!doctype html><meta name=viewport content='width=device-width, initial-scale=1'>"+
                "<meta http-equiv='Content-Security-Policy' content=\"default-src 'none'; script-src https://challenges.cloudflare.com; frame-src https://challenges.cloudflare.com; style-src 'unsafe-inline'; connect-src https://challenges.cloudflare.com; base-uri 'none'; form-action 'none'\">"+
                "<script src='https://challenges.cloudflare.com/turnstile/v0/api.js' async defer></script>"+
                "<p>Complete the check to request a text. You can cancel and use email instead.</p>"+
                "<form><div class='cf-turnstile' data-size='compact' data-action='patient_mobile' data-sitekey='"+site+"'></div></form>",
                "text/html","UTF-8",null);
            web.postDelayed(() -> {
                if (done.compareAndSet(false,true)) {
                    call.reject("Check timed out");
                    modal.dismiss();
                }
            },60000);
            web.postDelayed(new Runnable(){
                @Override public void run(){
                    if (done.get() || !modal.isShowing()) return;
                    // Read the widget API even if the hidden form input is absent.
                    // Treat the opaque response as data. Only server Siteverify can accept it.
                    web.evaluateJavascript("document.querySelector('[name=cf-turnstile-response]')?.value || window.turnstile?.getResponse?.()", value -> {
                        if (done.get() || !modal.isShowing()) return;
                        String token = "";
                        if (value != null && value.startsWith("\"")) {
                            try {
                                Object decoded = new org.json.JSONTokener(value).nextValue();
                                if (decoded instanceof String text) token = text;
                            } catch (org.json.JSONException ignored) { /* No usable response yet. */ }
                        }
                        if (!token.trim().isEmpty() && token.length() <= 2048) {
                            done.set(true);
                            JSObject result=new JSObject();
                            result.put("token",token);
                            call.resolve(result);
                            modal.dismiss();
                        } else web.postDelayed(this,400);
                    });
                }
            },400);
        });
    }

    @Override protected void handleOnDestroy() {
        if (dialog!=null) dialog.dismiss();
    }
}

package com.salon.barbersystem;

import android.Manifest;
import android.annotation.SuppressLint;
import android.app.PendingIntent;
import android.content.BroadcastReceiver;
import android.content.Context;
import android.content.Intent;
import android.content.IntentFilter;
import android.net.Uri;
import android.os.Build;
import android.os.Handler;
import android.os.Looper;
import android.print.PrintAttributes;
import android.print.PrintManager;
import android.telephony.SmsManager;
import android.telephony.SubscriptionInfo;
import android.telephony.SubscriptionManager;
import android.util.Base64;
import android.view.ViewGroup;
import android.webkit.WebView;
import android.webkit.WebViewClient;
import android.widget.Toast;

import androidx.core.content.FileProvider;

import com.getcapacitor.JSArray;
import com.getcapacitor.JSObject;
import com.getcapacitor.PermissionState;
import com.getcapacitor.Plugin;
import com.getcapacitor.PluginCall;
import com.getcapacitor.PluginMethod;
import com.getcapacitor.annotation.CapacitorPlugin;
import com.getcapacitor.annotation.Permission;
import com.getcapacitor.annotation.PermissionCallback;

import java.io.File;
import java.io.FileOutputStream;
import java.io.OutputStream;
import java.util.ArrayList;
import java.util.List;
import java.util.Map;
import java.util.concurrent.ConcurrentHashMap;
import java.util.concurrent.atomic.AtomicInteger;

/**
 * واجهة أصلية محدودة: طباعة HTML، مشاركة نص، فتح ملف مُصدَّر، وتنبيه قصير.
 * لا يُحقن أي كائن في نطاق الـWebView؛ تُستدعى الطرق صراحةً عبر Capacitor فقط.
 */
@CapacitorPlugin(
        name = "SalonNative",
        permissions = {
                @Permission(alias = "sms", strings = {Manifest.permission.SEND_SMS}),
                @Permission(alias = "phone", strings = {Manifest.permission.READ_PHONE_STATE})
        }
)
public class SalonNativePlugin extends Plugin {

    private static final String SMS_SENT_ACTION = "SALON_SMS_SENT";
    private static final Map<Integer, SmsRequest> SMS_REQUESTS = new ConcurrentHashMap<>();
    private static final AtomicInteger SMS_SEQ = new AtomicInteger(1000);
    private BroadcastReceiver smsReceiver;

    private static class SmsRequest {
        PluginCall call;
        int remaining;
        boolean failed;
        boolean done;
    }

    private Context context() {
        return getBridge().getContext();
    }

    @PluginMethod
    public void canPrint(PluginCall call) {
        JSObject result = new JSObject();
        result.put("value", true);
        call.resolve(result);
    }

    @PluginMethod
    public void printHtml(PluginCall call) {
        String jobName = call.getString("jobName", "Report");
        String html = call.getString("html", "");
        getActivity().runOnUiThread(() -> {
            try {
                print(jobName, html == null ? "" : html);
                call.resolve();
            } catch (Throwable t) {
                call.reject("print_failed", t.getMessage());
            }
        });
    }

    @PluginMethod
    public void openFile(PluginCall call) {
        String name = safeName(call.getString("fileName"));
        String mime = call.getString("mime", "application/octet-stream");
        String base64 = call.getString("base64", "");
        getActivity().runOnUiThread(() -> {
            try {
                File dir = new File(context().getCacheDir(), "exports");
                if (!dir.exists() && !dir.mkdirs()) throw new IllegalStateException("mkdir failed");
                File out = new File(dir, name);
                byte[] data = Base64.decode(base64, Base64.DEFAULT);
                OutputStream os = new FileOutputStream(out);
                try { os.write(data); } finally { os.close(); }
                openWithExternalApp(out, mime);
                call.resolve();
            } catch (Throwable t) {
                call.reject("open_file_failed", t.getMessage());
            }
        });
    }

    @PluginMethod
    public void shareText(PluginCall call) {
        String subject = call.getString("subject", "");
        String text = call.getString("text", "");
        getActivity().runOnUiThread(() -> {
            try {
                Intent send = new Intent(Intent.ACTION_SEND);
                send.setType("text/plain");
                send.putExtra(Intent.EXTRA_SUBJECT, subject);
                send.putExtra(Intent.EXTRA_TEXT, text);
                context().startActivity(Intent.createChooser(send, subject.isEmpty() ? "مشاركة" : subject));
                call.resolve();
            } catch (Throwable t) {
                call.reject("share_failed", t.getMessage());
            }
        });
    }

    /* ------------------------------- إرسال SMS ------------------------------- */

    @PluginMethod
    public void canSendSms(PluginCall call) {
        JSObject result = new JSObject();
        result.put("value", context().getPackageManager().hasSystemFeature(
                android.content.pm.PackageManager.FEATURE_TELEPHONY));
        call.resolve(result);
    }

    @PluginMethod
    public void listSmsSubscriptions(PluginCall call) {
        if (getPermissionState("phone") != PermissionState.GRANTED) {
            requestPermissionForAlias("phone", call, "phonePermissionCallback");
            return;
        }
        doListSubscriptions(call);
    }

    @PermissionCallback
    private void phonePermissionCallback(PluginCall call) {
        if (getPermissionState("phone") == PermissionState.GRANTED) {
            doListSubscriptions(call);
        } else {
            call.reject("phone_permission_denied", "لم يُمنح إذن قراءة الشرائح");
        }
    }

    private void doListSubscriptions(PluginCall call) {
        try {
            SubscriptionManager manager = SubscriptionManager.from(context());
            List<SubscriptionInfo> infos = manager.getActiveSubscriptionInfoList();
            JSArray list = new JSArray();
            if (infos != null) {
                for (SubscriptionInfo info : infos) {
                    JSObject item = new JSObject();
                    item.put("subscriptionId", info.getSubscriptionId());
                    item.put("simSlotIndex", info.getSimSlotIndex());
                    item.put("carrierName", String.valueOf(info.getCarrierName()));
                    item.put("displayName", String.valueOf(info.getDisplayName()));
                    String number = "";
                    try { number = info.getNumber() == null ? "" : info.getNumber(); } catch (Throwable ignored) { }
                    item.put("number", number);
                    list.put(item);
                }
            }
            JSObject result = new JSObject();
            result.put("subscriptions", list);
            call.resolve(result);
        } catch (Throwable t) {
            call.reject("subscriptions_failed", t.getMessage());
        }
    }

    @PluginMethod
    public void sendSms(PluginCall call) {
        if (getPermissionState("sms") != PermissionState.GRANTED) {
            requestPermissionForAlias("sms", call, "smsPermissionCallback");
            return;
        }
        doSendSms(call);
    }

    @PermissionCallback
    private void smsPermissionCallback(PluginCall call) {
        if (getPermissionState("sms") == PermissionState.GRANTED) {
            doSendSms(call);
        } else {
            call.reject("sms_permission_denied", "لم يُمنح إذن إرسال الرسائل");
        }
    }

    private void ensureSmsReceiver() {
        if (smsReceiver != null) return;
        smsReceiver = new BroadcastReceiver() {
            @Override
            public void onReceive(Context ctx, Intent intent) {
                int code = intent.getIntExtra("salon_sms_req", -1);
                SmsRequest request = SMS_REQUESTS.get(code);
                if (request == null) return;
                synchronized (request) {
                    if (request.done) return;
                    request.remaining -= 1;
                    if (getResultCode() != android.app.Activity.RESULT_OK) request.failed = true;
                    if (request.remaining <= 0) {
                        request.done = true;
                        if (request.failed) {
                            request.call.reject("sms_failed",
                                    "رفضت الشبكة إرسال الرسالة — تحقق من الشريحة المختارة ورصيدها.");
                        } else {
                            JSObject result = new JSObject();
                            result.put("ok", true);
                            request.call.resolve(result);
                        }
                    }
                }
            }
        };
        IntentFilter filter = new IntentFilter(SMS_SENT_ACTION);
        if (Build.VERSION.SDK_INT >= 33) {
            context().registerReceiver(smsReceiver, filter, Context.RECEIVER_NOT_EXPORTED);
        } else {
            context().registerReceiver(smsReceiver, filter);
        }
    }

    private PendingIntent sentIntent(int requestCode) {
        Intent intent = new Intent(SMS_SENT_ACTION);
        intent.setPackage(context().getPackageName());
        intent.putExtra("salon_sms_req", requestCode);
        int flags = PendingIntent.FLAG_ONE_SHOT;
        if (Build.VERSION.SDK_INT >= 23) flags |= PendingIntent.FLAG_IMMUTABLE;
        return PendingIntent.getBroadcast(context(), requestCode, intent, flags);
    }

    private void doSendSms(PluginCall call) {
        String to = call.getString("to", "");
        String message = call.getString("message", "");
        Integer subscriptionId = call.getInt("subscriptionId");
        // تنظيف محارف الاتجاه/المسافات: رقم غير نظيف يجعل الشبكة ترفض الرسالة.
        to = to == null ? "" : to.replaceAll("[^0-9+]", "");
        if (to.isEmpty() || message == null || message.isEmpty()) {
            call.reject("invalid_arguments");
            return;
        }
        final String destination = to;
        getActivity().runOnUiThread(() -> {
            try {
                ensureSmsReceiver();
                SmsManager manager = subscriptionId != null
                        ? SmsManager.getSmsManagerForSubscriptionId(subscriptionId)
                        : SmsManager.getDefault();
                ArrayList<String> parts = manager.divideMessage(message);
                ArrayList<PendingIntent> sentIntents = new ArrayList<>();
                SmsRequest request = new SmsRequest();
                request.call = call;
                request.remaining = parts.size();
                int first = SMS_SEQ.getAndAdd(parts.size());
                for (int index = 0; index < parts.size(); index++) {
                    int code = first + index;
                    SMS_REQUESTS.put(code, request);
                    sentIntents.add(sentIntent(code));
                }
                manager.sendMultipartTextMessage(destination, null, parts, sentIntents, null);
                new Handler(Looper.getMainLooper()).postDelayed(() -> {
                    synchronized (request) {
                        if (request.done) return;
                        request.done = true;
                        request.call.reject("sms_timeout", "لم تصل نتيجة الإرسال من الشبكة.");
                    }
                }, 90000);
            } catch (Throwable t) {
                call.reject("sms_failed", t.getMessage());
            }
        });
    }

    @PluginMethod
    public void notify(PluginCall call) {
        String message = call.getString("message", "");
        getActivity().runOnUiThread(() -> {
            if (!message.isEmpty()) Toast.makeText(context(), message, Toast.LENGTH_LONG).show();
            call.resolve();
        });
    }

    @SuppressLint("SetJavaScriptEnabled")
    private void print(String jobName, String html) {
        PrintManager pm = (PrintManager) context().getSystemService(Context.PRINT_SERVICE);
        if (pm == null) throw new IllegalStateException("PRINT_SERVICE unavailable");
        ViewGroup root = getBridge().getActivity().findViewById(android.R.id.content);
        WebView printer = new WebView(context());
        printer.setLayoutParams(new ViewGroup.LayoutParams(1, 1));
        printer.setVisibility(android.view.View.INVISIBLE);
        printer.getSettings().setJavaScriptEnabled(false);
        root.addView(printer);
        printer.setWebViewClient(new WebViewClient() {
            boolean done = false;
            @Override
            public void onPageFinished(WebView view, String url) {
                if (done) return;
                done = true;
                printer.postDelayed(() -> {
                    try {
                        PrintAttributes attrs = new PrintAttributes.Builder()
                                .setMediaSize(PrintAttributes.MediaSize.ISO_A4)
                                .setColorMode(PrintAttributes.COLOR_MODE_COLOR)
                                .build();
                        pm.print(jobName, printer.createPrintDocumentAdapter(jobName), attrs);
                    } catch (Throwable ignored) {
                        // الطباعة اختيارية
                    } finally {
                        releasePrinter(root, printer);
                    }
                }, 400);
            }
        });
        printer.loadDataWithBaseURL(null, html, "text/html", "UTF-8", null);
    }

    private void releasePrinter(ViewGroup root, WebView printer) {
        printer.postDelayed(() -> {
            try {
                root.removeView(printer);
                printer.destroy();
            } catch (Throwable ignored) {
                // cleanup best-effort
            }
        }, 60000);
    }

    private void openWithExternalApp(File file, String mime) {
        Uri uri = FileProvider.getUriForFile(context(), context().getPackageName() + ".fileprovider", file);
        Intent view = new Intent(Intent.ACTION_VIEW);
        view.setDataAndType(uri, (mime == null || mime.isEmpty()) ? "application/octet-stream" : mime);
        view.addFlags(Intent.FLAG_GRANT_READ_URI_PERMISSION);
        if (view.resolveActivity(context().getPackageManager()) != null) {
            context().startActivity(view);
            return;
        }
        Intent send = new Intent(Intent.ACTION_SEND);
        send.setType("application/octet-stream");
        send.putExtra(Intent.EXTRA_STREAM, uri);
        send.addFlags(Intent.FLAG_GRANT_READ_URI_PERMISSION);
        if (send.resolveActivity(context().getPackageManager()) != null) {
            context().startActivity(Intent.createChooser(send, "مشاركة الملف"));
        }
    }

    private static String safeName(String fileName) {
        String base = (fileName == null || fileName.trim().isEmpty()) ? "report" : fileName.trim();
        base = base.replaceAll("[\\\\/:*?\"<>|]", "_");
        return base.length() > 80 ? base.substring(0, 80) : base;
    }
}

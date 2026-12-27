package com.munyar.radio;

import android.content.Intent;
import androidx.core.content.ContextCompat;
import com.getcapacitor.JSObject;
import com.getcapacitor.Plugin;
import com.getcapacitor.PluginCall;
import com.getcapacitor.PluginMethod;
import com.getcapacitor.annotation.CapacitorPlugin;

@CapacitorPlugin(name = "RadioBackground")
public class RadioBackgroundPlugin extends Plugin {
    @PluginMethod
    public void start(PluginCall call) {
        String title = call.getString("title", "MUNYAR RADIO");
        String text = call.getString("text", "الاتصال اللاسلكي نشط");
        Intent intent = new Intent(getContext(), RadioForegroundService.class);
        intent.setAction(RadioForegroundService.ACTION_START);
        intent.putExtra(RadioForegroundService.EXTRA_TITLE, title);
        intent.putExtra(RadioForegroundService.EXTRA_TEXT, text);
        try {
            ContextCompat.startForegroundService(getContext(), intent);
            JSObject result = new JSObject();
            result.put("started", true);
            call.resolve(result);
        } catch (Exception error) {
            call.reject("تعذر تشغيل خدمة الاتصال في الخلفية", error);
        }
    }

    @PluginMethod
    public void stop(PluginCall call) {
        Intent intent = new Intent(getContext(), RadioForegroundService.class);
        intent.setAction(RadioForegroundService.ACTION_STOP);
        getContext().stopService(intent);
        call.resolve();
    }
}

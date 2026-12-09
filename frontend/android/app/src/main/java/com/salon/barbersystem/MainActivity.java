package com.salon.barbersystem;

import android.os.Bundle;

import com.getcapacitor.BridgeActivity;

/** نشاط كاباسيتور الرئيسي: الجسر الأصلي الوحيد المسجّل هو SalonNativePlugin. */
public class MainActivity extends BridgeActivity {

    @Override
    protected void onCreate(Bundle savedInstanceState) {
        // يجب التسجيل قبل super.onCreate لأن BridgeActivity يبني الجسر هناك.
        registerPlugin(SalonNativePlugin.class);
        super.onCreate(savedInstanceState);
    }
}

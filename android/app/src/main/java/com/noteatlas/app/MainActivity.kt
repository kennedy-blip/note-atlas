package com.noteatlas.app

import android.graphics.Color
import android.os.Build
import android.os.Bundle
import android.view.View
import android.view.WindowManager
import android.webkit.WebSettings
import com.getcapacitor.BridgeActivity

class MainActivity : BridgeActivity() {

    override fun onCreate(savedInstanceState: Bundle?) {
        // Register custom native Kotlin plugins before Bridge initialization
        registerPlugin(AtlasFocusPlugin::class.java)
        registerPlugin(AtlasHapticsPlugin::class.java)
        registerPlugin(AtlasVaultPlugin::class.java)
        registerPlugin(AtlasScanPlugin::class.java)

        super.onCreate(savedInstanceState)

        configureGlassWindow()
        configureEditorWebView()
    }

    private fun configureGlassWindow() {
        window?.let { win ->
            win.addFlags(WindowManager.LayoutParams.FLAG_DRAWS_SYSTEM_BAR_BACKGROUNDS)
            win.statusBarColor = Color.parseColor("#0B0D12")
            win.navigationBarColor = Color.parseColor("#0B0D12")

            if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.R) {
                win.setDecorFitsSystemWindows(true)
            } else {
                @Suppress("DEPRECATION")
                win.decorView.systemUiVisibility = View.SYSTEM_UI_FLAG_LAYOUT_STABLE
            }
        }
    }

    private fun configureEditorWebView() {
        bridge?.webView?.let { webView ->
            webView.setBackgroundColor(Color.parseColor("#0B0D12"))
            val settings: WebSettings = webView.settings
            settings.javaScriptEnabled = true
            settings.domStorageEnabled = true
            settings.databaseEnabled = true
            settings.mediaPlaybackRequiresUserGesture = false
            settings.textZoom = 100
        }
    }
}

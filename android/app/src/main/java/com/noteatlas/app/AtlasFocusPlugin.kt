package com.noteatlas.app

import android.app.NotificationManager
import android.content.Context
import android.hardware.Sensor
import android.hardware.SensorEvent
import android.hardware.SensorEventListener
import android.hardware.SensorManager
import android.os.PowerManager
import android.view.WindowManager
import com.getcapacitor.JSObject
import com.getcapacitor.Plugin
import com.getcapacitor.PluginCall
import com.getcapacitor.PluginMethod
import com.getcapacitor.annotation.CapacitorPlugin
import kotlin.math.abs
import kotlin.math.max
import kotlin.math.min
import kotlin.math.sqrt

@CapacitorPlugin(name = "AtlasFocusPlugin")
class AtlasFocusPlugin : Plugin(), SensorEventListener {

    private var sensorManager: SensorManager? = null
    private var accelerometer: Sensor? = null
    private var lightSensor: Sensor? = null
    private var monitoring = false
    private var focusLockActive = false
    private var focusStartedMs: Long = 0L

    private var lastMag = 9.81f
    private var smoothedJitter = 0.0f
    private var stillnessLevel = 0.85
    private var ambientLux = 140.0f

    override fun load() {
        super.load()
        sensorManager = context.getSystemService(Context.SENSOR_SERVICE) as? SensorManager
        accelerometer = sensorManager?.getDefaultSensor(Sensor.TYPE_ACCELEROMETER)
        lightSensor = sensorManager?.getDefaultSensor(Sensor.TYPE_LIGHT)
    }

    @PluginMethod
    fun startMonitoring(call: PluginCall) {
        val t0 = System.nanoTime()
        val accel = accelerometer
        if (accel != null && !monitoring) {
            sensorManager?.registerListener(this, accel, SensorManager.SENSOR_DELAY_UI)
            lightSensor?.let {
                sensorManager?.registerListener(this, it, SensorManager.SENSOR_DELAY_NORMAL)
            }
            monitoring = true
        }
        val ret = JSObject()
        ret.put("monitoring", monitoring)
        ret.put("hasAccelerometer", accel != null)
        ret.put("hasLightSensor", lightSensor != null)
        ret.put("stillness", stillnessLevel)
        ret.put("ambientLux", ambientLux.toDouble())
        ret.put("suggestedTheme", suggestThemeForLux(ambientLux))
        ret.put("latencyMs", (System.nanoTime() - t0) / 1_000_000.0)
        call.resolve(ret)
    }

    @PluginMethod
    fun stopMonitoring(call: PluginCall) {
        if (monitoring) {
            sensorManager?.unregisterListener(this)
            monitoring = false
        }
        val ret = JSObject()
        ret.put("monitoring", false)
        call.resolve(ret)
    }

    @PluginMethod
    fun getStillnessLevel(call: PluginCall) {
        val ret = JSObject()
        ret.put("stillness", stillnessLevel)
        ret.put("ambientLux", ambientLux.toDouble())
        ret.put("suggestedTheme", suggestThemeForLux(ambientLux))
        ret.put("monitoring", monitoring)
        ret.put("hasSensor", accelerometer != null)
        call.resolve(ret)
    }

    @PluginMethod
    fun setFocusMode(call: PluginCall) {
        val enabled = call.getBoolean("enabled", false) ?: false
        focusLockActive = enabled
        focusStartedMs = if (enabled) System.currentTimeMillis() else 0L

        activity?.runOnUiThread {
            val win = activity?.window
            if (win != null) {
                if (enabled) {
                    win.addFlags(WindowManager.LayoutParams.FLAG_KEEP_SCREEN_ON)
                } else {
                    win.clearFlags(WindowManager.LayoutParams.FLAG_KEEP_SCREEN_ON)
                }
            }
        }
        val ret = JSObject()
        ret.put("focusLockActive", focusLockActive)
        ret.put("focusStartedMs", focusStartedMs)
        call.resolve(ret)
    }

    @PluginMethod
    fun getFocusSessionStats(call: PluginCall) {
        val elapsedSec = if (focusLockActive && focusStartedMs > 0L) {
            max(0L, (System.currentTimeMillis() - focusStartedMs) / 1000L)
        } else {
            0L
        }
        val nm = context.getSystemService(Context.NOTIFICATION_SERVICE) as? NotificationManager
        val dndGranted = nm?.isNotificationPolicyAccessGranted ?: false
        val ret = JSObject()
        ret.put("focusLockActive", focusLockActive)
        ret.put("elapsedSeconds", elapsedSec)
        ret.put("dndPolicyGranted", dndGranted)
        ret.put("stillness", stillnessLevel)
        ret.put("ambientLux", ambientLux.toDouble())
        call.resolve(ret)
    }

    @PluginMethod
    fun isEcoMode(call: PluginCall) {
        val pm = context.getSystemService(Context.POWER_SERVICE) as? PowerManager
        val saveMode = pm?.isPowerSaveMode ?: false
        val ret = JSObject()
        ret.put("powerSaveMode", saveMode)
        call.resolve(ret)
    }

    @PluginMethod
    fun pingInspector(call: PluginCall) {
        val t0 = System.nanoTime()
        val pm = context.getSystemService(Context.POWER_SERVICE) as? PowerManager
        val saveMode = pm?.isPowerSaveMode ?: false
        val elapsedMs = max(0.05, (System.nanoTime() - t0) / 1_000_000.0)
        val ret = JSObject()
        ret.put("plugin", "AtlasFocusPlugin")
        ret.put("hasAccelerometer", accelerometer != null)
        ret.put("hasLightSensor", lightSensor != null)
        ret.put("stillness", stillnessLevel)
        ret.put("ambientLux", ambientLux.toDouble())
        ret.put("powerSaveMode", saveMode)
        ret.put("latencyMs", elapsedMs)
        call.resolve(ret)
    }

    private fun suggestThemeForLux(lux: Float): String {
        return when {
            lux < 12.0f -> "darkroom"
            lux > 420.0f -> "daylight"
            else -> "obsidian"
        }
    }

    override fun onSensorChanged(event: SensorEvent?) {
        if (event == null) return
        if (event.sensor.type == Sensor.TYPE_ACCELEROMETER) {
            val x = event.values[0]
            val y = event.values[1]
            val z = event.values[2]
            val mag = sqrt(x * x + y * y + z * z)
            val delta = abs(mag - lastMag)
            lastMag = mag
            smoothedJitter = smoothedJitter * 0.85f + delta * 0.15f
            stillnessLevel = min(1.0, max(0.0, 1.0 - (smoothedJitter / 2.4)))

            val payload = JSObject()
            payload.put("stillness", stillnessLevel)
            notifyListeners("stillnessUpdate", payload)
        } else if (event.sensor.type == Sensor.TYPE_LIGHT) {
            ambientLux = event.values[0]
            val payload = JSObject()
            payload.put("lux", ambientLux.toDouble())
            payload.put("suggestedTheme", suggestThemeForLux(ambientLux))
            notifyListeners("ambientLightUpdate", payload)
        }
    }

    override fun onAccuracyChanged(sensor: Sensor?, accuracy: Int) {
        // No action required
    }

    override fun handleOnDestroy() {
        if (monitoring) {
            sensorManager?.unregisterListener(this)
            monitoring = false
        }
        super.handleOnDestroy()
    }
}

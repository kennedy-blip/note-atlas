package com.noteatlas.app

import android.content.Context
import android.os.Build
import android.os.VibrationEffect
import android.os.Vibrator
import android.os.VibratorManager
import com.getcapacitor.JSObject
import com.getcapacitor.Plugin
import com.getcapacitor.PluginCall
import com.getcapacitor.PluginMethod
import com.getcapacitor.annotation.CapacitorPlugin
import kotlin.math.max

@CapacitorPlugin(name = "AtlasHapticsPlugin")
class AtlasHapticsPlugin : Plugin() {

    private fun resolveVibrator(): Vibrator? {
        return if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.S) {
            val vm = context.getSystemService(Context.VIBRATOR_MANAGER_SERVICE) as? VibratorManager
            vm?.defaultVibrator
        } else {
            @Suppress("DEPRECATION")
            context.getSystemService(Context.VIBRATOR_SERVICE) as? Vibrator
        }
    }

    private fun patternForCue(cue: String): Pair<LongArray, IntArray> {
        return when (cue) {
            "todoTick" -> longArrayOf(0, 14) to intArrayOf(0, 180)
            "toggleOpen" -> longArrayOf(0, 10, 26, 12) to intArrayOf(0, 140, 0, 110)
            "dragDrop" -> longArrayOf(0, 18) to intArrayOf(0, 220)
            "syncDone" -> longArrayOf(0, 14, 42, 22) to intArrayOf(0, 150, 0, 235)
            "error" -> longArrayOf(0, 28, 34, 28, 34, 34) to intArrayOf(0, 255, 0, 255, 0, 200)
            else -> longArrayOf(0, 14) to intArrayOf(0, 160)
        }
    }

    @PluginMethod
    fun trigger(call: PluginCall) {
        val t0 = System.nanoTime()
        val cue = call.getString("cue") ?: "todoTick"
        val vibrator = resolveVibrator()
        val hasVibrator = vibrator?.hasVibrator() == true

        if (hasVibrator && vibrator != null) {
            val (timings, amplitudes) = patternForCue(cue)
            if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) {
                val effect = if (vibrator.hasAmplitudeControl()) {
                    VibrationEffect.createWaveform(timings, amplitudes, -1)
                } else {
                    VibrationEffect.createWaveform(timings, -1)
                }
                vibrator.vibrate(effect)
            } else {
                @Suppress("DEPRECATION")
                vibrator.vibrate(timings, -1)
            }
        }

        val elapsedMs = max(0.05, (System.nanoTime() - t0) / 1_000_000.0)
        val ret = JSObject()
        ret.put("triggered", hasVibrator)
        ret.put("cue", cue)
        ret.put("latencyMs", elapsedMs)
        call.resolve(ret)
    }

    @PluginMethod
    fun pingInspector(call: PluginCall) {
        val t0 = System.nanoTime()
        val vibrator = resolveVibrator()
        val hasVibrator = vibrator?.hasVibrator() == true
        val elapsedMs = max(0.05, (System.nanoTime() - t0) / 1_000_000.0)
        val ret = JSObject()
        ret.put("plugin", "AtlasHapticsPlugin")
        ret.put("hasVibrator", hasVibrator)
        ret.put("latencyMs", elapsedMs)
        call.resolve(ret)
    }
}

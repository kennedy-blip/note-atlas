package com.noteatlas.app

import android.Manifest
import android.content.pm.PackageManager
import android.graphics.Bitmap
import android.graphics.BitmapFactory
import android.graphics.Color
import android.hardware.camera2.CameraCharacteristics
import android.hardware.camera2.CameraManager
import android.content.Context
import android.util.Base64
import androidx.core.content.ContextCompat
import com.getcapacitor.JSObject
import com.getcapacitor.Plugin
import com.getcapacitor.PluginCall
import com.getcapacitor.PluginMethod
import com.getcapacitor.annotation.CapacitorPlugin
import com.getcapacitor.annotation.Permission
import java.io.ByteArrayOutputStream
import kotlin.math.max
import kotlin.math.min

@CapacitorPlugin(
    name = "AtlasScanPlugin",
    permissions = [
        Permission(strings = [Manifest.permission.CAMERA], alias = "camera")
    ]
)
class AtlasScanPlugin : Plugin() {

    @PluginMethod
    fun getCameraCapabilities(call: PluginCall) {
        val t0 = System.nanoTime()
        val hasCameraFeature = context.packageManager.hasSystemFeature(PackageManager.FEATURE_CAMERA_ANY)
        val permissionGranted = ContextCompat.checkSelfPermission(
            context,
            Manifest.permission.CAMERA
        ) == PackageManager.PERMISSION_GRANTED

        var backCameraCount = 0
        var hasFlash = false
        try {
            val cm = context.getSystemService(Context.CAMERA_SERVICE) as? CameraManager
            cm?.cameraIdList?.forEach { id ->
                val chars = cm.getCameraCharacteristics(id)
                val facing = chars.get(CameraCharacteristics.LENS_FACING)
                if (facing == CameraCharacteristics.LENS_FACING_BACK) {
                    backCameraCount++
                }
                if (chars.get(CameraCharacteristics.FLASH_INFO_AVAILABLE) == true) {
                    hasFlash = true
                }
            }
        } catch (_: Exception) {
            // Device may restrict camera enumeration
        }

        val ret = JSObject()
        ret.put("hasCameraFeature", hasCameraFeature)
        ret.put("permissionGranted", permissionGranted)
        ret.put("backCameraCount", backCameraCount)
        ret.put("hasFlash", hasFlash)
        ret.put("latencyMs", max(0.05, (System.nanoTime() - t0) / 1_000_000.0))
        call.resolve(ret)
    }

    @PluginMethod
    fun enhanceWhiteboardScan(call: PluginCall) {
        val t0 = System.nanoTime()
        val rawDataUrl = call.getString("dataUrl") ?: ""
        val contrastGain = call.getDouble("contrast", 1.35) ?: 1.35
        val grayscale = call.getBoolean("grayscale", false) ?: false

        if (rawDataUrl.isEmpty()) {
            call.reject("Missing image dataUrl")
            return
        }

        val base64Part = rawDataUrl.substringAfter("base64,", rawDataUrl)
        val decoded = Base64.decode(base64Part, Base64.DEFAULT)
        val srcBitmap = BitmapFactory.decodeByteArray(decoded, 0, decoded.size)
        if (srcBitmap == null) {
            call.reject("Unable to decode scan bitmap")
            return
        }

        val maxDim = 960
        val scale = min(1.0, maxDim.toDouble() / max(srcBitmap.width, srcBitmap.height).toDouble())
        val targetW = max(1, (srcBitmap.width * scale).toInt())
        val targetH = max(1, (srcBitmap.height * scale).toInt())
        val scaled = if (scale < 1.0) {
            Bitmap.createScaledBitmap(srcBitmap, targetW, targetH, true)
        } else {
            srcBitmap.copy(Bitmap.Config.ARGB_8888, true) ?: srcBitmap
        }

        val pixels = IntArray(targetW * targetH)
        scaled.getPixels(pixels, 0, targetW, 0, 0, targetW, targetH)

        for (i in pixels.indices) {
            val px = pixels[i]
            val r = Color.red(px)
            val g = Color.green(px)
            val b = Color.blue(px)
            if (grayscale) {
                val lum = (0.299 * r + 0.587 * g + 0.114 * b)
                val adj = clampByte(((lum - 128.0) * contrastGain + 134.0).toInt())
                pixels[i] = Color.rgb(adj, adj, adj)
            } else {
                val nr = clampByte(((r - 128.0) * contrastGain + 132.0).toInt())
                val ng = clampByte(((g - 128.0) * contrastGain + 132.0).toInt())
                val nb = clampByte(((b - 128.0) * contrastGain + 132.0).toInt())
                pixels[i] = Color.rgb(nr, ng, nb)
            }
        }

        val outBitmap = Bitmap.createBitmap(targetW, targetH, Bitmap.Config.ARGB_8888)
        outBitmap.setPixels(pixels, 0, targetW, 0, 0, targetW, targetH)

        val baos = ByteArrayOutputStream()
        outBitmap.compress(Bitmap.CompressFormat.JPEG, 86, baos)
        val encodedOut = Base64.encodeToString(baos.toByteArray(), Base64.NO_WRAP)

        val ret = JSObject()
        ret.put("dataUrl", "data:image/jpeg;base64,$encodedOut")
        ret.put("width", targetW)
        ret.put("height", targetH)
        ret.put("bytes", baos.size())
        ret.put("latencyMs", max(0.05, (System.nanoTime() - t0) / 1_000_000.0))
        call.resolve(ret)
    }

    private fun clampByte(value: Int): Int {
        return max(0, min(255, value))
    }
}

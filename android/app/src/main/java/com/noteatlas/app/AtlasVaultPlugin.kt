package com.noteatlas.app

import android.content.Intent
import android.os.Build
import android.os.Environment
import android.os.StatFs
import androidx.core.content.FileProvider
import com.getcapacitor.JSObject
import com.getcapacitor.Plugin
import com.getcapacitor.PluginCall
import com.getcapacitor.PluginMethod
import com.getcapacitor.annotation.CapacitorPlugin
import java.io.File
import java.security.MessageDigest
import kotlin.math.max

@CapacitorPlugin(name = "AtlasVaultPlugin")
class AtlasVaultPlugin : Plugin() {

    private fun vaultDir(): File {
        val dir = File(context.filesDir, "note_atlas_vault")
        if (!dir.exists()) {
            dir.mkdirs()
        }
        return dir
    }

    private fun sanitizeFileName(raw: String?): String {
        val clean = (raw ?: "note-atlas-backup.json")
            .replace(Regex("[^a-zA-Z0-9._-]"), "_")
            .trim('_')
        return if (clean.isEmpty()) "note-atlas-backup.json" else clean
    }

    @PluginMethod
    fun getStorageMetrics(call: PluginCall) {
        val t0 = System.nanoTime()
        val path = context.filesDir ?: Environment.getDataDirectory()
        val stat = StatFs(path.absolutePath)
        val availableBytes = stat.availableBlocksLong * stat.blockSizeLong
        val totalBytes = stat.totalBlocksLong * stat.blockSizeLong
        val vaultFiles = vaultDir().listFiles()?.size ?: 0
        val vaultBytes = vaultDir().listFiles()?.sumOf { it.length() } ?: 0L

        val ret = JSObject()
        ret.put("availableBytes", availableBytes)
        ret.put("totalBytes", totalBytes)
        ret.put("vaultFiles", vaultFiles)
        ret.put("vaultBytes", vaultBytes)
        ret.put("deviceModel", "${Build.MANUFACTURER} ${Build.MODEL}")
        ret.put("sdkInt", Build.VERSION.SDK_INT)
        ret.put("latencyMs", max(0.05, (System.nanoTime() - t0) / 1_000_000.0))
        call.resolve(ret)
    }

    @PluginMethod
    fun writeBackupFile(call: PluginCall) {
        val t0 = System.nanoTime()
        val fileName = sanitizeFileName(call.getString("filename"))
        val content = call.getString("content")
        if (content == null) {
            call.reject("Missing backup content")
            return
        }

        val target = File(vaultDir(), fileName)
        val bytes = content.toByteArray(Charsets.UTF_8)
        target.writeBytes(bytes)

        val shaHex = computeSha256Hex(bytes)
        val ret = JSObject()
        ret.put("saved", true)
        ret.put("path", target.absolutePath)
        ret.put("bytes", bytes.size)
        ret.put("sha256", shaHex)
        ret.put("latencyMs", max(0.05, (System.nanoTime() - t0) / 1_000_000.0))
        call.resolve(ret)
    }

    @PluginMethod
    fun readBackupFile(call: PluginCall) {
        val fileName = sanitizeFileName(call.getString("filename"))
        val target = File(vaultDir(), fileName)
        if (!target.exists()) {
            call.reject("Backup file not found: $fileName")
            return
        }
        val bytes = target.readBytes()
        val ret = JSObject()
        ret.put("filename", fileName)
        ret.put("content", String(bytes, Charsets.UTF_8))
        ret.put("bytes", bytes.size)
        ret.put("sha256", computeSha256Hex(bytes))
        call.resolve(ret)
    }

    @PluginMethod
    fun listBackups(call: PluginCall) {
        val files = vaultDir().listFiles()?.sortedByDescending { it.lastModified() } ?: emptyList()
        val arr = com.getcapacitor.JSArray()
        for (file in files) {
            val item = JSObject()
            item.put("name", file.name)
            item.put("bytes", file.length())
            item.put("modifiedMs", file.lastModified())
            arr.put(item)
        }
        val ret = JSObject()
        ret.put("files", arr)
        call.resolve(ret)
    }

    @PluginMethod
    fun verifySha256(call: PluginCall) {
        val t0 = System.nanoTime()
        val payload = call.getString("payload") ?: ""
        val expected = call.getString("expectedSha256")?.lowercase()
        val actual = computeSha256Hex(payload.toByteArray(Charsets.UTF_8))

        val ret = JSObject()
        ret.put("sha256", actual)
        ret.put("matches", expected == null || expected == actual)
        ret.put("latencyMs", max(0.05, (System.nanoTime() - t0) / 1_000_000.0))
        call.resolve(ret)
    }

    @PluginMethod
    fun shareExportFile(call: PluginCall) {
        val fileName = sanitizeFileName(call.getString("filename"))
        val mimeType = call.getString("mimeType") ?: "text/markdown"
        val content = call.getString("content") ?: ""

        val target = File(vaultDir(), fileName)
        target.writeText(content, Charsets.UTF_8)

        val authority = "${context.packageName}.fileprovider"
        val uri = FileProvider.getUriForFile(context, authority, target)
        val sendIntent = Intent(Intent.ACTION_SEND).apply {
            type = mimeType
            putExtra(Intent.EXTRA_STREAM, uri)
            addFlags(Intent.FLAG_GRANT_READ_URI_PERMISSION)
        }
        val chooser = Intent.createChooser(sendIntent, "Share $fileName")
        chooser.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK)
        context.startActivity(chooser)

        val ret = JSObject()
        ret.put("shared", true)
        ret.put("filename", fileName)
        call.resolve(ret)
    }

    private fun computeSha256Hex(bytes: ByteArray): String {
        val digest = MessageDigest.getInstance("SHA-256").digest(bytes)
        val hex = StringBuilder(digest.size * 2)
        for (b in digest) {
            val v = b.toInt() and 0xFF
            if (v < 16) hex.append('0')
            hex.append(v.toString(16))
        }
        return hex.toString()
    }
}

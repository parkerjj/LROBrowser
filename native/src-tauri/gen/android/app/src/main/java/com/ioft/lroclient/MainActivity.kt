package com.ioft.lroclient

import android.content.Intent
import android.os.Bundle
import android.view.View
import androidx.activity.enableEdgeToEdge
import androidx.activity.result.contract.ActivityResultContracts
import androidx.core.graphics.Insets
import androidx.core.view.ViewCompat
import androidx.core.view.WindowInsetsCompat
import java.io.File
import java.util.UUID

class MainActivity : TauriActivity() {
  // A result from a destroyed activity cannot complete a request in its replacement.
  private val updateResultKey = "android-update-${UUID.randomUUID()}"
  private var onUpdateInstallSettingsClosed: (() -> Unit)? = null
  private val updateInstallSettings = activityResultRegistry.register(
    "$updateResultKey:settings", this, ActivityResultContracts.StartActivityForResult(),
  ) {
    val onClosed = onUpdateInstallSettingsClosed
    onUpdateInstallSettingsClosed = null
    onClosed?.invoke()
  }
  private var activeUpdateApk: File? = null
  private val updateApkInstaller = activityResultRegistry.register(
    "$updateResultKey:installer", this, ActivityResultContracts.StartActivityForResult(),
  ) {
    val apk = activeUpdateApk
    activeUpdateApk = null
    try {
      apk?.delete()
    } catch (_: SecurityException) {
      // The updater can prune the APK from its private cache later.
    }
  }

  override fun onCreate(savedInstanceState: Bundle?) {
    enableEdgeToEdge()
    super.onCreate(savedInstanceState)
    val content = findViewById<View>(android.R.id.content)
    ViewCompat.setOnApplyWindowInsetsListener(content) { view, insets ->
      val types = WindowInsetsCompat.Type.systemBars() or WindowInsetsCompat.Type.displayCutout()
      val safeArea = insets.getInsets(types)
      view.setPadding(safeArea.left, safeArea.top, safeArea.right, safeArea.bottom)
      WindowInsetsCompat.Builder(insets).setInsets(types, Insets.NONE).build()
    }
    ViewCompat.requestApplyInsets(content)
  }

  internal fun openUpdateInstallSettings(intent: Intent, onClosed: () -> Unit) {
    onUpdateInstallSettingsClosed = onClosed
    try {
      updateInstallSettings.launch(intent)
    } catch (error: Exception) {
      onUpdateInstallSettingsClosed = null
      throw error
    }
  }

  internal fun openUpdateApkInstaller(intent: Intent, apk: File): Boolean {
    if (activeUpdateApk != null) return false
    activeUpdateApk = apk
    try {
      updateApkInstaller.launch(intent)
    } catch (error: Exception) {
      activeUpdateApk = null
      throw error
    }
    return true
  }

  override fun onDestroy() {
    onUpdateInstallSettingsClosed = null
    activeUpdateApk = null
    super.onDestroy()
  }
}

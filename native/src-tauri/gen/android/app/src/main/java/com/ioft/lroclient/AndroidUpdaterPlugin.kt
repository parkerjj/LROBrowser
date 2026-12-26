package com.ioft.lroclient

import android.app.Activity
import android.content.ActivityNotFoundException
import android.content.Intent
import android.content.pm.PackageInfo
import android.content.pm.PackageManager
import android.net.Uri
import android.os.Build
import android.os.Handler
import android.os.Looper
import android.provider.Settings
import android.webkit.WebView
import androidx.appcompat.app.AlertDialog
import androidx.appcompat.app.AppCompatActivity
import androidx.core.content.FileProvider
import androidx.core.content.pm.PackageInfoCompat
import androidx.lifecycle.Lifecycle
import app.tauri.annotation.Command
import app.tauri.annotation.TauriPlugin
import app.tauri.plugin.Invoke
import app.tauri.plugin.JSObject
import app.tauri.plugin.Plugin
import app.tauri.plugin.PluginManager
import java.io.File
import java.util.concurrent.Executors

private const val WEBVIEW_DOWNLOAD_PAGE = "https://www.apkmirror.com/apk/google-inc/android-system-webview/"

class UpdateApkProvider : FileProvider()

@TauriPlugin
class AndroidUpdaterPlugin(activity: Activity) : Plugin(activity) {
  private val app = activity.applicationContext
  private val main = Handler(Looper.getMainLooper())
  private val verifier = Executors.newSingleThreadExecutor()
  private var pendingInstall: InstallAttempt? = null
  private var pendingPrompt: UpdatePrompt? = null

  private class UpdatePrompt(val activity: MainActivity, val invoke: Invoke, val dialog: AlertDialog) {
    var presented = false
  }

  private class InstallAttempt(
    val activity: MainActivity,
    val invoke: Invoke,
    val versionCode: Long,
    val version: String,
    val fileName: String,
  ) {
    var guide: AlertDialog? = null
    var returnedFromSettings = false
  }

  @Command
  fun status(invoke: Invoke) {
    main.post {
      try {
        val versionCode = PackageInfoCompat.getLongVersionCode(installedPackage())
        val status = JSObject()
          .put("versionCode", versionCode)
          .put("sdk", Build.VERSION.SDK_INT)
          .put("foreground", foregroundActivity() != null)
          .put("cacheDir", app.cacheDir.absolutePath)
        invoke.resolve(status)
      } catch (_: Exception) {
        invoke.reject("Unable to read the installed Android app", "android_update_status_unavailable")
      }
    }
  }

  @Command
  fun prompt(invoke: Invoke) {
    val args = invoke.getArgs()
    val title = args.opt("title") as? String
    val message = args.opt("message") as? String
    val accept = args.opt("accept") as? String
    if (title == null || message == null || (!args.isNull("accept") && accept.isNullOrBlank())) {
      invoke.reject("Invalid Android update prompt", "android_update_invalid_prompt")
      return
    }

    main.post {
      val activity = foregroundActivity()
      if (activity == null || pendingPrompt != null || pendingInstall != null) {
        return@post resolvePrompt(invoke, false)
      }
      try {
        val builder = AlertDialog.Builder(activity)
          .setTitle(title)
          .setMessage(message)
          .setPositiveButton(accept ?: activity.getText(android.R.string.ok)) { _, _ ->
            finishPrompt(invoke, confirmed = true)
          }
          .setOnDismissListener { finishPrompt(invoke) }
        if (accept != null) builder.setNegativeButton(android.R.string.cancel) { _, _ -> finishPrompt(invoke) }
        val dialog = builder.create()
        val prompt = UpdatePrompt(activity, invoke, dialog)
        pendingPrompt = prompt
        dialog.show()
        prompt.presented = true
      } catch (_: Exception) {
        if (pendingPrompt?.invoke === invoke) finishPrompt(invoke) else resolvePrompt(invoke, false)
      }
    }
  }

  @Command
  fun openWebViewUpdate(invoke: Invoke) {
    val url = when (invoke.getArgs().opt("source")) {
      // Some systems use Chrome or a vendor package as the WebView provider.
      "store" -> "market://details?id=${WebView.getCurrentWebViewPackage()?.packageName ?: "com.google.android.webview"}"
      "download" -> WEBVIEW_DOWNLOAD_PAGE
      else -> return invoke.reject("Unknown WebView update source", "webview_update_invalid_source")
    }
    main.post {
      try {
        app.startActivity(Intent(Intent.ACTION_VIEW, Uri.parse(url)).addFlags(Intent.FLAG_ACTIVITY_NEW_TASK))
        invoke.resolve()
      } catch (_: ActivityNotFoundException) {
        invoke.reject("No app can open the WebView update page", "webview_update_unavailable")
      }
    }
  }

  @Command
  fun install(invoke: Invoke) {
    val args = invoke.getArgs()
    val versionCode = when (val code = args.opt("versionCode")) {
      is Int -> code.toLong()
      is Long -> code
      else -> 0L
    }
    val version = (args.opt("version") as? String).orEmpty()
    if (versionCode <= 0 || version.isBlank()) {
      invoke.reject("Invalid Android update version", "android_update_invalid_version")
      return
    }
    val fileName = args.opt("fileName") as? String
    if (fileName == null || !isUpdateApkFileName(versionCode, fileName)) {
      invoke.reject("Invalid Android update APK file name", "android_update_invalid_apk")
      return
    }

    main.post {
      val activity = foregroundActivity()
      when {
        activity == null -> resolveInstall(invoke, false)
        pendingInstall != null || pendingPrompt != null -> invoke.reject("An Android update is already open", "android_update_busy")
        else -> {
          val attempt = InstallAttempt(activity, invoke, versionCode, version, fileName)
          pendingInstall = attempt
          verifyAndInstall(attempt, offerSettings = true)
        }
      }
    }
  }

  override fun onPause(activity: AppCompatActivity) {
    cancelPromptIn(activity)
    pendingInstall?.takeIf { it.activity === activity && it.guide != null }?.let { finish(it) }
  }

  override fun onResume(activity: AppCompatActivity) {
    // The result can arrive before AndroidX reports that the activity has resumed.
    pendingInstall?.takeIf { it.activity === activity && it.returnedFromSettings }?.let { attempt ->
      main.post { continueFromSettings(attempt) }
    }
  }

  override fun onDestroy(activity: AppCompatActivity) {
    cancelPromptIn(activity)
    pendingInstall?.takeIf { it.activity === activity }?.let { finish(it) }
  }

  private fun foregroundActivity(): MainActivity? =
    (PluginManager.activity as? MainActivity)?.takeIf {
      !it.isFinishing && !it.isDestroyed && it.lifecycle.currentState == Lifecycle.State.RESUMED
    }

  private fun cancelPromptIn(activity: AppCompatActivity) {
    pendingPrompt?.takeIf { it.activity === activity }?.let { finishPrompt(it.invoke) }
  }

  private fun finishPrompt(invoke: Invoke, confirmed: Boolean = false) {
    val prompt = pendingPrompt?.takeIf { it.invoke === invoke } ?: return
    pendingPrompt = null
    try {
      prompt.dialog.dismiss()
    } catch (_: Exception) {
      // The activity may already have detached the dialog's window.
    }
    resolvePrompt(invoke, confirmed, prompt.presented)
  }

  private fun resolvePrompt(invoke: Invoke, confirmed: Boolean, presented: Boolean = false) {
    invoke.resolve(JSObject().put("confirmed", confirmed).put("presented", presented))
  }

  private fun verifyAndInstall(attempt: InstallAttempt, offerSettings: Boolean) {
    verifier.execute {
      val apk = try {
        verifiedApkFor(attempt.versionCode, attempt.version, attempt.fileName)
      } catch (_: Exception) {
        null
      }
      main.post {
        if (pendingInstall !== attempt) return@post
        if (foregroundActivity() !== attempt.activity) return@post finish(attempt)
        if (apk == null) {
          return@post reject(
            attempt,
            "The Android update APK does not match the installed app or the release",
            "android_update_invalid_apk",
          )
        }
        try {
          when {
            app.packageManager.canRequestPackageInstalls() -> openInstaller(attempt, apk)
            offerSettings -> promptForInstallPermission(attempt)
            else -> finish(attempt)
          }
        } catch (_: Exception) {
          reject(attempt, "Unable to open the Android installer or Settings", "android_update_installer_unavailable")
        }
      }
    }
  }

  private fun promptForInstallPermission(attempt: InstallAttempt) {
    val settings = systemActivityIntent(Intent(
      Settings.ACTION_MANAGE_UNKNOWN_APP_SOURCES,
      Uri.fromParts("package", app.packageName, null),
    ))
    val dialog = AlertDialog.Builder(attempt.activity)
      .setTitle(R.string.android_update_install_permission_title)
      .setMessage(R.string.android_update_install_permission_message)
      .setNegativeButton(android.R.string.cancel) { _, _ -> finish(attempt) }
      .setOnCancelListener { finish(attempt) }
      .setPositiveButton(R.string.android_update_open_settings) { _, _ ->
        attempt.guide = null
        if (foregroundActivity() !== attempt.activity) {
          finish(attempt)
        } else {
          try {
            attempt.activity.openUpdateInstallSettings(settings) {
              attempt.returnedFromSettings = true
              continueFromSettings(attempt)
            }
          } catch (_: Exception) {
            reject(attempt, "Unable to open Android Settings", "android_update_settings_unavailable")
          }
        }
      }
      .create()
    attempt.guide = dialog
    dialog.show()
  }

  private fun continueFromSettings(attempt: InstallAttempt) {
    if (pendingInstall !== attempt || !attempt.returnedFromSettings) return
    if (foregroundActivity() !== attempt.activity) return
    attempt.returnedFromSettings = false
    // Returning from Settings does not indicate whether permission was granted.
    try {
      if (app.packageManager.canRequestPackageInstalls()) {
        verifyAndInstall(attempt, offerSettings = false)
      } else {
        finish(attempt)
      }
    } catch (_: Exception) {
      reject(attempt, "Unable to read the Android install permission", "android_update_settings_unavailable")
    }
  }

  @Suppress("DEPRECATION") // The installer Intent preserves the system confirmation and temporary FileProvider grant.
  private fun openInstaller(attempt: InstallAttempt, apk: File) {
    val uri = FileProvider.getUriForFile(app, "${app.packageName}.fileprovider", apk)
    val intent = Intent(Intent.ACTION_INSTALL_PACKAGE)
      .setDataAndType(uri, "application/vnd.android.package-archive")
      .addFlags(Intent.FLAG_GRANT_READ_URI_PERMISSION)
      .putExtra(Intent.EXTRA_RETURN_RESULT, true)
    val launched = attempt.activity.openUpdateApkInstaller(systemActivityIntent(intent), apk)
    finish(attempt, launched)
  }

  @Suppress("DEPRECATION") // Use the integer flag overload for Android 8–12.
  private fun systemActivityIntent(intent: Intent): Intent {
    val handler = app.packageManager.queryIntentActivities(
      intent,
      PackageManager.MATCH_SYSTEM_ONLY or PackageManager.MATCH_DEFAULT_ONLY,
    ).firstOrNull()?.activityInfo ?: throw ActivityNotFoundException()
    return intent.setClassName(handler.packageName, handler.name)
  }

  private fun finish(attempt: InstallAttempt, launched: Boolean = false) {
    if (clear(attempt)) resolveInstall(attempt.invoke, launched)
  }

  private fun reject(attempt: InstallAttempt, message: String, code: String) {
    if (clear(attempt)) attempt.invoke.reject(message, code)
  }

  private fun clear(attempt: InstallAttempt): Boolean {
    if (pendingInstall !== attempt) return false
    pendingInstall = null
    attempt.guide?.dismiss()
    return true
  }

  private fun resolveInstall(invoke: Invoke, launched: Boolean) {
    invoke.resolve(JSObject().put("launched", launched))
  }

  @Suppress("DEPRECATION") // Use the integer flag overload for Android 8–12.
  private fun installedPackage(flags: Int = 0): PackageInfo =
    app.packageManager.getPackageInfo(app.packageName, flags)

  @Suppress("DEPRECATION") // Android 8 still reports signatures via GET_SIGNATURES.
  private fun verifiedApkFor(versionCode: Long, version: String, fileName: String): File? {
    val apk = File(app.cacheDir.canonicalFile, "android-updates/$fileName")
    if (apk.canonicalFile != apk || !apk.isFile) return null

    val flags = if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.P) {
      PackageManager.GET_SIGNING_CERTIFICATES
    } else {
      PackageManager.GET_SIGNATURES
    }
    val installed = installedPackage(flags).identity()
    val archive = app.packageManager.getPackageArchiveInfo(apk.path, flags)?.identity() ?: return null
    return apk.takeIf { archive.matchesUpgrade(installed, versionCode, version) }
  }

  @Suppress("DEPRECATION") // Android 8 still reports signatures via PackageInfo.signatures.
  private fun PackageInfo.identity(): UpdateApkIdentity {
    val certificates = if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.P) {
      signingInfo?.apkContentsSigners
    } else {
      signatures
    }
    return UpdateApkIdentity(
      packageName,
      PackageInfoCompat.getLongVersionCode(this),
      versionName,
      certificates.orEmpty().map { it.toCharsString() }.toSet(),
    )
  }
}

package com.ioft.lroclient

internal fun isUpdateApkFileName(versionCode: Long, fileName: String): Boolean =
  versionCode > 0 && Regex("$versionCode-[A-Za-z0-9]{16}\\.apk").matches(fileName)

internal data class UpdateApkIdentity(
  val packageName: String,
  val versionCode: Long,
  val version: String?,
  val signingCertificates: Set<String>,
) {
  fun matchesUpgrade(installed: UpdateApkIdentity, versionCode: Long, version: String): Boolean =
    packageName == installed.packageName &&
      this.versionCode == versionCode &&
      this.version == version &&
      versionCode > installed.versionCode &&
      signingCertificates.isNotEmpty() &&
      signingCertificates == installed.signingCertificates
}

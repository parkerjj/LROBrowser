package com.ioft.lroclient

import org.junit.Assert.assertFalse
import org.junit.Assert.assertTrue
import org.junit.Test

class UpdateApkIdentityTest {
  private val installed = UpdateApkIdentity("com.ioft.lroclient", 100, "1.0.0", setOf("original"))
  private val update = installed.copy(versionCode = 101, version = "1.0.1")

  @Test
  fun acceptsTheExpectedUpgradeWithTheInstalledSigner() {
    assertTrue(update.matchesUpgrade(installed, 101, "1.0.1"))
  }

  @Test
  fun rejectsOtherPackagesEvenWithTheSameSigner() {
    assertFalse(update.copy(packageName = "com.example.other").matchesUpgrade(installed, 101, "1.0.1"))
  }

  @Test
  fun rejectsReinstallingOrDowngrading() {
    assertFalse(installed.matchesUpgrade(installed, 100, "1.0.0"))
    assertFalse(installed.copy(versionCode = 99).matchesUpgrade(installed, 99, "1.0.0"))
  }

  @Test
  fun requiresTheExactManifestVersion() {
    assertFalse(update.matchesUpgrade(installed, 102, "1.0.1"))
    assertFalse(update.matchesUpgrade(installed, 101, "1.0.2"))
  }

  @Test
  fun rejectsMissingOrDifferentSigningCertificates() {
    val unsigned = installed.copy(signingCertificates = emptySet())
    assertFalse(update.copy(signingCertificates = emptySet()).matchesUpgrade(unsigned, 101, "1.0.1"))
    assertFalse(update.copy(signingCertificates = setOf("different")).matchesUpgrade(installed, 101, "1.0.1"))
    assertFalse(update.copy(signingCertificates = setOf("original", "different")).matchesUpgrade(installed, 101, "1.0.1"))
  }

  @Test
  fun acceptsOnlyTheExactUniqueApkFileName() {
    assertTrue(isUpdateApkFileName(101, "101-AbCdEf0123456789.apk"))
    assertFalse(isUpdateApkFileName(0, "0-AbCdEf0123456789.apk"))
    assertFalse(isUpdateApkFileName(101, "0101-AbCdEf0123456789.apk"))
    assertFalse(isUpdateApkFileName(101, "102-AbCdEf0123456789.apk"))
    assertFalse(isUpdateApkFileName(101, "101-AbCdEf012345678.apk"))
    assertFalse(isUpdateApkFileName(101, "101-AbCdEf012345678_.apk"))
    assertFalse(isUpdateApkFileName(101, "../101-AbCdEf0123456789.apk"))
  }
}

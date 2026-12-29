package com.aitrackingsystem.app

import android.content.Context
import android.content.Intent
import android.content.pm.PackageManager
import android.content.pm.PackageManager.NameNotFoundException
import com.aitrackingsystem.shared.Base64Url
import java.security.MessageDigest

/**
 * The browsers that are believed when they say which site a page is of, with the SHA-256 of the certificate each is signed with. Any app can
 * say of a form in it that it is of any site. From Google's list for passkeys (gstatic.com/gpm-passkeys-privileged-apps/apps.json, 2026-12-29).
 */
private val BROWSERS = mapOf(
    "com.android.chrome" to setOf("f0fd6c5b410f25cb25c3b53346c8972fae30f8ee7411df910480ad6b2d60db83"),
    "com.chrome.beta" to setOf("da633d34b69e63ae2103b49d53ce052fc5f7f3c53aab94fdc2a208bdfd14249c", "3d7a1223019aa39d9ea0e3436ab7c0896bfb4fb679f4de5fe7c23f326c8f994a"),
    "org.mozilla.firefox" to setOf("a78b62a5165b4494b2fead9e76a280d22d937fee6251aece599446b2ea319b04"),
    "com.microsoft.emmx" to setOf("01e1999710a82c2749b4d50c445dc85d670b6136089d0a766a73827c82a1eac9"),
    "com.brave.browser" to setOf("9c2db70513515fdbfbbc585b3edf3d7123d4dc67c94ffd306361c1d79bbf18ac"),
    "com.vivaldi.browser" to setOf("e8a78544655ba8c09817f732768f5689b1662ec4b2bc5a0bc0ec138d33ca3d1e"),
    "com.sec.android.app.sbrowser" to setOf("34df0e7a9f1cf1892e45c056b4973cd81ccf148a4050d11aea4ac5a65f900a42"),
    "com.opera.browser" to setOf("5d6afbf87f652af04647ada0df634cf22370900b164b09d50bd23aa2cb5285b8"),
    "com.duckduckgo.mobile.android" to setOf("bb7bb31c573c46a1da7fc5c528a6acf432108456feec50810c7f33694eb3d2d4"),
)

/** The certificates with which an app is signed, and was before it changed its key. Empty: there is no such app, or several signed it at once. */
private fun signedBy(context: Context, app: String): List<ByteArray> = try {
    context.packageManager.getPackageInfo(app, PackageManager.GET_SIGNING_CERTIFICATES).signingInfo?.takeIf { !it.hasMultipleSigners() }?.signingCertificateHistory.orEmpty().map { it.toByteArray() }
} catch (e: NameNotFoundException) {
    emptyList()
}

fun isBrowser(context: Context, app: String): Boolean = BROWSERS[app]?.let { known -> signedBy(context, app).any { hash("SHA-256", it).joinToString("") { b -> "%02x".format(b) } in known } } == true

/** Whether it is one by its name: a browser says itself which site its page is of, or nothing is filled in there. */
fun isBrowserName(app: String) = app in BROWSERS

/** An app as an item names it (appIn): by each key it is or was signed with, the one of now last. */
fun appIds(context: Context, app: String): List<String> = signedBy(context, app).map { "android://${Base64Url.encode(hash("SHA-512", it))}@$app" }

private fun hash(name: String, bytes: ByteArray) = MessageDigest.getInstance(name).digest(bytes)

/** The apps that the person can open, but for this one. */
internal fun appsHere(context: Context): List<AppHere> {
    val all = context.packageManager
    return all.queryIntentActivities(Intent(Intent.ACTION_MAIN).addCategory(Intent.CATEGORY_LAUNCHER), 0).distinctBy { it.activityInfo.packageName }
        .filter { it.activityInfo.packageName != context.packageName && !isBrowserName(it.activityInfo.packageName) }
        .mapNotNull { a -> appIds(context, a.activityInfo.packageName).lastOrNull()?.let { AppHere(a.loadLabel(all).toString(), it) } }.sortedBy { it.name.lowercase() }
}

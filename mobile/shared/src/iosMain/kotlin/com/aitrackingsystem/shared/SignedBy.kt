package com.aitrackingsystem.shared

import kotlinx.cinterop.ExperimentalForeignApi
import platform.CoreFoundation.CFDataRef
import platform.CoreFoundation.CFRelease
import platform.Foundation.CFBridgingRetain
import platform.Security.SecCertificateCopyKey
import platform.Security.SecCertificateCreateWithData
import platform.Security.SecKeyVerifySignature
import platform.Security.kSecKeyAlgorithmECDSASignatureMessageX962SHA256
import platform.Security.kSecKeyAlgorithmECDSASignatureMessageX962SHA384
import platform.Security.kSecKeyAlgorithmRSASignatureMessagePKCS1v15SHA256

@OptIn(ExperimentalForeignApi::class)
@Suppress("UNCHECKED_CAST")
actual fun signedBy(issuer: ByteArray, spki: ByteArray, how: CertSign, data: ByteArray, signature: ByteArray): Boolean {
    val (der, text, signed) = listOf(issuer, data, signature).map { CFBridgingRetain(dataOf(it)) as CFDataRef }
    val cert = SecCertificateCreateWithData(null, der)
    val key = cert?.let { SecCertificateCopyKey(it) }
    val way = when (how) {
        CertSign.RsaSha256 -> kSecKeyAlgorithmRSASignatureMessagePKCS1v15SHA256
        CertSign.EcSha256 -> kSecKeyAlgorithmECDSASignatureMessageX962SHA256
        CertSign.EcSha384 -> kSecKeyAlgorithmECDSASignatureMessageX962SHA384
    }
    // A key of the other kind does not know this way, and says no.
    val right = key != null && SecKeyVerifySignature(key, way, text, signed, null)
    listOf(key, cert, der, text, signed).forEach { r -> r?.let { CFRelease(it) } }
    return right
}

package com.aitrackingsystem.shared

import java.security.KeyFactory
import java.security.Signature
import java.security.spec.X509EncodedKeySpec

actual fun signedBy(issuer: ByteArray, spki: ByteArray, how: CertSign, data: ByteArray, signature: ByteArray): Boolean = runCatching {
    val (kind, name) = when (how) {
        CertSign.RsaSha256 -> "RSA" to "SHA256withRSA"
        CertSign.EcSha256 -> "EC" to "SHA256withECDSA"
        CertSign.EcSha384 -> "EC" to "SHA384withECDSA"
    }
    Signature.getInstance(name).run {
        initVerify(KeyFactory.getInstance(kind).generatePublic(X509EncodedKeySpec(spki)))
        update(data)
        verify(signature)
    }
}.getOrDefault(false)

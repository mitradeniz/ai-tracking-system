import CryptoKit
import Foundation
import ComposeApp

/// The phone's encryption key in the Secure Enclave, another key than the one it signs with, and the
/// cryptography the protocol needs (CryptoKit). See Envelope.kt (DeviceCrypto).
final class SecureEnclaveCrypto: NSObject, DeviceCrypto {
    static let tag = "aitrack-device-enc"
    private let key: SecureEnclave.P256.KeyAgreement.PrivateKey

    init(tag: String = SecureEnclaveCrypto.tag) throws {
        if let saved = try Keychain.read(tag) {
            key = try SecureEnclave.P256.KeyAgreement.PrivateKey(dataRepresentation: saved)
        } else {
            key = try SecureEnclave.P256.KeyAgreement.PrivateKey(accessControl: accessControl([.privateKeyUsage]))
            try Keychain.write(tag, key.dataRepresentation)
        }
        super.init()
    }

    func encPublicKeyX963() -> KotlinByteArray {
        return kotlinBytes(key.publicKey.x963Representation)
    }

    func agree(peerX963: KotlinByteArray) -> KotlinByteArray {
        // Empty when the peer's key is not a point on the curve: what was closed with it then does not open.
        guard let peer = try? P256.KeyAgreement.PublicKey(x963Representation: swiftData(peerX963)),
              let secret = try? key.sharedSecretFromKeyAgreement(with: peer) else { return KotlinByteArray(size: 0) }
        return kotlinBytes(secret.withUnsafeBytes { Data($0) })
    }

    func ephemeral(peerX963: KotlinByteArray) -> EphemeralAgreement {
        let once = P256.KeyAgreement.PrivateKey()
        // The peer's key was checked before (a trusted computer signed it): this does not fail.
        let peer = try! P256.KeyAgreement.PublicKey(x963Representation: swiftData(peerX963))
        let secret = try! once.sharedSecretFromKeyAgreement(with: peer)
        return EphemeralAgreement(publicX963: kotlinBytes(once.publicKey.x963Representation), shared: kotlinBytes(secret.withUnsafeBytes { Data($0) }))
    }

    func aesGcmSeal(key: KotlinByteArray, nonce: KotlinByteArray, aad: KotlinByteArray, plain: KotlinByteArray) -> KotlinByteArray {
        let box = try! AES.GCM.seal(swiftData(plain), using: SymmetricKey(data: swiftData(key)), nonce: AES.GCM.Nonce(data: swiftData(nonce)), authenticating: swiftData(aad))
        return kotlinBytes(box.ciphertext + box.tag)
    }

    func aesGcmOpen(key: KotlinByteArray, nonce: KotlinByteArray, aad: KotlinByteArray, cipher: KotlinByteArray) -> KotlinByteArray? {
        let bytes = swiftData(cipher)
        guard bytes.count >= 16,
              let n = try? AES.GCM.Nonce(data: swiftData(nonce)),
              let box = try? AES.GCM.SealedBox(nonce: n, ciphertext: bytes.dropLast(16), tag: bytes.suffix(16)),
              let plain = try? AES.GCM.open(box, using: SymmetricKey(data: swiftData(key)), authenticating: swiftData(aad)) else { return nil }
        return kotlinBytes(plain)
    }

    func verify(publicX963: KotlinByteArray, data: KotlinByteArray, signature: KotlinByteArray) -> Bool {
        guard let pub = try? P256.Signing.PublicKey(x963Representation: swiftData(publicX963)),
              let sig = try? P256.Signing.ECDSASignature(rawRepresentation: swiftData(signature)) else { return false }
        return pub.isValidSignature(sig, for: swiftData(data))
    }

    func looseKey() -> LooseKey {
        let made = P256.KeyAgreement.PrivateKey()
        return LooseKey(half: kotlinBytes(made.rawRepresentation), publicX963: kotlinBytes(made.publicKey.x963Representation))
    }

    func looseAgree(half: KotlinByteArray, peerX963: KotlinByteArray) -> KotlinByteArray {
        // Empty when one of them is no key: as with "agree".
        guard let own = try? P256.KeyAgreement.PrivateKey(rawRepresentation: swiftData(half)),
              let peer = try? P256.KeyAgreement.PublicKey(x963Representation: swiftData(peerX963)),
              let secret = try? own.sharedSecretFromKeyAgreement(with: peer) else { return KotlinByteArray(size: 0) }
        return kotlinBytes(secret.withUnsafeBytes { Data($0) })
    }

    func looseSign(half: KotlinByteArray, data: KotlinByteArray) -> KotlinByteArray {
        guard let own = try? P256.Signing.PrivateKey(rawRepresentation: swiftData(half)),
              let signature = try? own.signature(for: swiftData(data)) else { return KotlinByteArray(size: 0) }
        return kotlinBytes(signature.rawRepresentation)
    }

    func random(size: Int32) -> KotlinByteArray {
        var bytes = [UInt8](repeating: 0, count: Int(size))
        let status = SecRandomCopyBytes(kSecRandomDefault, bytes.count, &bytes)
        precondition(status == errSecSuccess, "no random bytes")
        return kotlinBytes(Data(bytes))
    }
}

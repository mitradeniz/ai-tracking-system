import CryptoKit
import Foundation
import ComposeApp

/// The phone's everyday key in the Secure Enclave, which asks nobody. The private key never leaves it; what is kept in the Keychain
/// is a blob only this phone's Secure Enclave can use.
final class SecureEnclaveSigner: NSObject, DeviceSigner {
    static let tag = "aitrack-device"
    private let key: SecureEnclave.P256.Signing.PrivateKey
    let requiresPerson = false

    init(tag: String = SecureEnclaveSigner.tag) throws {
        if let saved = try Keychain.read(tag) {
            key = try SecureEnclave.P256.Signing.PrivateKey(dataRepresentation: saved)
        } else {
            key = try SecureEnclave.P256.Signing.PrivateKey(accessControl: accessControl([.privateKeyUsage]))
            try Keychain.write(tag, key.dataRepresentation)
        }
        super.init()
    }

    func publicKeyX963() -> KotlinByteArray {
        return kotlinBytes(key.publicKey.x963Representation)
    }

    func sign(data: KotlinByteArray) -> KotlinByteArray {
        // rawRepresentation is r‖s, 64 bytes, as the protocol sends it. Empty when the phone was locked in between: that is no
        // signature (signatureText in Envelope.kt), so nothing is sent, and it is tried again.
        guard let signature = try? key.signature(for: swiftData(data)) else { return KotlinByteArray(size: 0) }
        return kotlinBytes(signature.rawRepresentation)
    }
}

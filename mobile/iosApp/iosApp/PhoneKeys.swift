import CryptoKit
import Foundation
import ComposeApp

/// The phone's keys for the Kotlin side (PhoneKeys in shared/src/iosMain).
final class EnclaveKeys: NSObject, PhoneKeys {
    let found: Bool

    override init() {
        // What cannot be read now is there: only then is the Keychain silent about it.
        do { found = try Keychain.read(SecureEnclaveSigner.tag) != nil } catch { found = true }
        super.init()
    }

    var hardware: Bool {
        #if targetEnvironment(simulator)
        return false
        #else
        return SecureEnclave.isAvailable
        #endif
    }

    func signer() -> DeviceSigner? { return try? SecureEnclaveSigner() }
    func crypto() -> DeviceCrypto? { return try? SecureEnclaveCrypto() }
    func person() -> EnclaveKey { return PersonEnclave() }
    func vault() -> EnclaveVault { return VaultEnclave() }

    func forget() {
        for tag in [SecureEnclaveSigner.tag, SecureEnclaveCrypto.tag] { Keychain.delete(tag) }
        PersonEnclave().forget()
        VaultEnclave().forget()
    }
}

func swiftData(_ bytes: KotlinByteArray) -> Data { return AppleBytesKt.dataOf(bytes: bytes) }
func kotlinBytes(_ data: Data) -> KotlinByteArray { return AppleBytesKt.bytesOf(data: data) }

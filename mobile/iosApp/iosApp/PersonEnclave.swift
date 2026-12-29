import CryptoKit
import Foundation
import LocalAuthentication
import ComposeApp

/// The phone's second signing key (EnclaveKey in shared/src/iosMain): the Secure Enclave signs with it only after Face ID or Touch ID
/// said yes, for that one signature. The passcode does not do. A face or finger added later ends the key, so whoever knows the
/// passcode cannot add theirs and sign with it.
final class PersonEnclave: NSObject, EnclaveKey {
    private static let tag = "aitrack-device-person"
    /// Which faces or fingers the phone had when the key was made: a value to be compared, which says nothing of them.
    private static let who = "aitrack-device-person-who"
    private var asking: LAContext?

    func able() -> Biometry { return BiometricAsk.able() }

    private func key(_ context: LAContext? = nil) throws -> SecureEnclave.P256.Signing.PrivateKey? {
        guard let saved = try Keychain.read(Self.tag) else { return nil }
        return try SecureEnclave.P256.Signing.PrivateKey(dataRepresentation: saved, authenticationContext: context)
    }

    func publicKeyX963() -> KotlinByteArray? {
        guard let key = try? key() else { return nil }
        return kotlinBytes(key.publicKey.x963Representation)
    }

    func make() -> Bool {
        forget()
        do {
            let key = try SecureEnclave.P256.Signing.PrivateKey(accessControl: BiometricAsk.guarded())
            try Keychain.write(Self.tag, key.dataRepresentation)
            if let who = BiometricAsk.present() { try Keychain.write(Self.who, who) }
            return true
        } catch {
            forget()
            return false
        }
    }

    func sign(data: KotlinByteArray, reason: String, cancel: String, done: @escaping (KotlinByteArray?, SignTrouble?) -> Void) {
        let bytes = swiftData(data)
        let context = BiometricAsk.once(cancel)
        asking = context
        BiometricAsk.ask(context, .useKeySign, reason) { said, error in
            defer { context.invalidate() }
            guard said else { return done(nil, BiometricAsk.trouble(error, who: Self.who)) }
            do {
                guard let key = try self.key(context) else { return done(nil, .keygone) }
                done(kotlinBytes(try key.signature(for: bytes).rawRepresentation), nil)
            } catch {
                done(nil, BiometricAsk.trouble(error, who: Self.who))
            }
        }
    }

    func stop() {
        asking?.invalidate()
    }

    func forget() {
        Keychain.delete(Self.tag)
        Keychain.delete(Self.who)
    }
}

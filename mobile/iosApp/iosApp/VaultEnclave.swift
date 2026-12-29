import CryptoKit
import Foundation
import LocalAuthentication
import ComposeApp

/// The vault's keys (EnclaveVault in shared/src/iosMain): one opens, by one ECDH for each yes to Face ID or Touch ID; the other lets a
/// secret go for one request of a chat, with the same yes. A face or finger added later ends both.
final class VaultEnclave: NSObject, EnclaveVault {
    private static let open = "aitrack-vault-open"
    private static let release = "aitrack-vault-release"
    /// Which faces or fingers the phone had when the keys were made: a value to be compared, which says nothing of them.
    private static let who = "aitrack-vault-who"
    private var asking: LAContext?

    func able() -> Biometry { return SecureEnclave.isAvailable ? BiometricAsk.able() : Biometry.none }

    var soft: Bool {
        #if targetEnvironment(simulator)
        return true
        #else
        return false
        #endif
    }

    private func opener(_ context: LAContext? = nil) throws -> SecureEnclave.P256.KeyAgreement.PrivateKey? {
        guard let saved = try Keychain.read(Self.open) else { return nil }
        return try SecureEnclave.P256.KeyAgreement.PrivateKey(dataRepresentation: saved, authenticationContext: context)
    }

    func openX963() -> KotlinByteArray? {
        guard let key = try? opener() else { return nil }
        return kotlinBytes(key.publicKey.x963Representation)
    }

    func releaseX963() -> KotlinByteArray? {
        guard let saved = try? Keychain.read(Self.release), let key = try? SecureEnclave.P256.Signing.PrivateKey(dataRepresentation: saved) else { return nil }
        return kotlinBytes(key.publicKey.x963Representation)
    }

    func make() -> Bool {
        forget()
        do {
            try Keychain.write(Self.open, SecureEnclave.P256.KeyAgreement.PrivateKey(accessControl: BiometricAsk.guarded()).dataRepresentation)
            try Keychain.write(Self.release, SecureEnclave.P256.Signing.PrivateKey(accessControl: BiometricAsk.guarded()).dataRepresentation)
            if let who = BiometricAsk.present() { try Keychain.write(Self.who, who) }
            return true
        } catch {
            forget()
            return false
        }
    }

    func agree(peerX963: KotlinByteArray, reason: String, cancel: String, done: @escaping (KotlinByteArray?, SignTrouble?) -> Void) {
        asked(peerX963, reason, cancel, done) { secret, _ in kotlinBytes(secret) }
    }

    func release(peerX963: KotlinByteArray, reason: String, cancel: String, payload: @escaping (KotlinByteArray) -> KotlinByteArray?, done: @escaping (KotlinByteArray?, SignTrouble?) -> Void) {
        asked(peerX963, reason, cancel, done) { secret, context in
            guard let saved = try Keychain.read(Self.release), let data = payload(kotlinBytes(secret)) else { return nil }
            // The context said yes a moment ago, and ends right after this: the key does not ask once more.
            let key = try SecureEnclave.P256.Signing.PrivateKey(dataRepresentation: saved, authenticationContext: context)
            return kotlinBytes(try key.signature(for: swiftData(data)).rawRepresentation)
        }
    }

    /// Asks once, then "work" with what the key that opens agrees on. Nil of it: failed.
    private func asked(_ peerX963: KotlinByteArray, _ reason: String, _ cancel: String, _ done: @escaping (KotlinByteArray?, SignTrouble?) -> Void, _ work: @escaping (Data, LAContext) throws -> KotlinByteArray?) {
        guard let peer = try? P256.KeyAgreement.PublicKey(x963Representation: swiftData(peerX963)) else { return done(nil, .failed) }
        let context = BiometricAsk.once(cancel)
        asking = context
        BiometricAsk.ask(context, .useKeyKeyExchange, reason) { said, error in
            defer { context.invalidate() }
            guard said else { return done(nil, BiometricAsk.trouble(error, who: Self.who)) }
            do {
                guard let key = try self.opener(context) else { return done(nil, .keygone) }
                let secret = try key.sharedSecretFromKeyAgreement(with: peer)
                let made = try work(secret.withUnsafeBytes { Data($0) }, context)
                done(made, made == nil ? .failed : nil)
            } catch {
                done(nil, BiometricAsk.trouble(error, who: Self.who))
            }
        }
    }

    func stop() {
        asking?.invalidate()
    }

    func forget() {
        for tag in [Self.open, Self.release, Self.who] { Keychain.delete(tag) }
    }
}

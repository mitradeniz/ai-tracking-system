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

    func able() -> Biometry {
        var error: NSError?
        if LAContext().canEvaluatePolicy(.deviceOwnerAuthenticationWithBiometrics, error: &error) { return .ready }
        switch error.map({ LAError.Code(rawValue: $0.code) }) {
        // For now only: the dialog says so, too.
        case .biometryLockout: return .ready
        case .biometryNotEnrolled, .passcodeNotSet: return .notsetup
        default: return Biometry.none
        }
    }

    private func key(_ context: LAContext? = nil) throws -> SecureEnclave.P256.Signing.PrivateKey? {
        guard let saved = try Keychain.read(Self.tag) else { return nil }
        return try SecureEnclave.P256.Signing.PrivateKey(dataRepresentation: saved, authenticationContext: context)
    }

    func publicKeyX963() -> KotlinByteArray? {
        guard let key = try? key() else { return nil }
        return kotlinBytes(key.publicKey.x963Representation)
    }

    private static func guarded() throws -> SecAccessControl {
        #if targetEnvironment(simulator)
        // The simulator makes no key that asks (error -1020). There the app asks, so that the screens can be tried; the key is worth nothing.
        return try accessControl([.privateKeyUsage])
        #else
        return try accessControl([.privateKeyUsage, .biometryCurrentSet])
        #endif
    }

    func make() -> Bool {
        forget()
        do {
            let key = try SecureEnclave.P256.Signing.PrivateKey(accessControl: Self.guarded())
            try Keychain.write(Self.tag, key.dataRepresentation)
            if let who = Self.present() { try Keychain.write(Self.who, who) }
            return true
        } catch {
            forget()
            return false
        }
    }

    func sign(data: KotlinByteArray, reason: String, cancel: String, done: @escaping (KotlinByteArray?, SignTrouble?) -> Void) {
        let bytes = swiftData(data)
        let context = LAContext()
        context.localizedCancelTitle = cancel
        // No button for the passcode: it would not do.
        context.localizedFallbackTitle = ""
        // A finger that just unlocked the phone is not a yes to this.
        context.touchIDAuthenticationAllowableReuseDuration = 0
        asking = context
        ask(context, reason) { said, error in
            defer { context.invalidate() }
            guard said else { return done(nil, Self.trouble(error)) }
            do {
                guard let key = try self.key(context) else { return done(nil, .keygone) }
                done(kotlinBytes(try key.signature(for: bytes).rawRepresentation), nil)
            } catch {
                done(nil, Self.trouble(error))
            }
        }
    }

    private func ask(_ context: LAContext, _ reason: String, _ then: @escaping (Bool, Error?) -> Void) {
        #if targetEnvironment(simulator)
        context.evaluatePolicy(.deviceOwnerAuthenticationWithBiometrics, localizedReason: reason, reply: then)
        #else
        do {
            context.evaluateAccessControl(try Self.guarded(), operation: .useKeySign, localizedReason: reason, reply: then)
        } catch {
            then(false, error)
        }
        #endif
    }

    private static func trouble(_ error: Error?) -> SignTrouble {
        if let e = error as? LAError {
            switch e.code {
            case .userCancel, .appCancel, .systemCancel, .userFallback, .authenticationFailed: return .notconfirmed
            case .biometryLockout: return .locked
            default: break
            }
        }
        // The Secure Enclave does not say why it refuses. It is for good only when the faces or fingers are others than they were.
        let before = try? Keychain.read(who)
        return before != nil && before != present() ? .keygone : .failed
    }

    private static func present() -> Data? {
        let context = LAContext()
        guard context.canEvaluatePolicy(.deviceOwnerAuthenticationWithBiometrics, error: nil) else { return nil }
        if #available(iOS 18.0, *) { return context.domainState.biometry.stateHash }
        return context.evaluatedPolicyDomainState
    }

    func stop() {
        asking?.invalidate()
    }

    func forget() {
        Keychain.delete(Self.tag)
        Keychain.delete(Self.who)
    }
}

import Foundation
import LocalAuthentication
import ComposeApp

/// What the keys have in common that ask for Face ID or Touch ID at each use: PersonEnclave signs with one, VaultEnclave opens with one.
enum BiometricAsk {
    static func able() -> Biometry {
        var error: NSError?
        if LAContext().canEvaluatePolicy(.deviceOwnerAuthenticationWithBiometrics, error: &error) { return .ready }
        switch error.map({ LAError.Code(rawValue: $0.code) }) {
        // For now only: the dialog says so, too.
        case .biometryLockout: return .ready
        case .biometryNotEnrolled, .passcodeNotSet: return .notsetup
        default: return Biometry.none
        }
    }

    static func guarded() throws -> SecAccessControl {
        #if targetEnvironment(simulator)
        // The simulator makes no key that asks (error -1020). There the app asks, so that the screens can be tried; the key is worth nothing.
        return try accessControl([.privateKeyUsage])
        #else
        return try accessControl([.privateKeyUsage, .biometryCurrentSet])
        #endif
    }

    /// A context for one use of a key.
    static func once(_ cancel: String) -> LAContext {
        let context = LAContext()
        context.localizedCancelTitle = cancel
        // No button for the passcode: it would not do.
        context.localizedFallbackTitle = ""
        // A finger that just unlocked the phone is not a yes to this.
        context.touchIDAuthenticationAllowableReuseDuration = 0
        return context
    }

    static func ask(_ context: LAContext, _ operation: LAAccessControlOperation, _ reason: String, _ then: @escaping (Bool, Error?) -> Void) {
        #if targetEnvironment(simulator)
        context.evaluatePolicy(.deviceOwnerAuthenticationWithBiometrics, localizedReason: reason, reply: then)
        #else
        do {
            context.evaluateAccessControl(try guarded(), operation: operation, localizedReason: reason, reply: then)
        } catch {
            then(false, error)
        }
        #endif
    }

    /// "who": where it is kept which faces or fingers the phone had when the key was made.
    static func trouble(_ error: Error?, who: String) -> SignTrouble {
        if let e = error as? LAError {
            switch e.code {
            case .userCancel, .appCancel, .systemCancel, .userFallback, .authenticationFailed: return .notconfirmed
            case .biometryLockout: return .locked
            default: break
            }
        }
        // The Secure Enclave does not say why it refuses. It is for good only when the faces or fingers are others than they were.
        // Not when nothing can be said of them now: Face ID may only be turned off for this app, and the keys are there again with it.
        guard let before = try? Keychain.read(who), let now = present() else { return .failed }
        return before != now ? .keygone : .failed
    }

    static func present() -> Data? {
        let context = LAContext()
        guard context.canEvaluatePolicy(.deviceOwnerAuthenticationWithBiometrics, error: nil) else { return nil }
        if #available(iOS 18.0, *) { return context.domainState.biometry.stateHash }
        return context.evaluatedPolicyDomainState
    }
}

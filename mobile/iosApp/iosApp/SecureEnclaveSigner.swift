import CryptoKit
import Foundation
import LocalAuthentication
import ComposeApp

/// The phone's key in the Secure Enclave. The private key never leaves it; what is kept in the
/// Keychain is a blob only this phone's Secure Enclave can use. A strong key asks for Face ID every
/// time it signs.
final class SecureEnclaveSigner: NSObject, DeviceSigner {
    private let key: SecureEnclave.P256.Signing.PrivateKey
    let requiresPerson: Bool

    init(tag: String = "aitrack-device", strong: Bool = false) throws {
        self.requiresPerson = strong
        if let saved = Keychain.read(tag), let k = try? SecureEnclave.P256.Signing.PrivateKey(dataRepresentation: saved) {
            key = k
        } else {
            var flags: SecAccessControlCreateFlags = [.privateKeyUsage]
            if strong { flags.insert(.biometryCurrentSet) }
            var error: Unmanaged<CFError>?
            guard let access = SecAccessControlCreateWithFlags(nil, kSecAttrAccessibleWhenUnlockedThisDeviceOnly, flags, &error) else {
                throw error!.takeRetainedValue() as Error
            }
            key = try SecureEnclave.P256.Signing.PrivateKey(accessControl: access)
            Keychain.write(tag, key.dataRepresentation)
        }
        super.init()
    }

    func publicKeyX963() -> KotlinByteArray {
        return kotlinBytes(key.publicKey.x963Representation)
    }

    func sign(data: KotlinByteArray) -> KotlinByteArray {
        let bytes = swiftData(data)
        // rawRepresentation is r‖s, 64 bytes, as the protocol sends it.
        let signature = try! key.signature(for: bytes)
        return kotlinBytes(signature.rawRepresentation)
    }
}

func swiftData(_ bytes: KotlinByteArray) -> Data {
    return Data((0..<Int(bytes.size)).map { UInt8(bitPattern: bytes.get(index: Int32($0))) })
}

func kotlinBytes(_ data: Data) -> KotlinByteArray {
    let out = KotlinByteArray(size: Int32(data.count))
    for (i, b) in data.enumerated() { out.set(index: Int32(i), value: Int8(bitPattern: b)) }
    return out
}

enum Keychain {
    static func read(_ tag: String) -> Data? {
        let query: [String: Any] = [kSecClass as String: kSecClassGenericPassword, kSecAttrAccount as String: tag, kSecReturnData as String: true]
        var out: CFTypeRef?
        return SecItemCopyMatching(query as CFDictionary, &out) == errSecSuccess ? out as? Data : nil
    }

    static func write(_ tag: String, _ data: Data) {
        let query: [String: Any] = [
            kSecClass as String: kSecClassGenericPassword,
            kSecAttrAccount as String: tag,
            kSecValueData as String: data,
            kSecAttrAccessible as String: kSecAttrAccessibleWhenUnlockedThisDeviceOnly,
        ]
        SecItemDelete(query as CFDictionary)
        SecItemAdd(query as CFDictionary, nil)
    }
}

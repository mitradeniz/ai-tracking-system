import Foundation

/// Where the keys' blobs are kept: only this phone's Secure Enclave can use them, only while the phone is unlocked, and no backup
/// takes them to another phone.
enum Keychain {
    struct Unread: Error { let status: OSStatus }

    /// Nil: there is none. Throws when that cannot be said now (the phone is locked): a key that is there must not be replaced.
    static func read(_ tag: String) throws -> Data? {
        var query = place(tag)
        query[kSecReturnData as String] = true
        var out: CFTypeRef?
        let status = SecItemCopyMatching(query as CFDictionary, &out)
        if status == errSecItemNotFound { return nil }
        guard status == errSecSuccess, let data = out as? Data else { throw Unread(status: status) }
        return data
    }

    static func write(_ tag: String, _ data: Data) throws {
        delete(tag)
        var item = place(tag)
        item[kSecValueData as String] = data
        item[kSecAttrAccessible as String] = kSecAttrAccessibleWhenUnlockedThisDeviceOnly
        let status = SecItemAdd(item as CFDictionary, nil)
        guard status == errSecSuccess else { throw Unread(status: status) }
    }

    static func delete(_ tag: String) {
        SecItemDelete(place(tag) as CFDictionary)
    }

    private static func place(_ tag: String) -> [String: Any] {
        return [kSecClass as String: kSecClassGenericPassword, kSecAttrService as String: "aitrack", kSecAttrAccount as String: tag]
    }
}

func accessControl(_ flags: SecAccessControlCreateFlags) throws -> SecAccessControl {
    var error: Unmanaged<CFError>?
    guard let access = SecAccessControlCreateWithFlags(nil, kSecAttrAccessibleWhenUnlockedThisDeviceOnly, flags, &error) else {
        throw error!.takeRetainedValue() as Error
    }
    return access
}

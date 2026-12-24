import SwiftUI
import ComposeApp

@main
struct iOSApp: App {
    var body: some Scene {
        WindowGroup {
            ComposeView().ignoresSafeArea()
        }
    }
}

struct ComposeView: UIViewControllerRepresentable {
    func makeUIViewController(context: Context) -> UIViewController {
        // The Secure Enclave is not on the simulator: there the app cannot make its key.
        let signer = try! SecureEnclaveSigner()
        let crypto = try! SecureEnclaveCrypto()
        return MainViewControllerKt.MainViewController(signer: signer, crypto: crypto)
    }

    func updateUIViewController(_ uiViewController: UIViewController, context: Context) {}
}

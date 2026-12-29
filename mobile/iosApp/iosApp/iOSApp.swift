import SwiftUI
import ComposeApp

@main
struct iOSApp: App {
    /// One for as long as the app runs: the connection, and what is half written, outlive the window.
    static let tracker = Tracker(keys: EnclaveKeys())

    var body: some Scene {
        WindowGroup {
            ComposeView().ignoresSafeArea()
        }
    }
}

struct ComposeView: UIViewControllerRepresentable {
    func makeUIViewController(context: Context) -> UIViewController {
        return iOSApp.tracker.viewController()
    }

    func updateUIViewController(_ uiViewController: UIViewController, context: Context) {}
}

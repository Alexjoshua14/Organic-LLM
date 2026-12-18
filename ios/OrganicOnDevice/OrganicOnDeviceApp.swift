import SwiftUI
import WebKit

@main
struct OrganicOnDeviceApp: App {
    @Environment(\.scenePhase) private var scenePhase
    @State private var loadFailed = false
    @State private var reload = 0

    var body: some Scene {
        WindowGroup {
            ZStack {
                OrganicWebView(isForeground: scenePhase == .active, reload: reload) {
                    loadFailed = true
                }
                .opacity(loadFailed ? 0 : 1)
                .accessibilityHidden(loadFailed)

                if loadFailed {
                    ContentUnavailableView {
                        Label("On-device chat unavailable", systemImage: "iphone")
                    } description: {
                        Text("Could not load the Organic on-device page.")
                    } actions: {
                        Button("Try Again") {
                            loadFailed = false
                            reload += 1
                        }
                    }
                }
            }
        }
    }
}

private struct OrganicWebView: UIViewRepresentable {
    let isForeground: Bool
    let reload: Int
    let onFailure: () -> Void

    func makeCoordinator() -> Coordinator {
        Coordinator(onFailure: onFailure)
    }

    func makeUIView(context: Context) -> WKWebView {
        let configuration = WKWebViewConfiguration()
        configuration.websiteDataStore = .nonPersistent()
        configuration.limitsNavigationsToAppBoundDomains = true
        configuration.userContentController.addScriptMessageHandler(
            context.coordinator.bridge, contentWorld: .page, name: BridgePolicy.handlerName
        )
        let webView = WKWebView(frame: .zero, configuration: configuration)
        webView.navigationDelegate = context.coordinator
        webView.allowsLinkPreview = false
        context.coordinator.bridge.webView = webView
        context.coordinator.bridge.isForeground = isForeground
        context.coordinator.load(webView, attempt: reload)
        return webView
    }

    func updateUIView(_ webView: WKWebView, context: Context) {
        context.coordinator.bridge.isForeground = isForeground
        if context.coordinator.attempt != reload { context.coordinator.load(webView, attempt: reload) }
    }

    static func dismantleUIView(_ webView: WKWebView, coordinator: Coordinator) {
        coordinator.bridge.invalidateDocument()
        webView.configuration.userContentController.removeScriptMessageHandler(
            forName: BridgePolicy.handlerName, contentWorld: .page
        )
        webView.stopLoading()
    }

    @MainActor
    final class Coordinator: NSObject, WKNavigationDelegate {
        let bridge = OnDeviceBridge()
        let onFailure: () -> Void
        private(set) var attempt: Int?
        private var navigation: WKNavigation?
        private var approvedResponse = false

        init(onFailure: @escaping () -> Void) {
            self.onFailure = onFailure
        }

        func load(_ webView: WKWebView, attempt: Int) {
            self.attempt = attempt
            bridge.invalidateDocument()
            approvedResponse = false
            navigation = webView.load(URLRequest(url: BridgePolicy.page))
        }

        func webView(_ webView: WKWebView, decidePolicyFor action: WKNavigationAction,
                     decisionHandler: @escaping @MainActor @Sendable (WKNavigationActionPolicy) -> Void) {
            let allowed = BridgePolicy.allowsNavigation(
                to: action.request.url, method: action.request.httpMethod,
                isMainFrame: action.targetFrame?.isMainFrame == true
            )
            decisionHandler(allowed ? .allow : .cancel)
        }

        func webView(_ webView: WKWebView, decidePolicyFor response: WKNavigationResponse,
                     decisionHandler: @escaping @MainActor @Sendable (WKNavigationResponsePolicy) -> Void) {
            guard let http = response.response as? HTTPURLResponse,
                  BridgePolicy.allowsDocument(
                      url: http.url, isMainFrame: response.isForMainFrame, status: http.statusCode,
                      mimeType: http.mimeType, version: http.value(forHTTPHeaderField: "X-Organic-On-Device")
                  ) else {
                decisionHandler(.cancel)
                if response.isForMainFrame { fail() }
                return
            }
            approvedResponse = true
            decisionHandler(.allow)
        }

        func webView(_ webView: WKWebView, didStartProvisionalNavigation navigation: WKNavigation!) {
            self.navigation = navigation
            bridge.invalidateDocument()
            approvedResponse = false
        }

        func webView(_ webView: WKWebView, didCommit navigation: WKNavigation!) {
            guard navigation === self.navigation, approvedResponse else { return }
            bridge.committedURL = webView.url
        }

        func webView(_ webView: WKWebView, didFailProvisionalNavigation navigation: WKNavigation!,
                     withError error: Error) {
            if navigation === self.navigation { fail() }
        }

        func webView(_ webView: WKWebView, didFail navigation: WKNavigation!, withError error: Error) {
            if navigation === self.navigation { fail() }
        }

        func webViewWebContentProcessDidTerminate(_ webView: WKWebView) {
            fail()
        }

        private func fail() {
            bridge.invalidateDocument()
            approvedResponse = false
            onFailure()
        }
    }
}

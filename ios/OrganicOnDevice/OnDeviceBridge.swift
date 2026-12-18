import Foundation
import FoundationModels
import WebKit

@MainActor
final class OnDeviceBridge: NSObject, WKScriptMessageHandlerWithReply {
    private var active: (id: String, task: Task<Void, Never>)?
    weak var webView: WKWebView?
    var committedURL: URL?
    var isForeground = false {
        didSet { if !isForeground { cancelGeneration() } }
    }

    func cancelGeneration() {
        // Keep the slot occupied until the model actually finishes unwinding.
        active?.task.cancel()
    }

    func invalidateDocument() {
        committedURL = nil
        cancelGeneration()
    }

    func userContentController(
        _ userContentController: WKUserContentController,
        didReceive message: WKScriptMessage,
        replyHandler: @escaping @MainActor @Sendable (Any?, String?) -> Void
    ) {
        let frame = message.frameInfo
        let origin = frame.securityOrigin
        guard let webView, message.webView === webView,
              message.name == BridgePolicy.handlerName,
              BridgePolicy.allowsMessage(
                  isMainFrame: frame.isMainFrame, scheme: origin.protocol,
                  host: origin.host, port: origin.port, frameURL: frame.request.url,
                  committedURL: committedURL
              ),
              webView.url?.absoluteString == BridgePolicy.page.absoluteString else {
            replyHandler(nil, "Untrusted Organic on-device document.")
            return
        }

        guard let request = BridgePolicy.Request(message.body) else {
            replyHandler(["version": 1, "code": "invalid"], nil)
            return
        }

        switch request {
        case .availability:
            replyHandler(["version": 1, "code": availability()], nil)
        case let .cancel(id):
            if active?.id == id { cancelGeneration() }
            replyHandler(["version": 1, "id": id, "code": "cancelled"], nil)
        case let .generate(id, prompt):
            @MainActor func reply(_ code: String, text: String? = nil) {
                var result: [String: Any] = ["version": 1, "id": id, "code": code]
                result["text"] = text
                replyHandler(result, nil)
            }

            guard isForeground else {
                reply("inactive")
                return
            }
            guard active == nil else {
                reply("busy")
                return
            }
            let status = availability()
            guard status == "available", #available(iOS 26.0, *) else {
                reply(status)
                return
            }

            active = (id, Task { [weak self] in
                defer { self?.active = nil }
                let result = await Self.generate(prompt)
                if Task.isCancelled || self?.committedURL == nil {
                    reply("cancelled")
                } else {
                    reply(result.code, text: result.text)
                }
            })
        }
    }

    private func availability() -> String {
        guard #available(iOS 26.0, *) else { return "unsupportedOS" }
        switch SystemLanguageModel.default.availability {
        case .available: return "available"
        case .unavailable(.deviceNotEligible): return "deviceNotEligible"
        case .unavailable(.appleIntelligenceNotEnabled): return "appleIntelligenceNotEnabled"
        case .unavailable(.modelNotReady): return "modelNotReady"
        default: return "unavailable"
        }
    }

    @available(iOS 26.0, *)
    private static func generate(_ prompt: String) async -> (code: String, text: String?) {
        do {
            try Task.checkCancellation()
            let session = LanguageModelSession(model: SystemLanguageModel.default)
            let response = try await session.respond(
                to: Prompt { prompt },
                options: GenerationOptions(maximumResponseTokens: 512)
            )
            try Task.checkCancellation()
            let text = response.content
            guard text.utf8.count <= BridgePolicy.maxReplyBytes,
                  !text.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty else {
                return ("failed", nil)
            }
            return ("ok", text)
        } catch let error as LanguageModelSession.GenerationError {
            switch error {
            case .assetsUnavailable: return ("modelNotReady", nil)
            case .exceededContextWindowSize: return ("context", nil)
            case .guardrailViolation, .refusal: return ("blocked", nil)
            case .unsupportedLanguageOrLocale: return ("language", nil)
            default: return ("failed", nil)
            }
        } catch {
            return ("failed", nil)
        }
    }
}

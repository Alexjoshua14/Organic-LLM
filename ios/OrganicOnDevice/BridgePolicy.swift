import CoreFoundation
import Foundation

enum BridgePolicy {
    static let handlerName = "organicOnDevice"
    static let host = "organic.coalescencelabs.app"
    static let page = URL(string: "https://\(host)/on-device")!
    static let maxPromptBytes = 4_096
    static let maxReplyBytes = 16_384

    static func allowsNavigation(to url: URL?, method: String?, isMainFrame: Bool) -> Bool {
        isMainFrame && method == "GET" && url?.absoluteString == page.absoluteString
    }

    static func allowsDocument(
        url: URL?, isMainFrame: Bool, status: Int, mimeType: String?, version: String?
    ) -> Bool {
        isMainFrame && url?.absoluteString == page.absoluteString && status == 200
            && mimeType == "text/html" && version == "1"
    }

    static func allowsMessage(
        isMainFrame: Bool,
        scheme: String,
        host senderHost: String,
        port: Int,
        frameURL: URL?,
        committedURL: URL?
    ) -> Bool {
        // WebKit uses either zero or the effective HTTPS port for a default-port origin.
        isMainFrame && scheme == "https" && senderHost == host && (port == 0 || port == 443)
            && frameURL?.absoluteString == page.absoluteString
            && committedURL?.absoluteString == page.absoluteString
    }

    enum Request: Equatable {
        case availability
        case generate(id: String, prompt: String)
        case cancel(id: String)

        init?(_ body: Any) {
            guard let fields = body as? [String: Any],
                  let version = fields["version"] as? NSNumber,
                  CFGetTypeID(version) != CFBooleanGetTypeID(),
                  version.doubleValue == 1,
                  let type = fields["type"] as? String else { return nil }

            if type == "availability", fields.count == 2 {
                self = .availability
                return
            }

            guard let id = fields["id"] as? String, id.utf8.count == 36,
                  UUID(uuidString: id) != nil else { return nil }

            switch type {
            case "cancel" where fields.count == 3:
                self = .cancel(id: id)
            case "generate" where fields.count == 4:
                guard let prompt = fields["prompt"] as? String,
                      prompt.utf8.count <= BridgePolicy.maxPromptBytes,
                      !prompt.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty else { return nil }
                self = .generate(id: id, prompt: prompt)
            default:
                return nil
            }
        }
    }
}

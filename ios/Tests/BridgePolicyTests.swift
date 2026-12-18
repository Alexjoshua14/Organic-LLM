import Foundation
import XCTest
@testable import OrganicOnDevicePolicy

final class BridgePolicyTests: XCTestCase {
    func testNavigationRequiresExactHTTPSPageInMainFrame() {
        let page = BridgePolicy.page
        XCTAssertTrue(BridgePolicy.allowsNavigation(to: page, method: "GET", isMainFrame: true))
        XCTAssertFalse(BridgePolicy.allowsNavigation(to: page, method: "POST", isMainFrame: true))
        XCTAssertFalse(BridgePolicy.allowsNavigation(to: page, method: "GET", isMainFrame: false))

        for raw in [
            "http://organic.coalescencelabs.app/on-device",
            "https://organic.coalescencelabs.app.evil.example/on-device",
            "https://organic.coalescencelabs.app:444/on-device",
            "https://organic.coalescencelabs.app/chat",
            "https://organic.coalescencelabs.app/on-device?prompt=test",
            "https://organic.coalescencelabs.app/on-device#test",
            "https://name@organic.coalescencelabs.app/on-device",
            "file:///on-device",
            "about:blank",
        ] {
            XCTAssertFalse(BridgePolicy.allowsNavigation(to: URL(string: raw), method: "GET", isMainFrame: true), raw)
        }
    }

    func testMessageRequiresCommittedTrustedMainFrameAndMatchingSecurityOrigin() {
        let page = BridgePolicy.page
        func allows(_ main: Bool = true, _ scheme: String = "https", _ host: String = BridgePolicy.host,
                    _ port: Int = 0, _ document: URL? = BridgePolicy.page, _ committed: URL? = BridgePolicy.page) -> Bool {
            BridgePolicy.allowsMessage(
                isMainFrame: main, scheme: scheme, host: host, port: port,
                frameURL: document, committedURL: committed
            )
        }

        XCTAssertTrue(allows())
        XCTAssertTrue(allows(true, "https", BridgePolicy.host, 443))
        XCTAssertFalse(allows(false))
        XCTAssertFalse(allows(true, "http"))
        XCTAssertFalse(allows(true, "https", "evil.example"))
        XCTAssertFalse(allows(true, "https", BridgePolicy.host, 8443))
        XCTAssertFalse(allows(true, "https", BridgePolicy.host, 0, page.appendingPathComponent("other")))
        XCTAssertFalse(allows(true, "https", BridgePolicy.host, 0, page, nil))
    }

    func testDocumentMustBeSuccessfulMarkedHTMLFromTheExactRoute() {
        func allows(_ url: URL? = BridgePolicy.page, _ isMain: Bool = true,
                    _ status: Int = 200, _ mimeType: String? = "text/html", _ version: String? = "1") -> Bool {
            BridgePolicy.allowsDocument(
                url: url, isMainFrame: isMain, status: status, mimeType: mimeType, version: version
            )
        }

        XCTAssertTrue(allows())
        XCTAssertFalse(allows(URL(string: "https://evil.example/on-device")))
        XCTAssertFalse(allows(BridgePolicy.page, false))
        XCTAssertFalse(allows(BridgePolicy.page, true, 404))
        XCTAssertFalse(allows(BridgePolicy.page, true, 200, "application/json"))
        XCTAssertFalse(allows(BridgePolicy.page, true, 200, "text/html", nil))
    }

    func testRequestAcceptsOnlyTheVersionedOperationsAndBoundedText() {
        typealias Request = BridgePolicy.Request
        let id = "b7cab3c8-0974-4ca1-899b-19fe90737200"
        let generate: [String: Any] = ["version": 1, "type": "generate", "id": id, "prompt": "A test"]
        XCTAssertEqual(Request(["version": 1, "type": "availability"]), .availability)
        XCTAssertEqual(Request(generate), .generate(id: id, prompt: "A test"))
        XCTAssertEqual(Request(["version": 1, "type": "cancel", "id": id]), .cancel(id: id))

        let invalidFields: [(String, Any)] = [
            ("version", true), ("version", 2), ("version", "1"), ("type", "openURL"),
            ("id", "../bad"), ("prompt", ["A", "test"]), ("prompt", " \n "),
            ("prompt", String(repeating: "🙂", count: 1_025)), ("tool", "network"),
        ]
        for (field, value) in invalidFields {
            var invalid = generate
            invalid[field] = value
            XCTAssertNil(Request(invalid), field)
        }
        XCTAssertNil(Request("generate"))
        XCTAssertNil(Request(["version": 1, "type": "cancel", "id": id, "prompt": "unexpected"]))
    }
}

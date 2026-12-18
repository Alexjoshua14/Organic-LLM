import Foundation
import XCTest
@testable import OrganicOnDevicePolicy

#if canImport(FoundationModels)
import FoundationModels
#endif

final class ModelGenerationFailureTests: XCTestCase {
    func testCancellationAndUnknownErrorsUseFixedCodes() {
        let failure = NSError(domain: "Example", code: 1, userInfo: [NSLocalizedDescriptionKey: "Private diagnostics"])
        XCTAssertEqual(ModelGenerationFailure.classify(failure), .failed)
        XCTAssertEqual(ModelGenerationFailure.classify(CancellationError()), .cancelled)
    }

    #if canImport(FoundationModels)
    func testLegacyGenerationErrorsRemainSupported() throws {
        guard #available(iOS 26.0, macOS 26.0, *) else { throw XCTSkip("Requires Foundation Models") }
        typealias Failure = LanguageModelSession.GenerationError
        let context = Failure.Context(debugDescription: "Private diagnostics")

        XCTAssertEqual(ModelGenerationFailure.classify(Failure.assetsUnavailable(context)), .modelNotReady)
        XCTAssertEqual(ModelGenerationFailure.classify(Failure.exceededContextWindowSize(context)), .context)
        XCTAssertEqual(ModelGenerationFailure.classify(Failure.guardrailViolation(context)), .blocked)
        XCTAssertEqual(ModelGenerationFailure.classify(Failure.unsupportedLanguageOrLocale(context)), .language)
    }

    #if compiler(>=6.4)
    func testModernFoundationModelsErrorFamiliesUseFixedCodes() throws {
        guard #available(iOS 27.0, macOS 27.0, *) else { throw XCTSkip("Requires Foundation Models 27") }
        let diagnostic = "Private diagnostics"
        let context = LanguageModelError.ContextSizeExceeded(
            contextSize: 4096, tokenCount: 4100, debugDescription: diagnostic, metadata: [:]
        )
        let timeout = LanguageModelError.Timeout(debugDescription: diagnostic, metadata: [:])
        let assets = SystemLanguageModel.Error.AssetsUnavailable(debugDescription: diagnostic)

        XCTAssertEqual(ModelGenerationFailure.classify(LanguageModelError.contextSizeExceeded(context)), .context)
        XCTAssertEqual(ModelGenerationFailure.classify(LanguageModelError.timeout(timeout)), .timedOut)
        XCTAssertEqual(ModelGenerationFailure.classify(SystemLanguageModel.Error.assetsUnavailable(assets)), .modelNotReady)
        XCTAssertEqual(ModelGenerationFailure.classify(LanguageModelSession.Error.concurrentRequests), .busy)
    }
    #endif
    #endif
}

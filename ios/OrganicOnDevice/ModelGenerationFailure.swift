#if canImport(FoundationModels)
import FoundationModels
#endif

enum ModelGenerationFailure: String {
    case cancelled
    case modelNotReady
    case context
    case blocked
    case language
    case busy
    case rateLimited
    case timedOut
    case failed

    // Return fixed bridge codes without exporting framework diagnostics or metadata.
    static func classify(_ error: any Error) -> Self {
        if error is CancellationError { return .cancelled }

        #if canImport(FoundationModels)
        // Xcode 27 added these types. The app also builds with Xcode 26 and runs on iOS 26.
        #if compiler(>=6.4)
        if #available(iOS 27.0, macOS 27.0, *) {
            if let failure = error as? LanguageModelError {
                switch failure {
                case .contextSizeExceeded: return .context
                case .guardrailViolation, .refusal: return .blocked
                case .unsupportedLanguageOrLocale: return .language
                case .rateLimited: return .rateLimited
                case .timeout: return .timedOut
                default: return .failed
                }
            }
            if let failure = error as? SystemLanguageModel.Error, case .assetsUnavailable = failure {
                return .modelNotReady
            }
            if let failure = error as? LanguageModelSession.Error, case .concurrentRequests = failure {
                return .busy
            }
        }
        #endif

        if #available(iOS 26.0, macOS 26.0, *), let failure = error as? LanguageModelSession.GenerationError {
            switch failure {
            case .assetsUnavailable: return .modelNotReady
            case .exceededContextWindowSize: return .context
            case .guardrailViolation, .refusal: return .blocked
            case .unsupportedLanguageOrLocale: return .language
            case .concurrentRequests: return .busy
            case .rateLimited: return .rateLimited
            default: return .failed
            }
        }
        #endif

        return .failed
    }
}

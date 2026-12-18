// swift-tools-version: 5.9
import PackageDescription

// Exercise the iOS bridge policy and error mapping without UIKit or running a model.
let package = Package(
    name: "OrganicOnDevicePolicy",
    targets: [
        .target(
            name: "OrganicOnDevicePolicy",
            path: "OrganicOnDevice",
            exclude: ["OrganicOnDeviceApp.swift", "OnDeviceBridge.swift", "Info.plist", "Build.xcconfig"],
            sources: ["BridgePolicy.swift", "ModelGenerationFailure.swift"]
        ),
        .testTarget(
            name: "OrganicOnDevicePolicyTests",
            dependencies: ["OrganicOnDevicePolicy"],
            path: "Tests"
        ),
    ]
)

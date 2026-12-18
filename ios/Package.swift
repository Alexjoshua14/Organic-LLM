// swift-tools-version: 5.9
import PackageDescription

// Exercise the same policy source used by the iOS target without requiring UIKit or a model.
let package = Package(
    name: "OrganicOnDevicePolicy",
    targets: [
        .target(
            name: "OrganicOnDevicePolicy",
            path: "OrganicOnDevice",
            exclude: ["OrganicOnDeviceApp.swift", "OnDeviceBridge.swift", "Info.plist", "Build.xcconfig"],
            sources: ["BridgePolicy.swift"]
        ),
        .testTarget(
            name: "OrganicOnDevicePolicyTests",
            dependencies: ["OrganicOnDevicePolicy"],
            path: "Tests"
        ),
    ]
)
